import { writeFile } from 'node:fs/promises';

// Original instrumental, synthesized locally. No external recordings or samples.
export async function makeDefaultMusic(path) {
  const rate = 22050, duration = 120, bpm = 80, beat = 60 / bpm;
  const samples = new Float32Array(rate * duration);
  const chords = [[48, 55, 60, 64], [45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59]];
  const note = (start, length, midi, gain, soft = false) => {
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    for (let i = 0; i < length * rate && Math.floor(start * rate) + i < samples.length; i++) {
      const t = i / rate;
      const envelope = Math.min(1, t / 0.015) * Math.exp(-t / (soft ? 1.2 : 0.35)) * Math.min(1, (length - t) / 0.15);
      const tone = Math.sin(2 * Math.PI * frequency * t) + 0.2 * Math.sin(4 * Math.PI * frequency * t);
      samples[Math.floor(start * rate) + i] += tone * envelope * gain;
    }
  };
  for (let b = 0; b * beat < duration; b++) {
    const chord = chords[Math.floor(b / 8) % chords.length];
    note(b * beat, 2.5, chord[0] - 12, 0.09, true);
    note(b * beat, 2, chord[(b % 3) + 1] + 12, 0.1, true);
    if (b % 2 === 0) note(b * beat + beat / 2, 1.2, chord[2] + 12, 0.055);
    // Soft low drum at each pulse, with a stronger downbeat every four beats.
    for (let i = 0; i < rate * 0.16 && Math.floor(b * beat * rate) + i < samples.length; i++) {
      const t = i / rate;
      samples[Math.floor(b * beat * rate) + i] += Math.sin(2 * Math.PI * (65 * t + 4 * (1 - Math.exp(-25 * t)))) * Math.exp(-28 * t) * (b % 4 === 0 ? 0.15 : 0.07);
    }
  }
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  await writeFile(path, wav);
  return { name: 'Little keepsakes', bpm, offset: 0, confidence: 1, duration, builtin: true, path };
}

export function analyzePcm(pcm, sampleRate = 22050) {
  const hop = 256, count = Math.floor(pcm.length / hop), envelope = new Float64Array(count);
  let previous = 0;
  for (let frame = 0; frame < count; frame++) {
    let energy = 0;
    for (let j = 0; j < hop; j++) energy += pcm[frame * hop + j] ** 2;
    const rms = Math.sqrt(energy / hop);
    envelope[frame] = Math.max(0, rms - previous * 0.85);
    previous = rms;
  }
  const fps = sampleRate / hop;
  let best = -Infinity, bestLag = fps * 60 / 90;
  const start = Math.ceil(fps * 60 / 145), end = Math.floor(fps * 60 / 65);
  for (let lag = start; lag <= end; lag++) {
    let cross = 0, a = 0, b = 0;
    for (let i = lag; i < count; i++) { cross += envelope[i] * envelope[i - lag]; a += envelope[i] ** 2; b += envelope[i - lag] ** 2; }
    const score = cross / Math.sqrt(a * b || 1);
    if (score > best) { best = score; bestLag = lag; }
  }
  let phase = 0, phaseScore = -1;
  for (let p = 0; p < bestLag; p++) {
    let score = 0;
    for (let i = p; i < count; i += bestLag) score += envelope[Math.round(i)] || 0;
    if (score > phaseScore) { phase = p; phaseScore = score; }
  }
  return { bpm: Math.round(fps * 60 / bestLag * 10) / 10, offset: phase / fps, confidence: Math.max(0, best), duration: pcm.length / sampleRate };
}

export function timeScenes(selections, assets, music, requestedDuration = 60) {
  const byId = new Map(assets.map(a => [a.id, a]));
  const beat = 60 / (music.bpm || 80);
  let elapsed = 0;
  const target = Math.min(requestedDuration, music.duration, selections.length * 6);
  const scenes = [];
  for (let i = 0; i < selections.length; i++) {
    const selection = selections[i], asset = byId.get(selection.assetId);
    if (!asset) continue;
    const remaining = target - elapsed;
    if (remaining < 1) break;
    const nominal = Math.min(7, Math.max(3.2, remaining / (selections.length - i)));
    const trimStart = asset.kind === 'video' ? Math.max(0, Math.min(Number(selection.trimStart) || 0, asset.duration - 1)) : 0;
    const maxDuration = Math.min(remaining, asset.kind === 'video' ? asset.duration - trimStart : 8);
    if (maxDuration < 0.5) continue;
    let duration = Math.min(nominal, maxDuration);
    // Snap suitable cuts to a pulse. Never force a short shot just to hit a beat.
    if (music.confidence > 0.18) {
      const boundary = music.offset + Math.round((elapsed + duration - music.offset) / beat) * beat;
      if (boundary - elapsed >= Math.min(2.8, maxDuration) && boundary - elapsed <= maxDuration) duration = boundary - elapsed;
    }
    duration = Math.round(duration * 30) / 30;
    scenes.push({ ...selection, trimStart, duration, start: elapsed, caption: String(selection.caption || 'A moment worth keeping').slice(0, 72) });
    elapsed += duration;
  }
  return scenes;
}
