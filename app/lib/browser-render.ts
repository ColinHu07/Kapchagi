import type { LocalAssetManifest, OutputRatio, StoryBeat } from './types';
import { filmTimeline, fitWholeClip } from './film-timeline';
import { cueClip, openAssetMedia, storedMedia } from './media-store';

export type BrowserFilm = { url: string; extension: string; duration: number; blob: Blob };

const FPS = 30;
type Scene = ReturnType<typeof filmTimeline>[number] & {
  beat: StoryBeat;
  asset: LocalAssetManifest;
  media?: HTMLVideoElement | ImageBitmap;
};

async function loadClip(video: HTMLVideoElement, url: string, name: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      video.onloadeddata = video.onerror = null;
    };
    const abort = () => { cleanup(); reject(signal.reason); };
    const fail = () => { cleanup(); reject(new Error(`Cannot open ${name}. Try an MP4 copy.`)); };
    const timeout = setTimeout(fail, 15000);
    signal.addEventListener('abort', abort, { once: true });
    video.onloadeddata = () => { cleanup(); resolve(); };
    video.onerror = fail;
    video.src = url;
  });
}

function ease(value: number) {
  const p = Math.max(0, Math.min(1, value));
  return p * p * (3 - 2 * p);
}

// Draw a reusable alpha mask once. A smaller source crop zooms through the
// numerals without allocating an oversized canvas, even on Retina displays.
function yearMask(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const rows = width < height ? ['20', '26'] : ['2026'];
  ctx.save();
  ctx.fillStyle = '#f3eddd';
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.font = '900 160px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const scale = Math.min(width * 0.90 / ctx.measureText(rows[0]).width, height * 0.84 / (rows.length * 128));
  ctx.translate(width / 2, height / 2);
  ctx.scale(scale, scale);
  rows.forEach((text, i) => ctx.fillText(text, 0, (i - (rows.length - 1) / 2) * 128 + 4));
  ctx.restore();
}

// This export records real frames and audio locally. No upload or simulated job.
export async function renderBrowserFilm(options: {
  beats: StoryBeat[];
  assets: LocalAssetManifest[];
  ratio: OutputRatio;
  seconds: number;
  musicUrl: string;
  signal: AbortSignal;
  onProgress: (value: number) => void;
}): Promise<BrowserFilm> {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    throw new Error('Video export is unavailable in this browser. Try a current version of Safari or Chrome.');
  }
  const mimeType = ['video/mp4;codecs=avc1.42001E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('This browser cannot export video. Try Safari or Chrome.');
  options.signal.throwIfAborted();
  const controller = new AbortController();
  const { signal } = controller;
  const cancel = () => controller.abort(options.signal.reason);
  // A background tab can suspend animation callbacks while the audio and
  // recorder continue. Tear down straight away, even if no more frames arrive.
  const interrupted = () => {
    if (document.hidden) controller.abort(new Error('Keep this tab open while your video exports.'));
  };
  const canvas = document.createElement('canvas');
  const outgoing = document.createElement('canvas');
  const context = new AudioContext();
  let stream: MediaStream | undefined;
  const releases = new Map<number, () => void>();
  let source: AudioBufferSourceNode | null = null;
  let recorder: MediaRecorder | null = null;
  let frame = 0;
  document.addEventListener('visibilitychange', interrupted);
  options.signal.addEventListener('abort', cancel, { once: true });
  try {
    interrupted();
    signal.throwIfAborted();
    await context.resume();
    const destination = context.createMediaStreamDestination();
    canvas.width = outgoing.width = options.ratio === 'portrait' ? 720 : 1280;
    canvas.height = outgoing.height = options.ratio === 'portrait' ? 1280 : 720;
    const ctx = canvas.getContext('2d', { alpha: false });
    const snapshot = outgoing.getContext('2d');
    if (!ctx || !snapshot) throw new Error('The video canvas could not start.');
    stream = canvas.captureStream(FPS);
    for (const track of destination.stream.getAudioTracks()) stream.addTrack(track);
    const response = await fetch(options.musicUrl, { signal });
    if (!response.ok) throw new Error('Your song could not be opened. Choose it again.');
    const music = await context.decodeAudioData(await response.arrayBuffer());
    signal.throwIfAborted();
    const byId = new Map(options.assets.map(asset => [asset.id, asset]));
    const selected = options.beats;
    if (!selected.length) throw new Error('Add at least one photo or video.');
    const total = Math.min(options.seconds, music.duration, selected.length * 4);
    const tempo = findTempo(music);
    const pulse = tempo ? 60 / tempo : 0;
    const timeline = filmTimeline(selected.length, total, pulse, selected.map(beat => byId.get(beat.assetId)?.kind === 'video'));
    const scenes: Scene[] = selected.map((beat, index) => {
      const asset = byId.get(beat.assetId);
      if (!asset?.previewUrl && !asset?.mediaKey) throw new Error('Some photos need to be selected again before exporting.');
      return { beat, asset, ...timeline[index] };
    });
    async function prepare(index: number) {
      if (index >= scenes.length) return;
      signal.throwIfAborted();
      const scene = scenes[index];
      const { beat, asset } = scene;
      if (asset.kind === 'video') {
        const original = await openAssetMedia(asset);
        if (signal.aborted) { original.release(); signal.throwIfAborted(); }
        const video = document.createElement('video');
        let clipAudio: MediaElementAudioSourceNode | undefined;
        let gain: GainNode | undefined;
        releases.set(index, () => {
          video.pause();
          clipAudio?.disconnect();
          gain?.disconnect();
          video.removeAttribute('src');
          video.load();
          original.release();
          scene.media = undefined;
        });
        video.playsInline = true;
        video.preload = 'auto';
        video.loop = true;
        video.muted = !beat.originalAudio;
        await loadClip(video, original.url, asset.name, signal);
        await cueClip(video, asset.visual, scene.end - scene.start, beat.trimStartMs, signal);
        signal.throwIfAborted();
        if (beat.originalAudio) {
          gain = context.createGain();
          gain.gain.value = 0.65;
          clipAudio = context.createMediaElementSource(video);
          clipAudio.connect(gain).connect(destination);
        }
        scene.media = video;
      } else {
        // IndexedDB already supplies a blob. Avoid fetching another copy of it.
        const blob = asset.mediaKey ? (await storedMedia(asset.mediaKey))?.blob : await (await fetch(asset.previewUrl!, { signal })).blob();
        signal.throwIfAborted();
        if (!blob) throw new Error('This photo is no longer saved in this browser. Add it again.');
        const longest = Math.max(asset.width, asset.height);
        const resize = longest > 1600 ? (asset.width >= asset.height ? { resizeWidth: 1600 } : { resizeHeight: 1600 }) : undefined;
        let bitmap: ImageBitmap;
        try { bitmap = await createImageBitmap(blob, resize); }
        catch { throw new Error(`Cannot decode ${asset.name}. Try a JPEG copy.`); }
        if (signal.aborted) { bitmap.close(); signal.throwIfAborted(); }
        scene.media = bitmap;
        releases.set(index, () => { bitmap.close(); scene.media = undefined; });
      }
    }
    // Decode serially. Keep only the active scene and two upcoming scenes.
    for (let i = 0; i < 3; i++) await prepare(i);
    let decoding = Promise.resolve();
    options.onProgress(8);
    await document.fonts.ready;
    signal.throwIfAborted();
    source = context.createBufferSource();
    source.buffer = music;
    const musicGain = context.createGain();
    source.connect(musicGain).connect(destination);
    const chunks: Blob[] = [];
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3500000 });
    const finished = new Promise<Blob>((resolve, reject) => {
      recorder!.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder!.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      recorder!.onerror = () => {
        const error = new Error('The browser could not finish this export. Try a shorter recap.');
        controller.abort(error);
        reject(error);
      };
    });
    // Keep a handler attached even if a separate render error triggers cleanup.
    void finished.catch(() => undefined);
    let maskReady = false;
    const draw = (scene: Scene, time: number, alpha = 1, push = 1) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#f3eddd'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const portrait = options.ratio === 'portrait';
      const margin = portrait ? 44 : 72;
      const area = { x: margin, y: margin, w: canvas.width - margin * 2, h: canvas.height - margin * 2 - (scene.beat.caption ? 78 : 30) };
      ctx.fillStyle = '#fffdf6'; ctx.fillRect(area.x - 12, area.y - 12, area.w + 24, area.h + 24);
      const media = scene.media!;
      const mw = media instanceof HTMLVideoElement ? media.videoWidth : (media as ImageBitmap).width;
      const mh = media instanceof HTMLVideoElement ? media.videoHeight : (media as ImageBitmap).height;
      const crop = portrait ? scene.beat.cropPortrait : scene.beat.cropLandscape;
      const zoom = 1 + Math.min(1, Math.max(0, (time - scene.start) / (scene.end - scene.start))) * 0.025;
      const fit = media instanceof HTMLVideoElement && fitWholeClip(mw, mh, portrait);
      const scale = fit ? Math.min(area.w / mw, area.h / mh) : Math.max(area.w / mw, area.h / mh) * zoom * push;
      const x = area.x - (mw * scale - area.w) * crop.x / 100;
      const y = area.y - (mh * scale - area.h) * crop.y / 100;
      ctx.beginPath(); ctx.rect(area.x, area.y, area.w, area.h); ctx.clip();
      ctx.drawImage(media, x, y, mw * scale, mh * scale);
      if (scene.reveal && time < scene.end * 0.80) {
        const rect = fit ? { x, y, w: mw * scale, h: mh * scale } : area;
        if (!maskReady) { yearMask(snapshot, rect.w, rect.h); maskReady = true; }
        const p = time / scene.end;
        const fraction = 1 / (1 + p * 0.14 + 5 * ease((p - 0.37) / 0.43) ** 3);
        ctx.globalAlpha = 1 - ease((p - 0.57) / 0.23);
        ctx.drawImage(outgoing, (1 - fraction) * rect.w * 0.38, (1 - fraction) * rect.h * 0.5,
          rect.w * fraction, rect.h * fraction, rect.x, rect.y, rect.w, rect.h);
      }
      ctx.restore();
      if (scene.beat.caption) {
        ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = '#50392b';
        ctx.font = `${portrait ? 33 : 32}px Gaegu`; ctx.textAlign = 'center';
        ctx.fillText(scene.beat.caption, canvas.width / 2, canvas.height - margin / 2 - 15, canvas.width - margin * 2);
        ctx.restore();
      }
    };
    // The outgoing scene is one 720p capture, including its caption. This
    // lets us release its decoder immediately, even during a split or zoom.
    const transition = (index: number, time: number) => {
      const scene = scenes[index];
      const elapsed = time - scene.start;
      if (elapsed >= scene.transition) { draw(scene, time); return; }
      const p = elapsed / scene.transition;
      const t = ease(p);
      const direction = Math.floor((index - 1) / 3) % 2 ? -1 : 1;
      const { width, height } = canvas;
      if (scene.effect === 'whip') {
        const shift = direction * Math.round(width * t);
        ctx.drawImage(outgoing, -shift, 0);
        ctx.save();
        ctx.translate(direction * width - shift, 0);
        draw(scene, time);
        ctx.restore();
      } else if (scene.effect === 'split') {
        draw(scene, time);
        for (let row = 0; row < 3; row++) {
          const shift = Math.round(width * ease((p - row * 0.075) / 0.85));
          const y = Math.floor(row * height / 3), h = Math.floor((row + 1) * height / 3) - y;
          ctx.drawImage(outgoing, 0, y, width, h, (row === 1 ? -direction : direction) * shift, y, width, h);
        }
      } else {
        const grow = 0.18 * t;
        ctx.drawImage(outgoing, -width * grow / 2, -height * grow / 2, width * (1 + grow), height * (1 + grow));
        draw(scene, time, ease((p - 0.2) / 0.6), 1 + 0.12 * (1 - t));
      }
    };
    draw(scenes[0], 0);
    let active = -1;
    recorder.start(250);
    const audioStart = context.currentTime;
    musicGain.gain.setValueAtTime(0, audioStart);
    musicGain.gain.linearRampToValueAtTime(0.8, audioStart + 0.5);
    musicGain.gain.setValueAtTime(0.8, audioStart + Math.max(0.5, total - 1));
    musicGain.gain.linearRampToValueAtTime(0, audioStart + total);
    source.start(audioStart);
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      let lastFrame = -1, lastPercent = 8;
      const tick = () => {
        try {
          signal.throwIfAborted();
          const time = context.currentTime - audioStart;
          if (time >= total) { signal.removeEventListener('abort', abort); resolve(); return; }
          // Tie the cadence to the audio clock. A 120 Hz display needs no
          // more canvas work than a 30 Hz one for the same movie.
          const currentFrame = Math.floor(time * FPS);
          if (currentFrame === lastFrame) { frame = requestAnimationFrame(tick); return; }
          lastFrame = currentFrame;
          if (active < 0 || time >= scenes[active].end) {
            const index = active + 1;
            if (time >= scenes[index].end) throw new Error('This browser could not keep up with the export. Try fewer photos or a longer recap.');
            const media = scenes[index].media;
            if (!media) throw new Error('A photo took too long to load. Please retry the export.');
            if (active >= 0) {
              if (scenes[index].transition) snapshot.drawImage(canvas, 0, 0);
              releases.get(active)?.();
              releases.delete(active);
              decoding = decoding.then(() => prepare(index + 2)).catch(error => controller.abort(error));
            }
            active = index;
            if (media instanceof HTMLVideoElement) {
              void media.play().catch(() => {
                if (active === index) controller.abort(new Error('A clip could not play. Try exporting it as MP4 first.'));
              });
            }
          }
          transition(active, time);
          const percent = 8 + Math.floor(time / total * 91);
          if (percent !== lastPercent) { options.onProgress(percent); lastPercent = percent; }
          frame = requestAnimationFrame(tick);
        } catch (error) { reject(error); }
      };
      tick();
    });
    recorder.stop();
    const blob = await new Promise<Blob>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(() => controller.abort(new Error('The browser took too long to finish saving the movie.')), 15000);
      void finished.then(resolve, reject).finally(() => { clearTimeout(timer); signal.removeEventListener('abort', abort); });
    });
    if (!blob.size) throw new Error('No video was produced. Try again with fewer photos.');
    options.onProgress(100);
    return { url: URL.createObjectURL(blob), extension: mimeType.startsWith('video/mp4') ? 'mp4' : 'webm', duration: total, blob };
  } finally {
    controller.abort();
    cancelAnimationFrame(frame);
    document.removeEventListener('visibilitychange', interrupted);
    options.signal.removeEventListener('abort', cancel);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    try { source?.stop(); } catch { /* Loading can fail before the audio starts. */ }
    stream?.getTracks().forEach(track => track.stop());
    releases.forEach(release => release());
    canvas.width = canvas.height = outgoing.width = outgoing.height = 0;
    await context.close();
  }
}

function findTempo(buffer: AudioBuffer): number | null {
  const samples = buffer.getChannelData(0);
  const hop = Math.round(buffer.sampleRate / 80);
  const count = Math.min(Math.floor(samples.length / hop), 80 * 90);
  const envelope = new Float32Array(count);
  let previous = 0;
  for (let i = 0; i < count; i++) {
    let energy = 0;
    for (let j = 0; j < hop; j += 4) energy += samples[i * hop + j] ** 2;
    envelope[i] = Math.max(0, energy - previous * 0.85); previous = energy;
  }
  let best = 0, bestLag = 0;
  for (let lag = 33; lag <= 74; lag++) {
    let cross = 0, a = 0, b = 0;
    for (let i = lag; i < count; i++) { cross += envelope[i] * envelope[i - lag]; a += envelope[i] ** 2; b += envelope[i - lag] ** 2; }
    const score = cross / Math.sqrt(a * b || 1);
    if (score > best) { best = score; bestLag = lag; }
  }
  return best > 0.22 ? 80 * 60 / bestLag : null;
}
