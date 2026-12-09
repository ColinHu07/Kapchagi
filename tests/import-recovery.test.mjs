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
 assert.equal(googleItemSkipReason({...item,mediaFile:{...item.mediaFile,mediaFileMetadata:{}}}),'camera');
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
