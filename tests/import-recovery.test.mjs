import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({resolve(specifier,context,next){try{return next(specifier,context);}catch(error){if(specifier.startsWith('.')&&!/\.[a-z]+$/i.test(specifier))return next(specifier+'.ts',context);throw error;}}});
const { runImportQueue } = await import('../app/lib/google-import-queue.ts');
const { emptyImportReport, newestCapture, importCountText } = await import('../app/lib/import-report.ts');
const { googleItemSkipReason, googleItemEligible } = await import('../app/lib/google-photos-core.ts');
const item = { id:'photo',type:'PHOTO',createTime:'2026-12-08T12:00:00Z',mediaFile:{filename:'IMG_1234.jpg',mediaFileMetadata:{cameraMake:'Apple'}} };
test('all 2026 dates are eligible independent of server clock; skip reasons are distinct',()=>{
 const oldNow=Date.now;Date.now=()=>Date.parse('2026-06-08T12:00:00Z');
 try{assert.equal(googleItemEligible(item),true);}finally{Date.now=oldNow;}
 assert.equal(googleItemSkipReason({...item,createTime:'2025-12-31T23:59:59Z'}),'date');
 assert.equal(googleItemSkipReason({...item,createTime:'2027-01-01T00:00:00Z'}),'date');
 assert.equal(googleItemSkipReason({...item,mediaFile:{...item.mediaFile,filename:'Screenshot.png'}}),'screenshot');
 assert.equal(googleItemSkipReason({...item,mediaFile:{...item.mediaFile,mediaFileMetadata:{}}}),undefined);
});
test('capture coverage compares timestamps, including offsets, rather than sorting strings',()=>{
 assert.equal(newestCapture(['2026-06-08T12:00:00Z','bad','2026-12-08T23:00:00-05:00','2026-12-09T02:00:00Z']),'2026-12-08T23:00:00-05:00');
});
function job(){return {sessionId:'test',expiresAt:'2026-12-10T12:00:00Z',items:Array.from({length:341},(_,i)=>({id:String(i),name:`photo-${i}.jpg`})),completed:[],report:{...emptyImportReport('google-photos'),selected:662,eligible:341,skipped:{screenshot:200,camera:100,date:20,unsupported:1},latestSelected:'2026-12-08T12:00:00Z'}};}
test('662 selected, 341 eligible, 98 failed produces 243 imported; retries do not double counts',async()=>{
 const current=job();let inflight=0,maximum=0,checkpoint;
 await runImportQueue(current,{signal:new AbortController().signal,progress(){},load:async item=>{inflight++;maximum=Math.max(maximum,inflight);await Promise.resolve();inflight--;if(+item.id>=243)throw new Error('Temporary download failure');return {id:item.id};},checkpoint:async value=>{checkpoint=structuredClone(value);}});
 assert.equal(maximum,1);assert.equal(current.report.imported,243);assert.equal(current.report.failed.length,98);assert.equal(current.report.pending,0);assert.equal(checkpoint.completed.length,243);
 assert.equal(importCountText(current.report),'662 selected · 243 imported · 321 filtered · 98 failed');
 assert.equal(current.report.latestSelected,'2026-12-08T12:00:00Z');
 const retried=[];await runImportQueue(checkpoint,{signal:new AbortController().signal,progress(){},load:async item=>{retried.push(item.id);return {id:item.id};},checkpoint:async()=>{}});
 assert.equal(retried.length,98);assert.equal(checkpoint.report.imported,341);assert.equal(checkpoint.report.failed.length,0);assert.equal(Object.values(checkpoint.report.skipped).reduce((a,b)=>a+b),321);
});
test('an interrupted import checkpoints successes and resumes only pending files',async()=>{
 const current=job();const controller=new AbortController();let checkpoint;
 await assert.rejects(runImportQueue(current,{signal:controller.signal,progress(){},load:async item=>({id:item.id}),checkpoint:async value=>{checkpoint=structuredClone(value);if(value.completed.length===17)controller.abort();}}),{name:'AbortError'});
 assert.equal(checkpoint.completed.length,17);assert.equal(checkpoint.report.pending,324);assert.equal(checkpoint.report.complete,false);
 let calls=0;await runImportQueue(checkpoint,{signal:new AbortController().signal,progress(){},load:async item=>{calls++;return {id:item.id};},checkpoint:async()=>{}});
 assert.equal(calls,324);assert.equal(checkpoint.report.imported,341);assert.equal(checkpoint.report.complete,true);
});
test('storage failures stop the import without marking the batch as fully imported',async()=>{
 const current=job();await assert.rejects(runImportQueue(current,{signal:new AbortController().signal,progress(){},load:async()=>{throw new Error('Not enough website storage');},checkpoint:async()=>{}}),/website storage/);
 assert.equal(current.report.complete,false);assert.equal(current.completed.length,0);
});

test('parallel imports span months, cap clips at one, and serialize saves', async () => {
 const current=job();
 current.items=current.items.slice(0,12).map((item,i)=>({...item,type:i%3?'PHOTO':'VIDEO',captureTime:'2026-'+['01','06','12'][Math.floor(i/4)]+'-05'}));
 const started=[]; let active=0, clips=0, peak=0, maxClips=0, writes=0, maxWrites=0;
 await runImportQueue(current,{signal:new AbortController().signal,concurrency:3,progress(){},async load(item){
   started.push(item.captureTime.slice(5,7)); peak=Math.max(peak,++active);
   if(item.type==='VIDEO')maxClips=Math.max(maxClips,++clips);
   await new Promise(resolve=>setTimeout(resolve,2));
   active--;if(item.type==='VIDEO')clips--;return {id:item.id};
 },async checkpoint(){maxWrites=Math.max(maxWrites,++writes);await Promise.resolve();writes--;}});
 assert.deepEqual(started.slice(0,3),['01','06','12']);assert.equal(peak,3);assert.equal(maxClips,1);assert.equal(maxWrites,1);
 assert.equal(current.report.imported,12);assert.equal(current.report.pending,0);
});
test('blank and black frames are rejected before inference',async()=>{
 const {usableFrame}=await import('../app/lib/visual-model.ts');
 const pixels=new Uint8ClampedArray(4096);
 assert.equal(usableFrame(pixels),false);
 pixels.fill(245);
 assert.equal(usableFrame(pixels),false);
 for(let i=0;i<pixels.length;i+=32)pixels.set([45,100,145],i);
 assert.equal(usableFrame(pixels),true);
});
test('a 663-item selection spanning the year retains photos with stripped camera tags',async()=>{
 const selection=Array.from({length:663},(_,i)=>i<341?{...item,id:String(i),createTime:'2026-06-08T12:00:00Z'}:{...item,id:String(i),mediaFile:{filename:'IMG_1234.jpg'}});
 const accepted=selection.filter(googleItemEligible);
 assert.equal(accepted.length,663);
 assert.equal(newestCapture(accepted.map(x=>x.createTime)),item.createTime);
});

test('coverage distinguishes the last exported highlight from a December import and missing months',async()=>{
  const { recapCoverage } = await import('../app/lib/import-report.ts');
  const item = (id, month, kind='image') => ({ id, kind, captureTime:new Date(2026,month-1,6,12).toISOString() });
  const june = item('june',6,'video'), december = item('png',12), july = item('july',7);
  const assets = [december,june,july];
  const report = recapCoverage(assets,[{assetId:'june'}]);
  assert.equal(report.lastHighlight,june.captureTime);
  assert.deepEqual(report.rows[5],{name:'Jun',index:5,photos:0,clips:1,highlights:1});
  assert.deepEqual(report.rows[7],{name:'Aug',index:7,photos:0,clips:0,highlights:0});
  assert.deepEqual(report.rows[11],{name:'Dec',index:11,photos:1,clips:0,highlights:0});
  assert.deepEqual(report.missing.slice(-6),['Jul','Aug','Sep','Oct','Nov','Dec']);
  assert.equal(recapCoverage(assets,[{assetId:'png'}]).lastHighlight,december.captureTime);
  assert.deepEqual(recapCoverage([],[]).rows,[]);
});
