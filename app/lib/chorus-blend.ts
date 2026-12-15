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
  introEnd: 39.9, chorusStart: 175.4, end: 208.65,
  bpm: 128, introDb: 3.5, chorusDb: -5.8, accents: [0, 16, 32, 48, 60, 64],
};

export async function cueForRecording(file: Blob): Promise<ChorusCue | undefined> {
  // A different release (even under the same filename) can have a different pickup.
  if (file.size !== 3646602 || !globalThis.crypto?.subtle) return;
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const id = Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
  if (id === 'e328321f8fa8190be9637e910b0d345215a5a9c4ba51d9923bdfbdb5e51f9a33') return finalChorus;
}

// The piano and first chorus push ahead of the drums. These are measured
// attacks in the approved mix, not beat numbers or positions in the movie.
export function recapGrid(start = 2.340204081632653): BeatGrid {
  const shift = 2.340204081632653 - start;
  const period = 60 / finalChorus.bpm;
  const anchor = finalChorus.chorusStart - start;
  const finalBeat = Math.floor(anchor / period);
  const at = (t: number) => t + shift;
  return {
    period, offset: anchor - finalBeat * period, lift: finalBeat - 216,
    accents: [8, ...[-224, -216, -200, -184, -168, -152, -120].map(n => finalBeat + n)],
    phrases: [
      [56.74, 57.69, 58.61].map(at),
      [120.59, 121.52, 122.46].map(at),
    ],
    stresses: [
      5.205, 7.534, 11.357, 15.145, 18.901, 22.694, 26.477, 30.229, 34.046, 37.799,
      38.81, 39.73, 41.606, 45.40, 49.14, 52.81, 53.91, 54.82, 55.78,
      60.46, 61.36, 62.29, 64.23, 66.47, 68.028,
      75.56, 83.06, 90.56, 98.06, 101.81, 102.75, 103.69, 105.58, 109.29, 113.06,
      117.75, 118.68, 119.64, 124.29, 125.22, 126.16, 128.04,
    ].map(at),
    release: at(130.34),
  };
}

// Reopening the standalone edit must produce the same timing as loading
// the source recording. Don't apply this arrangement to an unrelated MP3.
export async function isRecapEdit(file: Blob) {
  if (file.size !== 4290115 || !globalThis.crypto?.subtle) return false;
  const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('') ===
    '03e247f77162f6a971fd8a74563115d856aa383322081f98864cdf7af60a6c7d';
}

function ease(t: number) {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
}

// Skip only a quiet lead-in. Keep a little air ahead of the first attack,
// and use the earliest audible channel so a stereo pickup stays intact.
function firstFrame(channels: Float32Array[], rate: number, introEnd: number) {
  const limit = Math.floor(rate * Math.min(5, introEnd / 2));
  for (let i = 0; i < limit; i++) {
    if (channels.some(channel => Math.abs(channel[i]) >= 0.0001)) {
      return Math.max(0, i - Math.round(rate * 0.016));
    }
  }
  return 0;
}

function pcmWave(frames: number, count: number, rate: number) {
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

  return { buffer, wav };
}

// Keep the music-video recording in order, from the first piano note through
// the last vocal. Only fade the trailing outdoor sound. Anchor the grid to
// the final downbeat, so cutting the quiet lead-in moves every cue with it.
export function fullRecording(channels: Float32Array[], rate: number, cue: ChorusCue, ending = false) {
  const duration = ending ? 134 : 209;
  // The last two choruses share the same performance here. Cross-correlation
  // puts the matching transient 3.515 ms past the nominal 152-beat shift.
  // Align both channels to the same sample to avoid a doubled voice.
  const period = 60 / cue.bpm;
  const skip = ending ? Math.round((152 * period + 0.003515) * rate) : 0;
  const start = firstFrame(channels, rate, cue.introEnd);
  const frames = Math.round(duration * rate);
  if (!channels.length || channels.some(src => src.length < start + frames + skip)) {
    throw new Error('The full recording is incomplete.');
  }
  const anchor = cue.chorusStart - start / rate;
  const finalBeat = Math.floor(anchor / period);
  const grid: BeatGrid = ending ? recapGrid(start / rate) : {
    period, offset: anchor - finalBeat * period,
    lift: finalBeat - 218,
    accents: [8, ...[-288, -224, -218, -154, -90, -42, 0, 32, 60, 64, 69].map(n => finalBeat + n)],
  };
  const { buffer, wav } = pcmWave(frames, channels.length, rate);
  // Use a single gain for the entire master, including inter-sample peaks
  // that the MP3 decoder can return above unity.
  let peak = 1;
  for (const src of channels) {
    for (let i = start; i < start + frames + skip; i++) peak = Math.max(peak, Math.abs(src[i]));
  }
  const gain = 0.97 * 32767 / peak;
  const join = Math.round((cue.chorusStart + 24 * period) * rate) - skip - start;
  const overlap = Math.round(4 * period * rate);
  const fade = rate * (ending ? 1.15 : 3);
  for (let i = 0; i < frames; i++) {
    // Complementary gains keep the level steady for correlated audio.
    const mix = ending ? ease((i - join) / overlap) : 0;
    const level = gain * ease((frames - 1 - i) / fade);
    for (let c = 0; c < channels.length; c++) {
      const src = channels[c];
      const value = mix === 0 ? src[start + i] : src[start + i] * (1 - mix) + src[start + i + skip] * mix;
      wav.setInt16(44 + (i * channels.length + c) * 2, Math.round(value * level), true);
    }
  }
  return { buffer, grid, duration };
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
  const start = firstFrame(channels, rate, introEnd);
  const join = Math.round(introEnd * rate) - start;
  const lift = Math.floor(join / rate / period);
  const grid: BeatGrid = { period, offset: join / rate - lift * period, lift,
    accents: [8, ...cue.accents.map(n => lift + n)] };
  const skip = Math.round(chorusStart * rate) - join;
  const frames = Math.round(end * rate) - skip;
  const beat = period * rate;
  const { buffer, wav } = pcmWave(frames, count, rate);
  const verse = 10 ** (cue.introDb / 20), chorus = 10 ** (cue.chorusDb / 20);
  const filter = 1 - Math.exp(-2 * Math.PI * 1300 / rate);
  channels.forEach((src, c) => {
    let low = 0;
    for (let i = 0; i < frames; i++) {
      const t = (i - join) / beat;
      let x = t < 0.5 ? src[start + i] * verse * (1 - ease((t + 2.1) / 2.6)) : 0;
      if (t > -8) {
        const j = i + skip;
        let incoming = src[j];
        // Bring in the sides of the backing track over two bars. Tuck the
        // previous vocal and drums behind the piano, then restore the full
        // stereo mix by the new vocal pickup. No tempo or pitch change.
        if (t < 0.65) {
          if (count === 2) {
            const middle = (channels[0][j] + channels[1][j]) * 0.5;
            incoming -= middle * 0.55 * (1 - ease((t + 1.4) / 2));
          }
          low += filter * (incoming - low);
          incoming = (low + (incoming - low) * ease((t + 5.35) / 6)) * ease((t + 8) / 8.5);
        }
        x += incoming * chorus * (0.6 + 0.4 * ease(t / 16));
      }
      x *= ease((frames - 1 - i) / (3 * beat));
      if (Math.abs(x) > 0.9) x = Math.sign(x) * (0.9 + 0.08 * Math.tanh((Math.abs(x) - 0.9) / 0.08));
      wav.setInt16(44 + (i * count + c) * 2, Math.round(x * 32767), true);
    }
  });
  return { buffer, grid, duration: frames / rate };
}

export async function prepareRecording(file: Blob, cue: ChorusCue) {
  const decoder = new OfflineAudioContext(2, 1, 44100);
  const song = await decoder.decodeAudioData(await file.arrayBuffer());
  const channels = Array.from({length: song.numberOfChannels}, (_, i) => song.getChannelData(i));
  const audio = ({buffer, grid, duration}: ReturnType<typeof arrangeChorus>) =>
    ({ file: new Blob([buffer], {type:'audio/wav'}), grid, duration });
  return {
    recap: audio(fullRecording(channels, song.sampleRate, cue, true)),
    full: audio(fullRecording(channels, song.sampleRate, cue)),
    blend: audio(arrangeChorus(channels, song.sampleRate, cue)),
  };
}
