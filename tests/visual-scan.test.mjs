import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('.worker?worker')) {
      return { url: 'data:text/javascript,export default class Worker { constructor() { return globalThis.makeWorker() } }', shortCircuit: true };
    }
    try { return next(specifier, context); } catch (error) {
      if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) return next(specifier + '.ts', context);
      throw error;
    }
  },
});
const { analyzeVisuals, refreshSavedVisuals, inferenceRestMs } = await import('../app/lib/visual-analysis.ts');
const { VISUAL_VERSION, LAYOUT_VERSION, classifyImage, similarImages } = await import('../app/lib/visual-model.ts');

function asset(id, month = 1, second = 0) {
  return {
    id, name: id + '.jpeg', kind: 'image', width: 1200, height: 900,
    captureTime: new Date(Date.UTC(2026, month - 1, 1, 0, 0, second)).toISOString(),
    previewIsImage: true, previewUrl: id,
  };
}

function harness(t) {
  const stats = { decoded: 0, closed: 0, runs: 0, terminated: 0, videos: 0, released: 0, opens: 0, closes: 0 };
  const keys = ['makeWorker', 'indexedDB', 'document', 'fetch', 'createImageBitmap'];
  const old = keys.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  t.after(() => keys.forEach((key, i) => old[i] ? Object.defineProperty(globalThis, key, old[i]) : delete globalThis[key]));
  globalThis.makeWorker = () => ({
    postMessage(message) {
      const { type, fingerprint, perceptualHash } = message;
      if (type === 'image') stats.runs++;
      const assessment = {
        version: VISUAL_VERSION, eligible: true, label: 'Test moment', score: 70, reason: 'moment',
        fingerprint, perceptualHash, embedding: new Int8Array(512),
      };
      queueMicrotask(() => this.onmessage?.({ data: { type: type === 'init' ? 'ready' : 'result', assessment } }));
    },
    terminate() { stats.terminated++; },
  });
  const db = new Map();
  globalThis.indexedDB = {
    open() {
      stats.opens++;
      const request = { result: {
        transaction() {
          const tx = { objectStore: () => ({
            get(key) { return { result: structuredClone(db.get(key)) }; },
            put(value, key) { db.set(key, structuredClone(value)); return { result: key }; },
          }) };
          queueMicrotask(() => tx.oncomplete());
          return tx;
        },
        close() { stats.closes++; },
      } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  function frame(id) {
    const data = new Uint8ClampedArray(8 * 8 * 4);
    for (let i = 0; i < data.length; i += 4) {
      const v = id === 'dark' ? 0 : 50 + (i * 7 % 120) + (id === 'near' ? 1 : 0);
      data.set([v, v, v, 255], i);
    }
    return { width: 8, height: 8, data };
  }
  globalThis.fetch = async id => ({ blob: async () => ({id}) });
  globalThis.createImageBitmap = async blob => {
    stats.decoded++;
    return { ...frame(blob.id), close() { stats.closed++; } };
  };
  globalThis.document = {
    createElement(tag) {
      if (tag === 'video') {
        stats.videos++;
        return new class extends EventTarget {
          duration = 5; time = 0; videoWidth = 8; videoHeight = 8;
          set src(value) { queueMicrotask(() => this.dispatchEvent(new Event('loadeddata'))); }
          set currentTime(value) { this.time = value; queueMicrotask(() => this.dispatchEvent(new Event('seeked'))); }
          get currentTime() { return this.time; }
          pause() {} removeAttribute() {} load() { stats.released++; }
        }();
      }
      assert.equal(tag, 'canvas');
      const canvas = { getContext: () => ({
        drawImage(image) { canvas.data = image.data ?? frame().data; },
        putImageData(image) { canvas.data = image.data; },
        getImageData() { return { data: canvas.data, width: canvas.width, height: canvas.height }; },
      }) };
      return canvas;
    },
  };
  return stats;
}

async function scan(assets) {
  const results = [];
  await analyzeVisuals(assets, new AbortController().signal, () => {}, item => results.push(item));
  return results;
}

test('663 usable posters need no original movie decodes, one cache connection, and no repeat work on restore', async t => {
  const stats = harness(t);
  // Re-use the same test pixels to exercise 662 cache hits with one stub inference.
  const assets = Array.from({length: 663}, (_, i) => ({
    ...asset('photo' + i, i % 12 + 1, i * 60), kind: i % 3 === 0 ? 'video' : 'image',
  }));
  const results = await scan(assets);
  assert.equal(results.length, 663);
  assert.equal(new Set(results.slice(0, 12).map(item => item.captureTime.slice(0, 7))).size, 12);
  assert.ok(results.filter(item => item.kind === 'video').every(item => item.visual.frameFraction === 0.5));
  assert.deepEqual(await scan(results), []);
  assert.deepEqual(stats, { decoded: 663, closed: 663, runs: 1, terminated: 1, videos: 0, released: 0, opens: 1, closes: 1 });
});

test('screen captures, video stills and unusable photos skip inference, burst suppression requires a surviving neighbor', async t => {
  const stats = harness(t);
  const assets = [asset('Screenshot'), {...asset('fallback'), videoStill: true}, asset('dark'), asset('good'), asset('near', 1, 2)];
  const results = await scan(assets);
  assert.equal(stats.decoded, 3);
  assert.equal(stats.runs, 1);
  const neighbor = results.find(item => item.id === 'near');
  assert.equal(neighbor.visual.duplicateOf, 'good');
  assert.equal(neighbor.visual.eligible, false);
  assert.ok((await scan([neighbor]))[0].visual.eligible);
  assert.equal(stats.runs, 2);
});

test('a blank video poster triggers one original decode and one inference at an alternate timestamp', async t => {
  const stats = harness(t);
  const [video] = await scan([{ ...asset('dark'), kind: 'video' }]);
  assert.equal(video.visual.frameFraction, 0.2);
  assert.equal(video.visual.eligible, true);
  assert.equal(stats.videos, 1);
  assert.equal(stats.released, 1);
  assert.equal(stats.runs, 1);
});

test('adaptive rest scales with a large scan’s measured work and stays bounded', () => {
  assert.equal(inferenceRestMs(400, 663), 300);
  assert.equal(inferenceRestMs(20, 663), 75);
  assert.equal(inferenceRestMs(4000, 1877), 600);
  assert.equal(inferenceRestMs(400, 12), 75);
});

test('pausing during a scan releases its worker and cache without starting the next decode', async t => {
  const stats = harness(t);
  const controller = new AbortController();
  const make = globalThis.makeWorker;
  globalThis.makeWorker = () => {
    const worker = make();
    const send = worker.postMessage.bind(worker);
    worker.postMessage = message => {
      send(message);
      if (message.type === 'image') setTimeout(() => controller.abort(), 0);
    };
    return worker;
  };
  await assert.rejects(analyzeVisuals([asset('one'), asset('two')], controller.signal, () => {}, () => {}), {name: 'AbortError'});
  assert.equal(stats.terminated, 1);
  assert.equal(stats.closes, 1);
  assert.equal(stats.decoded, 1);
});

test('old numeric draft features pack without loss and survive a structured clone', async () => {
  const values = Array.from({length: 512}, (_, i) => i % 255 - 127);
  const visual = { version: VISUAL_VERSION, layoutVersion: LAYOUT_VERSION, eligible: true, embedding: values, perceptualHash: '0000000000000000' };
  const [result] = structuredClone(await refreshSavedVisuals([{ ...asset('old'), visual }]));
  assert.equal(result.visual.embedding.byteLength, 512);
  assert.deepEqual([...result.visual.embedding], values);
  assert.equal(similarImages(visual, result.visual, 100), true);
  const bank = {labels: [
    {id: 'people', kind: 'positive', label: 'People', vectors: [[1, 0]]},
    {id: 'document', kind: 'negative', label: 'Document', vectors: [[0, 1]]},
  ]};
  const fresh = classifyImage([3, -4], bank, '', '');
  assert.deepEqual(structuredClone(fresh).embedding, new Int8Array([76, -102]));
});

test('an optional deeper pass only opens skipped movies and saves a qualifying new timestamp once',async t=>{
  const stats=harness(t);
  const clip={...asset('clip'),kind:'video',durationMs:5000,previewIsImage:false,
    visual:{version:VISUAL_VERSION,eligible:false,reason:'object',frameFraction:0.5}};
  const assets=[clip,{...clip,manual:true},{...clip,excluded:true},{...clip,videoStill:true},
    {...clip,visual:{...clip.visual,reason:'document'}},{...clip,visual:{...clip.visual,eligible:true}}];
  const found=[];
  const check=items=>analyzeVisuals(items,new AbortController().signal,()=>{},a=>found.push(a),true);
  await check(assets);
  assert.equal(found.length,1);
  assert.equal(found[0].visual.frameFraction,0.2);
  assert.equal(found[0].visual.checkedAlternates,true);
  assert.equal(found[0].visual.eligible,true);
  await check(found);
  assert.equal(stats.videos,1);
  assert.equal(stats.released,1);
  assert.equal(stats.runs,1);
});
