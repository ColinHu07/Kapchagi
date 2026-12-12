import { AutoProcessor, CLIPVisionModelWithProjection, RawImage, env } from '@huggingface/transformers';
import { classifyImage, VISUAL_MODEL, VISUAL_REVISION, VISUAL_VERSION, type VisualBank } from '../lib/visual-model';

env.allowLocalModels = false;
env.backends.onnx.wasm!.numThreads = 1;
let model: Awaited<ReturnType<typeof CLIPVisionModelWithProjection.from_pretrained>>;
let processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>;
let bank: VisualBank;

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      const response = await fetch('/ai/moments-v1.json?v=2');
      if (!response.ok) throw new Error('The photo model could not load. Please retry.');
      bank = await response.json();
      if (bank.version !== VISUAL_VERSION || bank.model !== VISUAL_MODEL || bank.revision !== VISUAL_REVISION) throw new Error('Refresh the page to update the photo model.');
      processor = await AutoProcessor.from_pretrained(VISUAL_MODEL, { revision: VISUAL_REVISION });
      model = await CLIPVisionModelWithProjection.from_pretrained(VISUAL_MODEL, {
        revision: VISUAL_REVISION, dtype: 'q8', device: 'wasm',
        progress_callback: progress => {
          if (progress.status === 'progress' && progress.file.endsWith('.onnx')) self.postMessage({ type: 'progress', value: Math.round(progress.progress) });
        },
      });
      self.postMessage({ type: 'ready' });
    } else if (data.type === 'image') {
      const input = await processor(new RawImage(new Uint8ClampedArray(data.pixels), data.width, data.height, 4));
      try {
        const output = await model(input);
        try {
          const assessment = classifyImage(output.image_embeds.data, bank, data.fingerprint, data.perceptualHash);
          self.postMessage({ type: 'result', assessment });
        } finally { Object.values(output).forEach(tensor => (tensor as { dispose?(): void })?.dispose?.()); }
      } finally { Object.values(input).forEach(tensor => (tensor as { dispose?(): void })?.dispose?.()); }
    }
  } catch (error) { self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Photo analysis could not finish.' }); }
};
