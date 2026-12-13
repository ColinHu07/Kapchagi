import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { GOOGLE_MEDIA_LIMIT, GOOGLE_MEDIA_SIZE_HEADER, limitMediaStream, readMediaResponse } from '../app/lib/google-media-transfer.ts';
import { saveMedia, savePoster, storedMedia, restoreThumbnails } from '../app/lib/media-store.ts';
import { importJob } from '../app/lib/google-import-store.ts';
import { VISUAL_VERSION, LAYOUT_VERSION } from '../app/lib/visual-model.ts';
import { emptyImportReport } from '../app/lib/import-report.ts';

registerHooks({resolve(specifier,context,next){
  try { return next(specifier,context); } catch(error) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) return next(specifier+'.ts',context);
    throw error;
  }
}});
const { resumeGoogleImport } = await import('../app/lib/google-photos-client.ts');

test('native blob transfer validates reported sizes, empty and interrupted bodies', async () => {
  const response = (body, size) => new Response(body, { headers: { 'content-type':'video/mp4', [GOOGLE_MEDIA_SIZE_HEADER]:String(size) } });
  const exact = await readMediaResponse(response('clip',4));
  assert.equal(await exact.text(), 'clip');
  assert.equal(exact.type, 'video/mp4');
  await assert.rejects(readMediaResponse(response('clip',7)), /Incomplete/);
  await assert.rejects(readMediaResponse(response('',0)), /Incomplete/);
  await assert.rejects(readMediaResponse(new Response('<html>')), /Incomplete/);
  await assert.rejects(readMediaResponse(response('clip',GOOGLE_MEDIA_LIMIT+1)), /64 MB/);
  const failed = new ReadableStream({ start(controller) { controller.error(new Error('lost connection')); } });
  await assert.rejects(readMediaResponse(response(failed,0)), /lost connection/);
});

test('unknown length streams are bounded and failed before any partial media can be saved', async () => {
  let cancelled = false;
  const source = () => new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(3)); },
    cancel() { cancelled = true; }
  });
  await assert.rejects(new Response(limitMediaStream(source(),5)).blob(), /64 MB/);
  assert.equal(cancelled,true);
  const valid = limitMediaStream(new Response('clip').body,4);
  assert.equal(await new Response(valid).text(),'clip');
});

// Only emulate the IDB calls used by the media and resume stores. Track
// transaction and byte ownership without allocating hundreds of full files.
function memoryStore() {
  const entries = new Map(), writes = [], reads = [], opens = [];
  let transactions = 0;
  const keyFor = (name,key) => JSON.stringify([name,key]);
  const db = { open(name) {
    opens.push(name);
    const open = {result:{close(){},transaction() {
      transactions++;
      let pending=0;
      const request = result => {
        pending++;
        const op = {result};
        queueMicrotask(() => { op.onsuccess?.(); if (!--pending) tx.oncomplete?.(); });
        return op;
      };
      const tx = {objectStore() { return {
        put(value,key) { writes.push([key,value]); entries.set(keyFor(name,key),structuredClone(value)); return request(key); },
        get(key) { reads.push(key); return request(entries.get(keyFor(name,key))); },
        delete(key) { entries.delete(keyFor(name,key)); return request(); },
      }; }};
      queueMicrotask(()=>{ if (!pending) tx.oncomplete?.(); });
      return tx;
    }}};
    queueMicrotask(()=>open.onsuccess?.());
    return open;
  }};
  return {db, reads, writes, opens, transactions:()=>transactions, legacy:(key,value)=>entries.set(keyFor('kapchagi-media-v1',key),value)};
}

test('new and old posters, repeat Google imports and compact resume checkpoints', async t => {
  const old = globalThis.indexedDB, {db, reads, writes, opens, transactions, legacy} = memoryStore();
  globalThis.indexedDB = db;
  t.after(()=>{ if (old) globalThis.indexedDB = old; else delete globalThis.indexedDB; });
  const movie = new Blob(['clip'],{type:'video/mp4'}), still = new Blob(['photo'],{type:'image/jpeg'});
  const thumbnail = new Blob(['poster'],{type:'image/jpeg'});
  await saveMedia('v', movie, still);
  const beforeUpdate = writes.length;
  await savePoster('v',thumbnail);
  assert.equal(writes.length - beforeUpdate,1);
  assert.deepEqual(writes.at(-1)[0], ['poster','v']);
  const saved = await storedMedia('v');
  assert.equal(await saved.blob.text(),'clip');
  assert.equal(await saved.thumbnail.text(),'poster');
  legacy('old',{blob:movie,thumbnail:still});
  const urls = [];
  const remember = url => { urls.push(url); return url; };
  t.after(()=>urls.forEach(url=>URL.revokeObjectURL(url)));
  const mixed = await restoreThumbnails([{mediaKey:'old'},{mediaKey:'v'},{mediaKey:'missing'}],remember);
  assert.deepEqual(mixed.map(asset=>asset.previewIsImage),[true,true,false]);
  assert.equal(await (await fetch(mixed[0].previewUrl)).text(),'photo');
  assert.equal(await (await fetch(mixed[1].previewUrl)).text(),'poster');

  const items = [], previous = [];
  for (let i=0; i<642; i++) {
    const type = i%3 ? 'PHOTO':'VIDEO', name='media-'+i, id=String(i), key='google-'+id;
    const captureTime = new Date(Date.UTC(2026,i%12,10)).toISOString();
    const blob = type==='PHOTO'?still:movie;
    items.push({id,name,type,captureTime,width:1280,height:720,contentUrl:'/private/ticket/'+i});
    previous.push({id:key,mediaKey:key,name,captureTime,width:1280,height:720,size:blob.size,source:'google-photos',
      kind:type==='PHOTO'?'image':'video',mimeType:blob.type,durationMs:type==='PHOTO'?0:18000,manual:true,excluded:true,
      visual:{version:VISUAL_VERSION,layoutVersion:LAYOUT_VERSION,frameFraction:0.5,eligible:true,reason:'moment'}});
    await saveMedia(key,blob,thumbnail);
  }
  previous[1].size++;
  previous[2].visual.provisional = true;
  previous[4].visual.version = 'stale';
  previous[5].visual.reason = 'unavailable';
  const start = transactions(), startReads = reads.length;
  const restored = await restoreThumbnails(previous,remember);
  assert.equal(restored.length,642);
  assert.equal(transactions()-start,Math.ceil(642/24));
  assert.ok(reads.slice(startReads).every(key=>Array.isArray(key)));
  const report = emptyImportReport('google-photos');
  report.selected = 663; report.skipped.screenshot = 21;
  const expiresAt = new Date(Date.now()+60000).toISOString();
  await importJob('write',{sessionId:'repeat',expiresAt,items,completed:[],report});
  assert.deepEqual((await importJob('read')).items,[]);
  const network = [];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    network.push(url);
    if (options.method === 'DELETE') return new Response('');
    if (url.endsWith('/media')) return Response.json({items,selected:663,skippedReasons:report.skipped,nextPageToken:''});
    throw new Error('Cached originals should not need downloads');
  });
  const loaded = [];
  let flushes = 0;
  const result = await resumeGoogleImport({previous,remember,signal:new AbortController().signal,progress(){},
    async onImport(asset, _, flush) { if (asset) loaded.push(asset); if (flush) flushes++; }});
  assert.equal(result.selected,663);
  assert.equal(result.imported,642);
  assert.equal(result.skipped.screenshot,21);
  assert.equal(result.failed.length,0);
  assert.ok(loaded.every(item=>!item.manual&&!item.excluded));
  assert.equal(loaded.filter(item=>item.visual).length,638);
  assert.equal(loaded.filter(item=>item.kind==='video' && item.durationMs===18000).length,214);
  assert.equal(network.length,2,'Only refresh selection metadata and close the session');
  assert.equal(opens.filter(name=>name==='kapchagi-media-v1').length,1);
  assert.ok(flushes<=29);
  assert.ok(writes.filter(([key])=>key==='current').every(([,job])=>!job.items.length));
});

test('content route rejects oversized or invalid clips before transfer and supports still fallback', async t => {
  const { randomSecret, seal } = await import('../app/lib/google-photos-core.ts');
  const key = randomSecret(), urls = [];
  let upstream;
  // Isolate the route from Workers-only authentication and network bindings.
  // Tickets still pass through the actual media-ticket verifier.
  globalThis.mockGoogle = {
    configuration:()=>({key}),
    requireUser:()=>'test-user',
    ownedSession:async()=>({connection_version:'test'}),
    googleFetch:async (_, url)=>{ urls.push(url); return upstream; },
    failure:error=>new Response(error.message,{status:error.status ?? 500}),
  };
  const hook = registerHooks({resolve(specifier, context, next){
    if (specifier === '../../_lib/google-photos') {
      return {shortCircuit:true,url:'data:text/javascript,export const {configuration,requireUser,ownedSession,googleFetch,failure}=globalThis.mockGoogle;'};
    }
    return next(specifier,context);
  }});
  t.after(()=>{ hook.deregister(); delete globalThis.mockGoogle; });
  const { GET } = await import('../app/api/google-photos/content/route.ts');
  const ticket = await seal({sessionId:'test-session',kind:'VIDEO',url:'https://test.googleusercontent.com/video'},key,'test-user','media',60);
  const route = (body, type, size, extra='')=>{
    const headers=new Headers({'content-type':type});
    if(size) headers.set('content-length',String(size));
    upstream=new Response(body,{headers});
    return GET(new Request('https://kapchagi.test/api/google-photos/content?ticket='+ticket+extra));
  };
  const small = await route('clip','video/mp4',4);
  assert.equal(small.headers.get(GOOGLE_MEDIA_SIZE_HEADER),'4');
  assert.equal(await (await readMediaResponse(small)).text(),'clip');
  assert.equal((await route('clip','video/mp4',GOOGLE_MEDIA_LIMIT+1)).status,413);
  assert.equal((await route('html','text/html',4)).status,502);
  assert.equal((await route('still','image/jpeg',5)).status,502);
  const fallback = await route('still','image/jpeg',undefined,'&fallback=1');
  assert.equal(await (await readMediaResponse(fallback)).text(),'still');
  assert.ok(urls[0].endsWith('=dv'));
  assert.ok(urls.at(-1).endsWith('=w1280-h1280-no'));
});
