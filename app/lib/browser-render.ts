import type { LocalAssetManifest, OutputRatio, StoryBeat } from './types';
import { detectGrid, embeddedGrid, type BeatGrid } from './beat-grid';
import { createRecapIntro } from './recap-intro';
import { ambience, drawStack, transitionFrame } from './recap-motion';
import { gradePhoto } from './recap-color';
import { planRecap, recapDuration, type RecapScene } from './recap-plan';
import { cueClip, openAssetMedia, storedMedia } from './media-store';

export type BrowserFilm = { url: string; extension: string; duration: number; blob: Blob };

const FPS = 30;
// On 44.1 kHz MP4 exports the recorder can retain the AAC encoder's
// 2112-sample lead-in even when an embedded browser reports a Chromium
// user agent. Keep this out of the musical cues and WebM playback.
export function recordingDelay(mime: string, rate: number, webkit: boolean, safari: boolean) {
  if (!mime.startsWith('video/mp4') || !rate || (!webkit && rate !== 44100)) return 0;
  return 2112 / rate + (webkit ? (safari ? 2 : 1) / FPS : 0);
}

type Scene = RecapScene & {
  beat: StoryBeat;
  asset: LocalAssetManifest;
  media?: HTMLVideoElement | ImageBitmap;
  stack?: ImageBitmap[];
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

async function loadPhoto(asset: LocalAssetManifest, limit: number, signal: AbortSignal) {
  const blob = asset.mediaKey ? (await storedMedia(asset.mediaKey))?.blob : await (await fetch(asset.previewUrl!, { signal })).blob();
  signal.throwIfAborted();
  if (!blob) throw new Error('This photo is no longer saved in this browser. Add it again.');
  const resize = Math.max(asset.width, asset.height) > limit ?
    (asset.width >= asset.height ? { resizeWidth: limit } : { resizeHeight: limit }) : undefined;
  let bitmap: ImageBitmap;
  try { bitmap = await gradePhoto(await createImageBitmap(blob, resize)); }
  catch { throw new Error(`Cannot decode ${asset.name}. Try a JPEG copy.`); }
  if (signal.aborted) { bitmap.close(); signal.throwIfAborted(); }
  return bitmap;
}

// This export records real frames and audio locally. No upload or simulated job.
export async function renderBrowserFilm(options: {
  beats: StoryBeat[];
  assets: LocalAssetManifest[];
  ratio: OutputRatio;
  seconds: number;
  musicUrl: string;
  musicGrid?: BeatGrid;
  allowClipAudio?: boolean;
  finishSong?: boolean;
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
  const tiles: ImageBitmap[] = [];
  let intro: ReturnType<typeof createRecapIntro> | undefined;
  function closeIntro() {
    intro?.dispose();
    intro = undefined;
    for (const image of tiles.splice(0)) image.close();
  }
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
    // The audio-clock tick below already limits paints to 30 fps. A
    // second fixed-rate sampler can miss alternating frames when its
    // timer and the display refresh fall on opposite sides of a paint.
    stream = canvas.captureStream();
    for (const track of destination.stream.getAudioTracks()) stream.addTrack(track);
    const response = await fetch(options.musicUrl, { signal });
    if (!response.ok) throw new Error('Your song could not be opened. Choose it again.');
    const data = await response.arrayBuffer();
    // decodeAudioData can detach the buffer. Read markers first.
    const markers = options.musicGrid ?? embeddedGrid(data);
    const music = await context.decodeAudioData(data);
    signal.throwIfAborted();
    const byId = new Map(options.assets.map(asset => [asset.id, asset]));
    const selected = options.beats;
    if (!selected.length) throw new Error('Add at least one photo or video.');
    const total = recapDuration(options.seconds, music.duration, selected.length, markers, options.finishSong);
    const grid = markers ?? detectGrid(music.getChannelData(0), music.sampleRate, total);
    const shots = selected.map(beat => {
      const asset = byId.get(beat.assetId);
      if (!asset?.previewUrl && !asset?.mediaKey) throw new Error('Some photos need to be selected again before exporting.');
      return { beat, asset };
    });
    const scenes: Scene[] = planRecap(shots, options.ratio === 'portrait', total, grid)
      .map(scene => ({ ...scene, ...shots[scene.indices[0]] }));
    if (scenes[0].intro) {
      intro = createRecapIntro(canvas.width, canvas.height);
      const posters = shots.filter(({ asset }) => asset.previewUrl && asset.previewIsImage);
      const count = Math.min(20, posters.length);
      for (let i = 0; i < count; i++) {
        const { asset } = posters[Math.floor(i * posters.length / count)];
        try {
          const poster = await (await fetch(asset.previewUrl!, { signal })).blob();
          const resize = asset.width > asset.height ? { resizeWidth: 320 } : { resizeHeight: 320 };
          tiles.push(await createImageBitmap(poster, resize));
        } catch { /* A missing poster can still have an intact original. */ }
        signal.throwIfAborted();
      }
    }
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
        video.muted = !beat.originalAudio || options.allowClipAudio === false;
        await loadClip(video, original.url, asset.name, signal);
        await cueClip(video, asset.visual, scene.end - scene.start, beat.trimStartMs, signal);
        signal.throwIfAborted();
        if (!video.muted) {
          gain = context.createGain();
          gain.gain.value = 0.27;
          clipAudio = context.createMediaElementSource(video);
          clipAudio.connect(gain).connect(destination);
        }
        scene.media = video;
      } else {
        const photos: ImageBitmap[] = [];
        releases.set(index, () => {
          for (const bitmap of photos.splice(0)) bitmap.close();
          scene.media = scene.stack = undefined;
        });
        for (const shot of scene.indices) {
          const image = await loadPhoto(shots[shot].asset, scene.indices.length > 1 ? 900 : 1600, signal);
          if (signal.aborted) { image.close(); signal.throwIfAborted(); }
          photos.push(image);
        }
        if (photos.length > 1) scene.stack = photos;
        scene.media = photos[0];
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
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5500000, audioBitsPerSecond: 192000 });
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
    const { width, height } = canvas;
    const draw = (scene: Scene, time: number) => {
      const media = scene.media!;
      ctx.save();
      const elapsed = Math.max(0, time - scene.start);
      if (scene.stack) {
        drawStack(ctx, scene.stack, elapsed / (scene.end - scene.start), elapsed / (grid?.period ?? 0.5));
      } else {
        const mw = media instanceof HTMLVideoElement ? media.videoWidth : media.width;
        const mh = media instanceof HTMLVideoElement ? media.videoHeight : media.height;
        const scale = Math.min(width / mw, height / mh);
        const w = Math.round(mw * scale), h = Math.round(mh * scale);
        if (w < width || h < height) ctx.drawImage(ambience(media), 0, 0, width, height);
        ctx.drawImage(media, Math.floor((width - w) / 2), Math.floor((height - h) / 2), w, h);
      }
      if (intro && time < scene.intro) {
        const p = time / scene.intro;
        intro.draw(ctx, p, tiles, grid ? (time - grid.offset) / grid.period : p * 8);
      } else {
        if (intro) closeIntro();
        if (scene.beat.caption) {
          ctx.fillStyle = 'white';
          ctx.shadowColor = 'rgba(0,0,0,0.94)';
          ctx.shadowBlur = 7;
          ctx.shadowOffsetY = 2;
          ctx.font = 'bold 35px Gaegu';
          ctx.textAlign = 'center';
          ctx.fillText(scene.beat.caption, width / 2, height * 0.86, width * 0.85);
        }
      }
      ctx.restore();
    };
    // Center the handoff on its beat. Capture the old scene once so its
    // decoder can be freed before the next shot starts moving.
    const handoff = (scene: Scene) => scene.start - scene.transition / 2;
    const transition = (index: number, time: number) => {
      const scene = scenes[index];
      const elapsed = time - handoff(scene);
      if (scene.effect === 'cut' || elapsed >= scene.transition) draw(scene, time);
      else transitionFrame(ctx, outgoing, () => draw(scene, time), elapsed / scene.transition, scene.effect, index % 2 ? 1 : -1);
      const fade = Math.min(1.1, total * 0.03, (total - scene.start) * 0.48);
      if (index === scenes.length - 1 && time > total - fade) {
        ctx.save();
        ctx.fillStyle = '#000';
        ctx.globalAlpha = 1 - (total - time) / fade;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    };
    draw(scenes[0], 0);
    let active = -1;
    recorder.start(250);
    const safari = globalThis.navigator?.vendor === 'Apple Computer, Inc.';
    const webkit = safari || 'webkitConvertPointFromNodeToPage' in window ||
      /AppleWebKit/.test(globalThis.navigator?.userAgent ?? '') && !/Chrome|Chromium|Edg\//.test(globalThis.navigator?.userAgent ?? '');
    const visualDelay = recordingDelay(mimeType, context.sampleRate, webkit, safari);
    const audioStart = context.currentTime;
    musicGain.gain.setValueAtTime(0, audioStart);
    const level = options.allowClipAudio === false ? 0.94 : 0.74;
    musicGain.gain.linearRampToValueAtTime(level, audioStart + Math.min(0.02, total * 0.1));
    const fadeOut = total < music.duration - 0.1 ? (grid ? 4 * grid.period : 1.8) : markers ? 0.15 : 0.85;
    musicGain.gain.setValueAtTime(level, audioStart + Math.max(total / 2, total - fadeOut));
    musicGain.gain.linearRampToValueAtTime(0, audioStart + total);
    source.start(audioStart);
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      let lastFrame = -1, lastPercent = 8;
      const tick = () => {
        try {
          signal.throwIfAborted();
          const elapsed = context.currentTime - audioStart;
          // Ease into compensation during the first half-second so the
          // recorder gets motion immediately. Finish the fade on schedule.
          const time = elapsed - visualDelay * Math.min(1, elapsed * 2, Math.max(0, total - elapsed) * 2);
          if (elapsed >= total) { signal.removeEventListener('abort', abort); resolve(); return; }
          // Tie the cadence to the audio clock. A 120 Hz display needs no
          // more canvas work than a 30 Hz one for the same movie.
          const currentFrame = Math.floor(elapsed * FPS);
          if (currentFrame === lastFrame) { frame = requestAnimationFrame(tick); return; }
          lastFrame = currentFrame;
          if (active < 0 || (active + 1 < scenes.length && time >= handoff(scenes[active + 1]))) {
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
    closeIntro();
    releases.forEach(release => release());
    canvas.width = canvas.height = outgoing.width = outgoing.height = 0;
    await context.close();
  }
}
