// Only the image encoder is downloaded by the browser. These fixed text features
// are generated once from our public scene descriptions using the same revision.
import fs from 'node:fs/promises';
import { AutoTokenizer, CLIPTextModelWithProjection, env } from '@huggingface/transformers';
import { VISUAL_MODEL, VISUAL_REVISION, VISUAL_VERSION, normalize } from '../app/lib/visual-model.ts';
env.cacheDir = 'outputs/web-vision/model-cache';
const labels = JSON.parse(await fs.readFile(new URL('./visual-prompts.json', import.meta.url), 'utf8'));
const options = { revision: VISUAL_REVISION, dtype: 'q8', device: 'cpu' };
const tokenizer = await AutoTokenizer.from_pretrained(VISUAL_MODEL, options);
const model = await CLIPTextModelWithProjection.from_pretrained(VISUAL_MODEL, options);
for (const label of labels) {
  const inputs = tokenizer(label.prompts, { padding: true, truncation: true });
  const { text_embeds } = await model(inputs);
  const size = text_embeds.dims[1];
  label.vectors = label.prompts.map((_, i) => normalize(text_embeds.data.slice(i * size, (i + 1) * size)).map(n => Number(n.toFixed(7))));
  text_embeds.dispose();
  console.log(label.label);
}
await model.dispose();
await fs.mkdir('public/ai', { recursive: true });
await fs.writeFile('public/ai/moments-v1.json', JSON.stringify({ version: VISUAL_VERSION, model: VISUAL_MODEL, revision: VISUAL_REVISION, labels }));
console.log('Wrote the public scene prompt features. No user images were used.');
