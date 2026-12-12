import { createClipEncoder } from '../lib/clip-encoder';
import { classifyImage, loadVisualBank, type VisualBank } from '../lib/visual-model';

let encode: Awaited<ReturnType<typeof createClipEncoder>>;
let bank: VisualBank;

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      bank = await loadVisualBank();
      encode = await createClipEncoder(value => self.postMessage({ type: 'progress', value }));
      self.postMessage({ type: 'ready' });
    } else if (data.type === 'image') {
      const vector = encode(new Uint8ClampedArray(data.pixels), data.width, data.height);
      const assessment = classifyImage(vector, bank, data.fingerprint, data.perceptualHash);
      self.postMessage({ type: 'result', assessment });
    }
  } catch (error) { self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Photo analysis could not finish.' }); }
};
