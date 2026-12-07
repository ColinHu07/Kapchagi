import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { analyzePcm, makeDefaultMusic, timeScenes } from '../music.mjs';
import { classifyPhoto, recapAssets, importAsset, renderScrapbook, probe, run } from '../engine.mjs';
import { aiSelections, validateCallback, consumeResponse } from '../auth.mjs';

test('musical cuts give photos breathing room and stay inside short video bounds', () => {
  const assets = [{ id: 'a', kind: 'image' }, { id: 'b', kind: 'video', duration: 1.7 }, { id: 'c', kind: 'image' }];
  const scenes = timeScenes(assets.map(a => ({ assetId: a.id, caption: 'hello', trimStart: 0 })), assets, { bpm: 80, offset: 0, confidence: 1, duration: 120 }, 30);
  assert.equal(scenes.length, 3);
  assert.ok(scenes[0].duration >= 3 && scenes[0].duration <= 8);
  assert.ok(scenes[1].duration <= 1.7);
  assert.ok(Math.abs(scenes[0].duration / .75 - Math.round(scenes[0].duration / .75)) < .05);
  assert.equal(scenes[2].start, scenes[0].duration + scenes[1].duration);
  assert.ok(scenes.reduce((sum, scene) => sum + scene.duration, 0) <= 30);
});

test('beat analysis finds the pulse in a known rhythmic audio signal', () => {
  const rate = 22050, pcm = new Float32Array(rate * 20);
  for (let beat = 0; beat < 40; beat++) for (let i = 0; i < rate * .06; i++) pcm[Math.floor(beat * .5 * rate) + i] = Math.sin(i * .15) * Math.exp(-i / 300);
  const rhythm = analyzePcm(pcm, rate);
  assert.ok(Math.abs(rhythm.bpm - 120) < 4, `Expected 120 BPM, got ${rhythm.bpm}`);
  assert.ok(rhythm.confidence > .5);
});

test('OAuth rejects state mismatch, missing registration and a swapped returning client', () => {
  assert.throws(() => validateCallback(new URLSearchParams({ state: 'wrong', code: 'code' }), { state: 'right', clientId: 'saved' }), /state/);
  assert.throws(() => validateCallback(new URLSearchParams({ state: 'right', code: 'code' }), { state: 'right', clientId: 'dynamic_agent_client' }), /incomplete/);
  assert.throws(() => validateCallback(new URLSearchParams({ state: 'right', code: 'code', client_id: 'other' }), { state: 'right', clientId: 'saved' }), /registration/);
  assert.deepEqual(validateCallback(new URLSearchParams({ state: 'right', code: 'code', client_id: 'issued' }), { state: 'right', clientId: 'dynamic_agent_client' }), { code: 'code', clientId: 'issued' });
});

const eventStream = events => new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')).body;
test('AI output is accepted only after a successful terminal stream event', async () => {
  const text = { type: 'response.output_text.delta', delta: '{"title":"hello"}' };
  await assert.rejects(consumeResponse(eventStream([text])), /disconnected/);
  await assert.rejects(consumeResponse(eventStream([text, { type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } }])), /usage_limit/);
  assert.equal(await consumeResponse(eventStream([text, { type: 'response.completed' }])), text.delta);
});

test('renders a real scrapbook MP4 with an image, short video, original sound and soundtrack', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'yearloom-render-'));
  try {
    const photo = path.join(dir, 'memory.jpg'), video = path.join(dir, 'moment.mp4');
    await sharp({ create: { width: 900, height: 700, channels: 3, background: '#c7a86b' } }).jpeg().toFile(photo);
    await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '1.7', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', video]);
    const assets = [await importAsset(photo, path.join(dir, 'cache')), await importAsset(video, path.join(dir, 'cache'))];
    assert.equal(assets[1].hasAudio, true);
    const duplicate = await importAsset(photo, path.join(dir, 'cache'));
    assert.equal(duplicate.id, assets[0].id);
    const music = await makeDefaultMusic(path.join(dir, 'music.wav'));
    const updates = [];
    const result = await renderScrapbook({ assets, selections: assets.map(a => ({ assetId: a.id, caption: 'A day <we> kept & loved', originalAudio: a.kind === 'video' })), music, title: 'A little test', seconds: 8, workDir: dir, progress: p => updates.push(p) });
    const info = await probe(result.path);
    assert.equal(info.streams.find(s => s.codec_type === 'video').width, 1280);
    assert.equal(info.streams.find(s => s.codec_type === 'video').height, 720);
    assert.equal(info.streams.find(s => s.codec_type === 'audio').codec_name, 'aac');
    const expected = result.scenes.reduce((sum, scene) => sum + scene.duration, 0);
    assert.ok(Math.abs(Number(info.format.duration) - expected) < .15);
    assert.ok((await readFile(result.path)).length > 20000);
    assert.equal(updates.at(-1), 100);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('cancelling rendering never creates a completed movie', { timeout: 30000 }, async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue', '-t', '10', '-f', 'null', '-'], { signal: controller.signal }));
});

 test('recap defaults to January 1 2026 through latest imported capture date', () => {
  const assets = [
    {id:'old', captureTime: new Date(2025,11,31,23,59).toISOString()},
    {id:'start', captureTime: new Date(2026,0,1).toISOString()},
    {id:'latest', captureTime: new Date(2026,10,20).toISOString()},
    {id:'invalid', captureTime:'not a date'},
  ];
  assert.deepEqual(recapAssets(assets.map(a => ({...a, kind: 'image', photoOrigin: 'camera'}))).map(a => a.id), ['start','latest']);
  assert.equal(recapAssets([assets[0]]).length, 0);
});

test('AI highlight selection reviews every eligible image across batches', async () => {
  const originalFetch = globalThis.fetch;
  const reviewed = new Set();
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith('/models')) return Response.json({models:[{visibility:'list',slug:'test-model'}]});
    const request = JSON.parse(options.body);
    const items = request.input[0].content.filter(item => item.type === 'input_text' && item.text.startsWith('{')).map(item => JSON.parse(item.text));
    items.forEach(item => reviewed.add(item.id));
    const result = { title:'Highlights', selections:items.slice(0,8).map(item => ({assetId:item.id,caption:'A memory'})) };
    return new Response(eventStream([{type:'response.output_text.delta',delta:JSON.stringify(result)},{type:'response.completed'}]));
  };
  try {
    const assets = Array.from({length:100}, (_,i) => ({id:String(i),captureTime:new Date(2026,0,i+1).toISOString(),kind:'image'}));
    const result = await aiSelections({account:{access_token:'test',scopes:['chatgpt.tokens.use.direct']},assets,seconds:60,brief:'Yearly recap',readThumbnail:async () => ''});
    assert.equal(reviewed.size,100);
    assert.ok(result.selections.length > 0);
  } finally { globalThis.fetch = originalFetch; }
});

 test('strict camera filter excludes screenshots and unknown images', () => {
  assert.equal(classifyPhoto('IMG_1.jpg', {cameraModel:'iPhone'}), 'camera');
  assert.equal(classifyPhoto('Screenshot_2026.png', {cameraModel:'iPhone'}), 'screenshot');
  assert.equal(classifyPhoto('IMG_2.png', {Software:'Screen capture'}), 'screenshot');
  assert.equal(classifyPhoto('image.jpg', {DateTimeOriginal:'2026-03-01'}), 'unknown');
  assert.equal(classifyPhoto('photo.jpg', {photoMetadata:{isoEquivalent:100}}), 'camera');
  const assets = ['camera', 'screenshot', 'unknown'].map(photoOrigin => ({id:photoOrigin, kind:'image', photoOrigin, captureTime:'2026-03-01T12:00:00Z'}));
  assert.deepEqual(recapAssets(assets).map(a => a.id), ['camera']);
});
