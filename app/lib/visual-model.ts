export const FEATURE_VERSION = 'clip-moments-v2';
export const VISUAL_VERSION = 'clip-moments-v7';
export const VISUAL_MODEL = 'Xenova/clip-vit-base-patch32';
export const VISUAL_REVISION = '6b7c523703ae26e39be4b03774966f8571c7f523';
export type VisualReason = 'moment' | 'document' | 'routine' | 'object' | 'passive' | 'ground' | 'promo' | 'unclear' | 'unavailable';
export type VisualAssessment = {
  version: string;
  provisional?: boolean;
  // A second, less obvious view with positive evidence. Never promote
  // a negative subject on the strength of nearby photos alone.
  supporting?: 'standalone' | 'event' | false;
  duplicateOf?: string;
  frameFraction?: number;
  checkedAlternates?: boolean;
  eligible: boolean;
  score: number;
  reason: VisualReason;
  label: string;
  margin: number;
  fingerprint: string;
  perceptualHash: string;
  palette?: number[];
  layoutVersion?: number;
  // Drafts written before byte packing stored the same integers as JS numbers.
  embedding: number[] | Int8Array;
};
export type VisualLabel = { id: string; kind: 'positive' | 'negative' | 'neutral'; label: string; prompts: string[] };
export type VisualBank = { version: string; model: string; revision: string; labels: (VisualLabel & { vectors: number[][] })[] };

export async function loadVisualBank() {
  const response = await fetch(`/ai/moments-v1.json?v=${VISUAL_VERSION}`);
  if (!response.ok) throw new Error('The photo model could not load. Please retry.');
  const bank: VisualBank = await response.json();
  if (bank.version !== VISUAL_VERSION || bank.model !== VISUAL_MODEL || bank.revision !== VISUAL_REVISION) throw new Error('Refresh the page to update the photo model.');
  return bank;
}

// The image encoder is unchanged. Apply new descriptions to saved features
// without loading the encoder or decoding the originals again.
export function canRescore(version: string | undefined) {
  return version === FEATURE_VERSION || version === 'clip-moments-v3' || version === 'clip-moments-v4' || version === 'clip-moments-v5' || version === 'clip-moments-v6';
}
export function rescoreAssessment(old: VisualAssessment, bank: VisualBank): VisualAssessment {
  if (!canRescore(old.version) || old.provisional || old.reason === 'unavailable') return old;
  if (old.reason === 'ground' && old.score === 0) return { ...old, version: VISUAL_VERSION };
  if (!old.embedding.length && !old.eligible) return { ...old, version: VISUAL_VERSION };
  if (old.embedding.length !== 512 || !old.embedding.some(Boolean)) return old;
  return { ...classifyImage(old.embedding, bank, old.fingerprint, old.perceptualHash),
    embedding: old.embedding, frameFraction: old.frameFraction, palette: old.palette, layoutVersion: old.layoutVersion, checkedAlternates: old.checkedAlternates };
}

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
  const social = ['people', 'celebration', 'activity', 'performance', 'outing'].includes(positive.id);
  // Personal moments often only narrowly beat the generic "everyday" prompts.
  // Demand more evidence for scenery and ambiguous screen / ground matches.
  const competing = ranked.find(group => ['promo', 'ground', 'document'].includes(group.id));
  const eligible = positive.similarity >= (social ? 0.223 : 0.245)
    && margin >= (social ? 0.002 : 0.016)
    && (!competing || positive.similarity - competing.similarity >= 0.009);
  // Some good travel shots never cleared the scenery cutoff. Use the
  // best *actual* negative separately from the generic neutral label.
  const objection = ranked.find(group => group.kind === 'negative');
  const safe = !competing || positive.similarity - competing.similarity >= 0.009;
  const clear = !objection || positive.similarity - objection.similarity >= 0.002;
  const supporting = !eligible && safe && clear && positive.similarity >= (social ? 0.210 : 0.222)
    && margin >= (social ? -0.012 : -0.004)
    ? margin >= (social ? 0 : 0.006) ? 'standalone' : 'event'
    : false;
  const reason = eligible ? 'moment' : supporting ? 'unclear' : negative.kind === 'negative' ? negative.id as VisualReason : 'unclear';
  return { version: VISUAL_VERSION, eligible, supporting, score: Math.round(Math.max(0, Math.min(100, (social ? 58 : 40) + (positive.similarity - 0.24) * 180 + margin * 220))), reason,
    label: eligible || supporting ? positive.label : negative.label, margin, fingerprint, perceptualHash,
    // Whole-image features for local re-ranking and duplicate comparisons.
    embedding: Int8Array.from(embedding, value => Math.round(value * 127)),
  };
}
export const LAYOUT_VERSION = 2;
// Check both the entire frame and the central area used for a wide cut.
// Distant people at the edge of a portrait can leave just grass in the cut.
export function frameLayout({ data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>) {
  const palette = new Array<number>(48).fill(0);
  const greens = new Array<number>(16).fill(0);
  for (let y = 0; y < 64; y++) {
    const row = Math.floor((y + 0.5) * height / 64) * width;
    for (let x = 0; x < 64; x++) {
      const offset = (row + Math.floor((x + 0.5) * width / 64)) * 4;
      const tile = (y >> 4) * 4 + (x >> 4);
      const r = data[offset], g = data[offset + 1], b = data[offset + 2];
      palette[3 * tile] += r;
      palette[3 * tile + 1] += g;
      palette[3 * tile + 2] += b;
      if (g >= 35 && g > r * 1.03 && g > b * 1.03) greens[tile]++;
    }
  }
  const center = greens.slice(4, 12);
  const fullField = greens.filter(n => n > 128).length >= 14 && greens.reduce((a, b) => a + b, 0) >= 4096 * 0.75;
  const distantField = height > width && center.filter(n => n > 128).length >= 7
    && center.reduce((a, b) => a + b, 0) >= 2048 * 0.72;
  const lawn = (fullField || distantField) && [5, 6, 9, 10].every(i => greens[i] >= 160);
  return { palette: palette.map(n => Math.round(n / 256)), lawn };
}

export function checkLayout(visual: VisualAssessment, layout: ReturnType<typeof frameLayout>): VisualAssessment {
  if (!visual.eligible && !visual.supporting) return visual;
  if (layout.lawn) return { ...visual, eligible: false, supporting: false, label: 'Empty ground', reason: 'ground', score: 0 };
  return { ...visual, palette: layout.palette, layoutVersion: LAYOUT_VERSION };
}

export function hashDistance(a: string, b: string) {
  if (a.length !== 16 || b.length !== 16) return 64;
  let distance = 0;
  for (let i = 0; i < a.length; i++) { let bits = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (bits) { distance += bits & 1; bits >>>= 1; } }
  return distance;
}
export function similarImages(a: VisualAssessment, b: VisualAssessment, timeApart: number) {
  if (a.fingerprint && a.fingerprint === b.fingerprint) return true;
  // Most cross-month comparisons can end without parsing either hash.
  if (timeApart >= 48 * 60 * 60 * 1000 && !a.provisional && !b.provisional) return false;
  const hash = hashDistance(a.perceptualHash, b.perceptualHash);
  if (a.provisional || b.provisional) return hash <= (timeApart <= 30 * 60 * 1000 ? 16 : 4);
  if (hash === 64) return false;
  const similarity = cosine(a.embedding, b.embedding);
  // Group the same moment despite small changes in pose, framing, or expression.
  // Broader time windows require much stronger visual agreement.
  if (timeApart <= 60 * 60 * 1000 && a.palette && b.palette && similarity >= 0.76) {
    let difference = 0;
    for (let i = 0; i < 48; i++) difference += Math.abs(a.palette[i] - b.palette[i]);
    if (difference / 48 <= 16) return true;
  }
  if (timeApart <= 5 * 60 * 1000 && (similarity >= 0.90 || (similarity >= 0.84 && hash <= 24))) return true;
  if (timeApart <= 30 * 60 * 1000) return (similarity >= 0.90 && hash <= 28) || (similarity >= 0.86 && hash <= 19);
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
