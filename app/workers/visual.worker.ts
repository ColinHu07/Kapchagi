import { createClipEncoder } from '../lib/clip-encoder';
import { classifyImage, VISUAL_MODEL, VISUAL_REVISION, VISUAL_VERSION, type VisualBank } from '../lib/visual-model';

let encode: Awaited<ReturnType<typeof createClipEncoder>>;
let bank: VisualBank;

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      const response = await fetch('/ai/moments-v1.json?v=2');
      if (!response.ok) throw new Error('The photo model could not load. Please retry.');
      bank = await response.json();
      if (bank.version !== VISUAL_VERSION || bank.model !== VISUAL_MODEL || bank.revision !== VISUAL_REVISION) throw new Error('Refresh the page to update the photo model.');
      encode = await createClipEncoder(value => self.postMessage({ type: 'progress', value }));
      self.postMessage({ type: 'ready' });
    } else if (data.type === 'image') {
      const vector = encode(new Uint8ClampedArray(data.pixels), data.width, data.height);
      const assessment = classifyImage(vector, bank, data.fingerprint, data.perceptualHash);
      self.postMessage({ type: 'result', assessment });
    }
  } catch (error) { self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Photo analysis could not finish.' }); }
};
