export const VISUAL_VERSION = 'clip-moments-v2';
export const VISUAL_MODEL = 'Xenova/clip-vit-base-patch32';
export const VISUAL_REVISION = '6b7c523703ae26e39be4b03774966f8571c7f523';
export type VisualReason = 'moment' | 'document' | 'routine' | 'object' | 'passive' | 'unclear' | 'unavailable';
export type VisualAssessment = {
  version: string;
  provisional?: boolean;
  frameFraction?: number;
  eligible: boolean;
  score: number;
  reason: VisualReason;
  label: string;
  margin: number;
  fingerprint: string;
  perceptualHash: string;
  embedding: number[];
};
export type VisualLabel = { id: string; kind: 'positive' | 'negative' | 'neutral'; label: string; prompts: string[] };
export type VisualBank = { version: string; model: string; revision: string; labels: (VisualLabel & { vectors: number[][] })[] };

export function normalize(values: ArrayLike<number>): number[] {
  const data = Array.from(values);
  const length = Math.sqrt(data.reduce((sum, value) => sum + value * value, 0));
  if (!length || !Number.isFinite(length)) throw new Error('The image model returned an invalid result.');
  return data.map(value => value / length);
}
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>) {
  if (a.length !== b.length) return -1;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return dot / Math.sqrt(aa * bb || 1);
}
export function classifyImage(vector: ArrayLike<number>, bank: VisualBank, fingerprint: string, perceptualHash: string): VisualAssessment {
  const embedding = normalize(vector);
  const ranked = bank.labels.map(group => ({ ...group, similarity: Math.max(...group.vectors.map(text => cosine(embedding, text))) })).sort((a, b) => b.similarity - a.similarity);
  const positive = ranked.find(group => group.kind === 'positive')!;
  const negative = ranked.find(group => group.kind !== 'positive')!;
  const margin = positive.similarity - negative.similarity;
  const social = ['people', 'celebration', 'activity', 'performance'].includes(positive.id);
  const eligible = positive.similarity >= 0.24 && margin >= (social ? 0.015 : 0.025);
  const reason = eligible ? 'moment' : negative.kind === 'negative' ? negative.id as VisualReason : 'unclear';
  return { version: VISUAL_VERSION, eligible, score: Math.round(Math.max(0, Math.min(100, (social ? 58 : 40) + (positive.similarity - 0.24) * 180 + margin * 220))), reason,
    label: eligible ? positive.label : negative.label, margin, fingerprint, perceptualHash,
    // Quantized whole-image features are used only for duplicate comparisons, never face identity.
    embedding: embedding.map(value => Math.round(value * 127)),
  };
}
export function hashDistance(a: string, b: string) {
  if (a.length !== 16 || b.length !== 16) return 64;
  let distance = 0;
  for (let i = 0; i < a.length; i++) { let bits = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (bits) { distance += bits & 1; bits >>>= 1; } }
  return distance;
}
export function similarImages(a: VisualAssessment, b: VisualAssessment, timeApart: number) {
  if (a.fingerprint && a.fingerprint === b.fingerprint) return true;
  const hash = hashDistance(a.perceptualHash, b.perceptualHash);
  if (a.provisional || b.provisional) return hash <= (timeApart <= 30 * 60 * 1000 ? 16 : 4);
  if (timeApart >= 48 * 60 * 60 * 1000) return false;
  const similarity = cosine(a.embedding, b.embedding);
  // Group the same moment despite small changes in pose, framing, or expression.
  // Broader time windows require much stronger visual agreement.
  if (timeApart <= 30 * 60 * 1000) return (similarity >= 0.90 && hash <= 24) || (similarity >= 0.86 && hash <= 16);
  if (timeApart <= 3 * 60 * 60 * 1000) return similarity >= 0.93 && hash <= 18;
  return timeApart < 48 * 60 * 60 * 1000 && similarity >= 0.97 && hash <= 12;
}

// Cheap rejection only. Color and contrast alone cannot establish that a frame is a memory.
export function usableFrame(pixels: Uint8ClampedArray) {
  let n = 0, sum = 0, squares = 0, visible = 0;
  for (let i = 0; i < pixels.length; i += 16) {
    const y = (pixels[i] + 2*pixels[i+1] + pixels[i+2]) / 4;
    n++; sum += y; squares += y*y;
    if (y > 20 && y < 245) visible++;
  }
  const mean = sum / n;
  return visible/n > 0.12 && mean > 15 && mean < 240 && squares/n - mean*mean > 225;
}
