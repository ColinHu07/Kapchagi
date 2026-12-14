import type { BeatGrid } from './beat-grid';

// Source positions are seconds, musical positions are beats relative to the join.
// Only the cue sheet is recording-specific. Never ship the recording with the app.
export interface ChorusCue {
  introEnd: number;
  chorusStart: number;
  end: number;
  bpm: number;
  introDb: number;
  chorusDb: number;
  accents: number[];
}

export const finalChorus: ChorusCue = {
  introEnd: 38.025, chorusStart: 175.4, end: 208.65,
  bpm: 128, introDb: 3.5, chorusDb: -5.8, accents: [0, 16, 32, 48, 60, 64],
};

export async function cueForRecording(file: Blob): Promise<ChorusCue | undefined> {
  // A different release (even under the same filename) can have a different pickup.
  if (file.size !== 3646602 || !globalThis.crypto?.subtle) return;
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const id = Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
  if (id === 'e328321f8fa8190be9637e910b0d345215a5a9c4ba51d9923bdfbdb5e51f9a33') return finalChorus;
}

function ease(t: number) {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
}

// Render once to interleaved 16-bit PCM, so both the audio element and the
// recorder hear the same splice. No second copy of the full decoded song.
export function arrangeChorus(channels: Float32Array[], rate: number, cue: ChorusCue) {
  const { introEnd, chorusStart, end, bpm } = cue;
  const period = 60 / bpm;
  const count = channels.length;
  if (!(bpm >= 50 && bpm <= 220 && introEnd > 2 * period && chorusStart > introEnd + 2 * period &&
      end > chorusStart + 4 * period && end <= 600 && rate >= 8000 && rate <= 192000) ||
      ![1,2].includes(count) || channels.some(c => c.length < Math.round(rate * end))) {
    throw new Error('The song does not match the chorus timing.');
  }
  const lift = Math.floor(introEnd / period);
  const grid: BeatGrid = { period, offset: introEnd - lift * period, lift,
    accents: [8, ...cue.accents.map(n => lift + n)] };
  const join = Math.round(introEnd * rate);
  const skip = Math.round(chorusStart * rate) - join;
  const frames = Math.round(end * rate) - skip;
  const beat = period * rate;
  const buffer = new ArrayBuffer(44 + frames * count * 2);
  const wav = new DataView(buffer);
  wav.setUint32(0, 0x52494646); // RIFF
  wav.setUint32(4, buffer.byteLength - 8, true);
  wav.setUint32(8, 0x57415645); // WAVE
  wav.setUint32(12, 0x666d7420); // fmt
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, count, true);
  wav.setUint32(24, rate, true);
  wav.setUint32(28, rate * count * 2, true);
  wav.setUint16(32, count * 2, true);
  wav.setUint16(34, 16, true);
  wav.setUint32(36, 0x64617461); // data
  wav.setUint32(40, buffer.byteLength - 44, true);

  const verse = 10 ** (cue.introDb / 20), chorus = 10 ** (cue.chorusDb / 20);
  channels.forEach((src, c) => {
    let low = 0;
    for (let i = 0; i < frames; i++) {
      const t = (i - join) / beat;
      let x = t < 1.5 ? src[i] * verse * (1 - ease((t + 1) / 2.5)) : 0;
      if (t > -2) {
        const sample = src[i + skip];
        // Ease in two beats of the instrumental, opening the filter just before
        // the downbeat. Leave the vocal pickup and the piano decay intact.
        let incoming = sample;
        if (t < 0) {
          low += (1 - Math.exp(-2 * Math.PI * 650 / rate)) * (sample - low);
          incoming = (low + (sample - low) * ease((t + 0.65) / 0.65)) * ease(1 + t / 2);
        }
        x += incoming * chorus * (0.75 + 0.25 * ease((t + 0.5) / 4.5));
      }
      x *= ease((frames - 1 - i) / (3 * beat));
      if (Math.abs(x) > 0.9) x = Math.sign(x) * (0.9 + 0.08 * Math.tanh((Math.abs(x) - 0.9) / 0.08));
      wav.setInt16(44 + (i * count + c) * 2, Math.round(x * 32767), true);
    }
  });
  return { buffer, grid, duration: frames / rate };
}

export async function blendRecording(file: Blob, cue: ChorusCue) {
  const decoder = new OfflineAudioContext(2, 1, 44100);
  const song = await decoder.decodeAudioData(await file.arrayBuffer());
  const channels = Array.from({length: song.numberOfChannels}, (_, i) => song.getChannelData(i));
  const edit = arrangeChorus(channels, song.sampleRate, cue);
  return { file: new Blob([edit.buffer], {type:'audio/wav'}), grid: edit.grid, duration: edit.duration };
}
