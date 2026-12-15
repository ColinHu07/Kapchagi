export interface BeatGrid {
  period: number;
  offset: number;
  accents: number[];
  lift?: number;
  // Exact times on the decoded soundtrack. A phrase asks for consecutive
  // cuts on its syllables, while stresses only guide a nearby cut.
  phrases?: number[][];
  stresses?: number[];
  release?: number;
}

// A pre-edited soundtrack may carry its producer's cue sheet. Only read
// bounded, UTF-8 ID3v2.4 user text frames. A normal upload needs no tags.
export function embeddedGrid(data: ArrayBuffer): BeatGrid | undefined {
  if (!data || data.byteLength < 20) return;
  const bytes = new Uint8Array(data);
  const text = new TextDecoder();
  if (text.decode(bytes.subarray(0, 3)) !== 'ID3' || bytes[3] !== 4 || bytes[5]) return;
  const size = (i: number) => bytes[i] * 2 ** 21 + bytes[i + 1] * 2 ** 14 + bytes[i + 2] * 128 + bytes[i + 3];
  const limit = Math.min(10 + size(6), bytes.length, 65536);
  for (let i = 10; i + 10 < limit;) {
    const end = i + 10 + size(i + 4);
    if (end > limit || !bytes[i]) break;
    if (text.decode(bytes.subarray(i, i + 4)) === 'TXXX' && bytes[i + 10] === 3 && end - i < 1024) {
      const [key, raw] = text.decode(bytes.subarray(i + 11, end)).split('\0');
      if (key === 'KAPCHAGI_GRID' && raw && /^[\d.,]+(?:;lift=\d+)?$/.test(raw)) {
        const [values, marker] = raw.split(';lift=');
        const [bpm, offset, ...accents] = values.split(',').map(Number);
        const lift = Number(marker);
        if (marker && (!accents.includes(lift) || lift <= 8)) return;
        if (bpm >= 50 && bpm <= 220 && offset >= 0 && offset < 60 / bpm &&
          accents.every(n => Number.isInteger(n) && n >= 0 && n <= 512)) return { period: 60 / bpm, offset, accents, ...(marker ? {lift} : {}) };
      }
    }
    i = end;
  }
}

// Look for repeated attacks, not loud passages. Fold onset energy onto
// candidate grids at fractional BPM, fitting both tempo and phase so a
// rounded sample lag cannot drift several frames over a minute.
export function detectGrid(samples: Float32Array, rate: number, seconds: number): BeatGrid | undefined {
  const hop = Math.max(1, Math.round(rate / 200));
  const bins = Math.floor(Math.min(samples.length, rate * Math.min(seconds, 90)) / hop);
  if (bins < 800) return;
  const flux = new Float32Array(bins);
  let bass = 0, last = 0, floor = 0, bright = 0, total = 0;
  const alpha = 1 - Math.exp(-2 * Math.PI * 160 / rate);
  for (let i = 0; i < bins; i++) {
    let low = 0, high = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) {
      const x = samples[j];
      bass += alpha * (x - bass);
      low += bass * bass;
      high += (x - last) ** 2;
      last = x;
    }
    const a = Math.log1p(1000 * low / hop), b = Math.log1p(1000 * high / hop);
    flux[i] = Math.max(0, a - floor) + Math.max(0, b - bright);
    total += flux[i];
    floor = Math.max(a, floor * 0.85);
    bright = Math.max(b, bright * 0.85);
  }
  if (total < 1) return;
  const phase = new Float64Array(64);
  let best = 0, bpm = 120, offset = 0;
  const score = (tempo: number) => {
    const step = hop * tempo / (60 * rate);
    phase.fill(0);
    for (let i = 0; i < bins; i++) phase[Math.round(i * step * 64) & 63] += flux[i];
    for (let i = 0; i < 64; i++) {
      const value = phase[i] + 0.78 * (phase[(i - 1) & 63] + phase[(i + 1) & 63]) +
        0.38 * (phase[(i - 2) & 63] + phase[(i + 2) & 63]);
      if (value > best) { best = value; bpm = tempo; offset = i / 64; }
    }
  };
  for (let t = 75; t <= 165; t += 0.25) score(t);
  const coarse = bpm;
  for (let i = -14; i <= 14; i++) score(coarse + i / 100);
  if (best / total < 0.10) return;
  return { period: 60 / bpm, offset: offset * 60 / bpm, accents: [] };
}
