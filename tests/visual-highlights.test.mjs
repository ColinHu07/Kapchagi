import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context); } catch (error) { if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) return next(specifier + '.ts', context); throw error; } } });
const { selectDiverseAssets, createStoryProject } = await import('../app/lib/story-engine.ts');
const { VISUAL_VERSION, similarImages, classifyImage } = await import('../app/lib/visual-model.ts');
const { filmTimeline } = await import('../app/lib/film-timeline.ts');
const photo=(id, date, score=70, eligible=true)=>({id,name:`${id}.jpg`,source:'local',kind:'image',mimeType:'image/jpeg',size:100,captureTime:date+'T12:00:00Z',width:1000,height:800,durationMs:0,color:'#fff',tags:[],qualityScore:1,eventId:date.slice(0,7),quarter:Math.ceil(Number(date.slice(5,7))/3),visual:{version:VISUAL_VERSION,eligible,score,reason:eligible?'moment':'document',label:eligible?'People together':'Documents',fingerprint:id,perceptualHash:'',embedding:[1,0],margin:0.1}});
test('junk and unanalyzed files never pad a recap to meet a target',()=>{
 const good=photo('good','2026-02-01'); const junk=photo('paper','2026-03-01',99,false); const unscored={...photo('unknown','2026-04-01'),visual:undefined};
 assert.deepEqual(selectDiverseAssets([junk,unscored,good],100).map(a=>a.id),['good']);
});
test('selection favors dates across the year and stays chronological',()=>{
 const cluster=Array.from({length:20},(_,i)=>photo('jan'+i,'2026-01-15',80));
 const others=[photo('june','2026-06-12',70),photo('nov','2026-11-14',70)];
 const selected=selectDiverseAssets([...cluster,...others],3);
 assert.deepEqual(selected.map(a=>a.id),['jan0','june','nov']);
});
test('exact duplicates are suppressed, and a manual override is respected',()=>{
 const a=photo('best','2026-02-01',90);const b=photo('copy','2026-06-01',70);b.visual.fingerprint='best';
 assert.deepEqual(selectDiverseAssets([b,a],50).map(a=>a.id),['best']);
 assert.equal(selectDiverseAssets([a,{...b,manual:true}],50)[0].id,'copy');
});
test('similarity requires visual agreement and a nearby capture time',()=>{
 const a={...photo('a','2026-01-01').visual,perceptualHash:'1111111111111111'};
 const b={...a,fingerprint:'b',perceptualHash:'1111111111111110'};
 assert.equal(similarImages(a,b,1000),true);
 assert.equal(similarImages(a,b,72*3600*1000),false);
 assert.equal(similarImages(a,{...b,embedding:[0,1]},1000),false);
});
test('manual inclusion, exclusions, captions, crops and identity survive reselection',()=>{
 const a=photo('trip','2026-02-01');const b={...photo('chosen','2026-03-01',0,false),manual:true};const c={...photo('removed','2026-04-01',100),excluded:true};
 const original=createStoryProject([a,b,c],2026,'America/New_York',30);
 original.beats[0].caption='Oregon';original.beats[0].cropPortrait.x=31;
 const next=createStoryProject([a,b,c],2026,'America/New_York',90,original);
 assert.equal(next.id,original.id);assert.equal(next.beats.length,2);
 assert.equal(next.beats[0].caption,'Oregon');assert.equal(next.beats[0].cropPortrait.x,31);
 assert.equal(next.beats[1].assetId,'chosen');
});
test('length can select far more than ten photos without junk padding',()=>{
 const photos=Array.from({length:160},(_,i)=>photo(String(i),'2026-06-12'));
 assert.equal(createStoryProject(photos,2026,'UTC',60).beats.length,102);
 assert.equal(createStoryProject(photos,2026,'UTC',90).beats.length,153);
});
test('all reviewed photos have a contiguous positive-duration export scene',()=>{
 for(const count of [1,10,51,102,153,180]) for(const total of [3,30,60,90]) for(const pulse of [0,0.5,0.67]){
  const scenes=filmTimeline(count,total,pulse);assert.equal(scenes.length,count);
  assert.equal(scenes[0].start,0);assert.equal(scenes.at(-1).end,total);
  for(let i=0;i<count;i++){assert.ok(scenes[i].end>scenes[i].start);assert.ok(scenes[i].transition<scenes[i].end-scenes[i].start);if(i)assert.equal(scenes[i].start,scenes[i-1].end);}
 }
});
test('classifier rejects stronger document evidence and uncertain matches',()=>{
 const bank={labels:[{id:'people',kind:'positive',label:'People',vectors:[[1,0]]},{id:'document',kind:'negative',label:'Document',vectors:[[0,1]]}]};
 assert.equal(classifyImage([0.1,1],bank,'a','').eligible,false);
 assert.equal(classifyImage([1,1],bank,'a','').eligible,false);
 assert.equal(classifyImage([1,0.1],bank,'a','').eligible,true);
});

test('same-moment pose and framing variations group without merging unrelated scenes',()=>{
 const a={...photo('a','2026-01-01').visual,perceptualHash:'0000000000000000',embedding:[100,0]};
 const pose={...a,fingerprint:'pose',perceptualHash:'fffff30000000000',embedding:[92,39]};
 const angle={...a,fingerprint:'angle',perceptualHash:'ff00000000000000',embedding:[89,46]};
 assert.equal(similarImages(a,pose,30000),true);
 assert.equal(similarImages(a,angle,90000),true);
 assert.equal(similarImages(a,{...angle,embedding:[0,100]},90000),false);
 assert.equal(similarImages(a,angle,7*24*3600*1000),false);
});

test('old color-only drafts cannot fill AI slots, even at high scores',()=>{
 const weak=photo('screen','2026-01-01',99);weak.visual.provisional=true;
 const good=photo('friends','2026-05-02',75);
 assert.deepEqual(selectDiverseAssets([weak,good],102).map(a=>a.id),['friends']);
});
