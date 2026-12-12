import type { LocalAssetManifest, OutputRatio, StoryBeat } from './types';
import { filmTimeline, fitWholeClip } from './film-timeline';
import { cueClip, openAssetMedia } from './media-store';

export type BrowserFilm = { url: string; extension: string; duration: number; blob: Blob };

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
  const context = new AudioContext();
  await context.resume();
  const destination = context.createMediaStreamDestination();
  const canvas = document.createElement('canvas');
  canvas.width = options.ratio === 'portrait' ? 720 : 1280;
  canvas.height = options.ratio === 'portrait' ? 1280 : 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) { await context.close(); throw new Error('The video canvas could not start.'); }
  const stream = canvas.captureStream(30);
  destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
  const videos = new Set<HTMLVideoElement>();
  const bitmaps = new Set<ImageBitmap>();
  const releases = new Map<number, () => void>();
  let source: AudioBufferSourceNode | null = null;
  let recorder: MediaRecorder | null = null;
  let frame = 0;
  const interrupted = () => { if (document.hidden) cancelReason = 'Keep this tab open while your video exports.'; };
  let cancelReason = '';
  let disposed = false;
  document.addEventListener('visibilitychange', interrupted);
  const check = () => {
    if (disposed || options.signal.aborted) throw new DOMException('Export cancelled.', 'AbortError');
    if (cancelReason) throw new Error(cancelReason);
  };
  try {
    check();
    const response = await fetch(options.musicUrl, { signal: options.signal });
    if (!response.ok) throw new Error('Your song could not be opened. Choose it again.');
    const music = await context.decodeAudioData(await response.arrayBuffer());
    check();
    const byId = new Map(options.assets.map(asset => [asset.id, asset]));
    const selected = options.beats;
    if (!selected.length) throw new Error('Add at least one photo or video.');
    const total = Math.min(options.seconds, music.duration, selected.length * 4);
    const tempo = findTempo(music);
    const pulse = tempo ? 60 / tempo : 0;
    const timeline = filmTimeline(selected.length, total, pulse, selected.map(beat => byId.get(beat.assetId)?.kind === 'video'));
    const scenes: { beat: StoryBeat; asset: LocalAssetManifest; media?: CanvasImageSource; start: number; end: number; transition: number }[] = selected.map((beat, index) => {
      const asset = byId.get(beat.assetId);
      if (!asset?.previewUrl && !asset?.mediaKey) throw new Error('Some photos need to be selected again before exporting.');
      return { beat, asset, ...timeline[index] };
    });
    const preparing = new Map<number, Promise<void>>();
    const prepare = (index: number): Promise<void> => {
      if (index >= scenes.length || scenes[index].media) return Promise.resolve();
      if (preparing.has(index)) return preparing.get(index)!;
      const promise = (async () => {
      const { beat, asset } = scenes[index];
      check();
      const original = await openAssetMedia(asset);
      releases.set(index, original.release);
      if (disposed) { original.release(); check(); }
      let media: CanvasImageSource;
      if (asset.kind === 'video') {
        const video = document.createElement('video');
        video.playsInline = true;
        video.preload = 'auto';
        video.loop = true;
        video.src = original.url;
        videos.add(video);
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error(`Cannot open ${asset.name}. Try exporting this clip as MP4 first.`)), 15000);
          video.onloadeddata = () => { clearTimeout(timeout); resolve(); };
          video.onerror = () => { clearTimeout(timeout); reject(new Error(`Cannot open ${asset.name}.`)); };
        });
        check();
        await cueClip(video, asset.visual, scenes[index].end - scenes[index].start, beat.trimStartMs, options.signal);
        check();
        const gain = context.createGain();
        gain.gain.value = beat.originalAudio ? 0.65 : 0;
        context.createMediaElementSource(video).connect(gain).connect(destination);
        media = video;
      } else {
        const imageResponse = await fetch(original.url, { signal: options.signal });
        const imageBlob = await imageResponse.blob();
        try {
          const scale = Math.min(1, 1600 / Math.max(asset.width || 1600, asset.height || 1200));
          const bitmap = await createImageBitmap(imageBlob, { resizeWidth: Math.round((asset.width || 1600) * scale), resizeHeight: Math.round((asset.height || 1200) * scale) });
          if (disposed || options.signal.aborted) { bitmap.close(); check(); }
          bitmaps.add(bitmap);
          media = bitmap;
        } catch { throw new Error(`Cannot decode ${asset.name}. Try a JPEG copy.`); }
      }
      scenes[index].media = media;
      if (asset.kind === 'image') { original.release(); releases.delete(index); }
      })();
      preparing.set(index, promise);
      return promise;
    };
    // Decode only a few frames ahead, keeping large recaps within mobile memory.
    await Promise.all([prepare(0), prepare(1), prepare(2)]);
    options.onProgress(8);
    check();
    await document.fonts.ready;
    source = context.createBufferSource();
    source.buffer = music;
    const musicGain = context.createGain();
    source.connect(musicGain).connect(destination);
    const chunks: Blob[] = [];
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3500000 });
    const finished = new Promise<Blob>((resolve, reject) => {
      recorder!.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder!.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      recorder!.onerror = () => reject(new Error('The browser could not finish this export. Try a shorter recap.'));
    });
    // Keep a handler attached even if a separate render error triggers cleanup.
    void finished.catch(() => undefined);
    const draw = (scene: typeof scenes[number], time: number, alpha = 1) => {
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
      const scale = fit ? Math.min(area.w / mw, area.h / mh) : Math.max(area.w / mw, area.h / mh) * zoom;
      ctx.beginPath(); ctx.rect(area.x, area.y, area.w, area.h); ctx.clip();
      ctx.drawImage(media, area.x - (mw * scale - area.w) * crop.x / 100, area.y - (mh * scale - area.h) * crop.y / 100, mw * scale, mh * scale);
      ctx.restore();
      if (scene.beat.caption) {
        ctx.save(); ctx.globalAlpha = alpha; ctx.fillStyle = '#50392b';
        ctx.font = `${portrait ? 33 : 32}px Gaegu`; ctx.textAlign = 'center';
        ctx.fillText(scene.beat.caption, canvas.width / 2, canvas.height - margin / 2 - 15, canvas.width - margin * 2);
        ctx.restore();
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
      const tick = () => {
        try {
          check();
          const time = context.currentTime - audioStart;
          if (time >= total) { resolve(); return; }
          let index = scenes.findIndex(scene => time < scene.end);
          if (index < 0) index = scenes.length - 1;
          if (active !== index) {
            if (index > active + 1) throw new Error('This browser could not keep up with the export. Try fewer photos or a longer recap.');
            if (!scenes[index].media) throw new Error('A photo took too long to load. Please retry the export.');
            if (active >= 0 && scenes[active].media instanceof HTMLVideoElement) (scenes[active].media as HTMLVideoElement).pause();
            active = index;
            const old = scenes[index - 2];
            if (old?.media instanceof ImageBitmap) { bitmaps.delete(old.media); old.media.close(); old.media = undefined; }
            if (old?.media instanceof HTMLVideoElement) { videos.delete(old.media); old.media.pause(); old.media.removeAttribute('src'); old.media.load(); old.media = undefined; }
            releases.get(index - 2)?.(); releases.delete(index - 2);
            void prepare(index + 2).catch(() => { cancelReason = 'A photo or clip could not be opened. Please retry the export.'; });
            const video = scenes[index].media;
            if (video instanceof HTMLVideoElement) {
              void video.play().catch(() => { cancelReason = 'A clip could not play. Try exporting it as MP4 first.'; });
            }
          }
          const elapsed = time - scenes[index].start;
          const transition = scenes[index].transition;
          if (index > 0 && elapsed < transition) { draw(scenes[index - 1], time); draw(scenes[index], time, elapsed / transition); }
          else draw(scenes[index], time);
          options.onProgress(8 + Math.floor(time / total * 91));
          frame = requestAnimationFrame(tick);
        } catch (error) { reject(error); }
      };
      tick();
    });
    recorder.stop();
    const blob = await finished;
    if (!blob.size) throw new Error('No video was produced. Try again with fewer photos.');
    options.onProgress(100);
    return { url: URL.createObjectURL(blob), extension: mimeType.startsWith('video/mp4') ? 'mp4' : 'webm', duration: total, blob };
  } finally {
    disposed = true;
    cancelAnimationFrame(frame);
    document.removeEventListener('visibilitychange', interrupted);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    try { source?.stop(); } catch { /* Loading can fail before the audio starts. */ }
    videos.forEach(video => { video.pause(); video.removeAttribute('src'); video.load(); });
    stream.getTracks().forEach(track => track.stop());
    bitmaps.forEach(bitmap => bitmap.close());
    releases.forEach(release => release());
    canvas.width = canvas.height = 0;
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
