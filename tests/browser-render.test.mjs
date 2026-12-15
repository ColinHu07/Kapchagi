import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) {
  if (specifier === './media-store') return next('./media-store.ts', context);
  if (/^\.\/(film-timeline|beat-grid|recap-.+)$/.test(specifier)) return next(specifier + '.ts', context);
  return next(specifier, context);
} });
const { renderBrowserFilm } = await import('../app/lib/browser-render.ts');
const { filmTimeline } = await import('../app/lib/film-timeline.ts');

test('the year reveal keeps the runtime, with occasional native-style transitions and room to see each shot', () => {
  const scenes = filmTimeline(88, 60, 0.5);
  assert.equal(scenes[0].end, 3);
  assert.equal(scenes.at(-1).end, 60);
  assert.deepEqual(scenes.filter(s => s.reveal), [scenes[0]]);
  assert.deepEqual(new Set(scenes.map(s => s.effect)), new Set(['cut', 'whip', 'split', 'zoom']));
  assert.ok(scenes.filter(s => !s.transition).length > scenes.length / 2);
  assert.ok(scenes.every(s => s.transition <= (s.end - s.start) * 0.42));
  assert.ok(filmTimeline(180, 30).every(s => s.effect === 'cut'));
  assert.equal(filmTimeline(1, 4)[0].reveal, false);
});

// Simulate the browser's clock, media lifetimes and drawing commands. No
// large files, actual codec work, or wall-clock delays occur in these tests.
function simulation(t, { hidden = false, portrait = false, seconds = 60, count = 88, musicGrid } = {}) {
  const stats = { current: 0, peak: 0, closed: 0, frames: 0, clips: 0, music: 0, audioNodes: 0,
    disconnected: 0, progress: [], captions: new Set(), masks: 0, posters: 0, canvases: [], tracksStopped: 0 };
  const acquire = () => { stats.peak = Math.max(stats.peak, ++stats.current); };
  const release = () => { stats.current--; };
  let tick = 0;
  const tracks = [{ stop() { stats.tracksStopped++; } }];
  const stream = { addTrack(track) { tracks.push(track); }, getTracks: () => tracks };
  class Canvas {
    constructor() { stats.canvases.push(this); }
    captureStream(fps) { assert.equal(fps, undefined, 'apply a single frame limiter at paint time'); return stream; }
    getContext() {
      const stack = [];
      return {
        canvas: this, globalAlpha: 1, moveTo() {}, lineTo() {}, closePath() {},
        fill(rule) { assert.equal(rule, 'evenodd'); stats.masks++; },
        save() { stack.push(this.globalAlpha); }, restore() { this.globalAlpha = stack.pop(); },
        beginPath() {}, clip() {}, rect() {}, fillRect() {}, translate() {}, scale() {},
        fillText(text) {
          if (this.globalAlpha === 1) stats.captions.add(text);
        },
        measureText: text => ({ width: text.length * 96 }),
        drawImage(media, ...args) {
          assert.ok(args.every(Number.isFinite));
          if (media instanceof Canvas) return;
          assert.equal(media.released, false);
          if (this.canvas.width <= 8) return;
          if (media.width === 320) { stats.posters++; return; }
          if (media instanceof Video) assert.equal(media.playing || tick === 0, true);
          const [, , w, h] = args;
          const ratio = media instanceof Video ? 1080/1920 : 4/3;
          assert.ok(Math.abs(w/h - ratio) < 0.003);
          assert.ok(w <= this.canvas.width && h <= this.canvas.height);
          stats.frames++;
        }
      };
    }
  }
  class Video {
    videoWidth = 1080; videoHeight = 1920; duration = 12; position = 0; released = false;
    set src(url) { acquire(); queueMicrotask(() => this.onloadeddata?.()); }
    set currentTime(time) { this.position = time; queueMicrotask(() => this.onseeked?.()); }
    get currentTime() { return this.position; }
    async play() { this.playing = true; stats.clips++; }
    pause() { this.playing = false; }
    removeAttribute() {}
    load() { this.released = true; release(); }
  }
  class Recorder {
    static isTypeSupported() { return true; }
    state = 'inactive';
    start() { assert.equal(tracks.length, 2); this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable({ data: new Blob(['mock']) }); this.onstop(); }
  }
  const document = Object.assign(new EventTarget(), {
    fonts: { ready: Promise.resolve() }, hidden: false,
    createElement: tag => tag === 'video' ? new Video() : new Canvas()
  });
  const node = () => ({ connect(target) { return target; }, disconnect() {} });
  class Audio {
    get currentTime() { return tick / 120; }
    async resume() {}
    async close() { stats.closed++; }
    createMediaStreamDestination() { return { stream: { getAudioTracks: () => [{ stop() { stats.tracksStopped++; } }] } }; }
    async decodeAudioData() { return { sampleRate: 8000, duration: Math.max(95, seconds), getChannelData: () => new Float32Array() }; }
    createGain() { return { ...node(), gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }; }
    createBufferSource() { return { ...node(), start() { stats.music++; }, stop() {} }; }
    createMediaElementSource(video) {
      assert.equal(video.muted, false); stats.audioNodes++;
      return { ...node(), disconnect() { stats.disconnected++; } };
    }
  }
  const globals = { window: { MediaRecorder: Recorder }, document, HTMLVideoElement: Video, HTMLCanvasElement: Canvas,
    MediaRecorder: Recorder, AudioContext: Audio, fetch: async () => ({ ok: true, arrayBuffer() {}, blob() { return new Blob(); } }),
    createImageBitmap: async (_, resize) => {
      if (resize.resizeWidth === 320) return { width: 320, height: 240, released: false, close() { this.released = true; } };
      acquire();
      assert.equal(resize.resizeWidth, 1600);
      return { width: 1600, height: 1200, released: false, close() { this.released = true; release(); } };
    },
    requestAnimationFrame(callback) {
      return setImmediate(() => {
        if (hidden && tick >= 5) {
          document.hidden = true;
          document.dispatchEvent(new Event('visibilitychange'));
          return; // No further animation callbacks when minimized.
        }
        callback(++tick);
      });
    },
    cancelAnimationFrame: clearImmediate
  };
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  const assets = Array.from({ length: 663 }, (_, id) => ({
    id, kind: id % 3 === 1 ? 'video' : 'image', previewUrl: 'blob:' + id, previewIsImage: true, width: 4000, height: 3000,
  }));
  const crop = { x: 50, y: 50 };
  const beats = assets.slice(0, count).map(({ id }) => ({
    assetId: id, originalAudio: id % 2 === 1, caption: 'scene ' + id, cropLandscape: crop, cropPortrait: crop
  }));
  const run = () => renderBrowserFilm({
    beats, assets, seconds, musicGrid, ratio: portrait ? 'portrait' : 'landscape',
    musicUrl: 'song', signal: new AbortController().signal, onProgress: p => stats.progress.push(p)
  });
  return { run, stats };
}

for (const portrait of [false, true]) {
  test('one minute at 120 Hz draws at most 30 fps and holds three scenes (' + (portrait ? 'portrait' : 'landscape') + ')', async t => {
    const { run, stats } = simulation(t, { portrait });
    const film = await run();
    URL.revokeObjectURL(film.url);
    assert.equal(film.duration, 60);
    assert.equal(stats.captions.size, 88);
    assert.ok(stats.masks > 60 && stats.masks <= 91);
    assert.ok(stats.posters > 800);
    assert.equal(stats.clips, 29);
    assert.equal(stats.music, 1);
    assert.equal(stats.audioNodes, 15);
    assert.equal(stats.disconnected, stats.audioNodes);
    assert.equal(stats.frames, 60 * 30 + 1); // plus the pre-recording first paint
    assert.deepEqual(stats.progress, [...new Set(stats.progress)]);
    assert.equal(stats.progress.at(-1), 100);
    assert.equal(stats.peak, 3);
    assert.equal(stats.current, 0);
    assert.equal(stats.closed, 1);
    assert.equal(stats.tracksStopped, 2);
    assert.ok(stats.canvases.every(canvas => (!canvas.width && !canvas.height) || (canvas.width <= 8 && canvas.height <= 8)));
  });
}

test('hiding a recording tab releases tracks, scenes and audio without waiting for animation', async t => {
  const { run, stats } = simulation(t, { hidden: true });
  await assert.rejects(run(), /Keep this tab open/);
  assert.equal(stats.current, 0);
  assert.equal(stats.closed, 1);
  assert.equal(stats.tracksStopped, 2);
});

test('full song export holds at most three scenes and releases all 107 shots', async t => {
  const musicGrid = {period:60/128,offset:0.091,lift:151,accents:[8,81,145,151,215,279,327,369,401,429,433,438]};
  const { run, stats } = simulation(t, { portrait:true, seconds:209, count:107, musicGrid });
  const film = await run();
  URL.revokeObjectURL(film.url);
  assert.equal(film.duration,209);
  assert.equal(stats.captions.size,107);
  assert.equal(stats.clips,36);
  assert.equal(stats.peak,3);
  assert.equal(stats.current,0);
  assert.equal(stats.tracksStopped,2);
  assert.equal(stats.closed,1);
});

for (const [seconds,count,clips] of [[134,110,37],[209,171,57]]) {
  test('dense export releases all media at '+seconds+' seconds',async t=>{
    const musicGrid={period:60/128,offset:0.091,lift:151,accents:seconds===134
      ? [8,81,145,151,217,249,277,281] : [8,81,145,151,215,279,327,369,401,429,433,438]};
    const {run,stats}=simulation(t,{portrait:true,seconds,count,musicGrid});
    const film=await run();
    URL.revokeObjectURL(film.url);
    assert.equal(film.duration,seconds);
    assert.equal(stats.captions.size,count);
    assert.equal(stats.clips,clips);
    assert.equal(stats.peak,3);
    assert.equal(stats.current,0);
    assert.equal(stats.tracksStopped,2);
    assert.equal(stats.closed,1);
  });
}

test('44.1 kHz MP4 compensates for AAC priming even with an embedded browser agent',async()=>{
  const {recordingDelay}=await import('../app/lib/browser-render.ts');
  assert.equal(recordingDelay('video/mp4;codecs=avc1.42001E,mp4a.40.2',44100,false,false),2112/44100);
  assert.equal(recordingDelay('video/webm',44100,true,true),0);
  assert.equal(recordingDelay('video/mp4',48000,false,false),0);
  assert.ok(recordingDelay('video/mp4',48000,true,true)>2112/48000);
});
