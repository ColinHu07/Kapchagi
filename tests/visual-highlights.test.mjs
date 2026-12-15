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

test('renamed screen grabs and failed video posters stay out of auto picks, with manual review available', () => {
  const shared = photo('shared', '2026-01-02');
  const screenshot = {...photo('IMG_9876', '2026-01-03'), width: 1179, height: 2556};
  const resized = {...photo('resized', '2026-02-02'), width: 1600, height: 734};
  const camera = {...resized, id: 'camera', camera: 'Phone'};
  const poster = {...photo('fallback', '2026-03-01'), videoStill: true};
  const screen = {...photo('Screen Recording', '2026-04-01'), kind: 'video'};
  assert.deepEqual(selectDiverseAssets([shared,screenshot,resized,camera,poster,screen], 100).map(a=>a.id), ['shared','camera']);
  assert.equal(selectDiverseAssets([{...screenshot, manual: true}], 100).length, 1);
});

test('cached scene vectors reject ground and publicity photos and restore candid moments without decoding', async () => {
  const { readFile } = await import('node:fs/promises');
  const { FEATURE_VERSION, rescoreAssessment } = await import('../app/lib/visual-model.ts');
  const bank = JSON.parse(await readFile(new URL('../public/ai/moments-v1.json',import.meta.url)));
  assert.equal(bank.version, VISUAL_VERSION);
  for (const id of ['ground','promo','document','people','celebration','performance','activity']) {
    const group=bank.labels.find(label=>label.id===id);
    const embedding=group.vectors.at(-1).map(value=>Math.round(value*127));
    const old={...photo(id,'2026-02-01').visual,version:FEATURE_VERSION,embedding,frameFraction:0.8,eligible:group.kind!=='positive'};
    const result=rescoreAssessment(old,bank);
    assert.equal(result.eligible,group.kind==='positive',id);
    assert.equal(result.version,VISUAL_VERSION);
    assert.equal(result.frameFraction,0.8);
    assert.equal(result.embedding,embedding);
    assert.equal(result.fingerprint,old.fingerprint);
    assert.equal(rescoreAssessment(result,bank),result);
  }
});

test('social snapshots can win a close call while screen and ground evidence still veto a near tie',()=>{
  const bank={labels:[{id:'people',kind:'positive',label:'People',vectors:[[1,0,0]]},{id:'unclear',kind:'neutral',label:'Ordinary',vectors:[[0,1,0]]}]};
  const frame=[0.23,0.225,0.947];
  assert.equal(classifyImage(frame,bank,'','').eligible,true);
  for(const id of ['ground','document','promo']){
    bank.labels[1].id=id;
    assert.equal(classifyImage(frame,bank,'','').eligible,false);
  }
});

test('a playable clip wins over a similar still but cannot promote rejected frames',()=>{
  const still=photo('still','2026-09-01',75);
  still.visual.perceptualHash='0000000000000000';
  const video={...photo('clip','2026-09-01',67),kind:'video'};
  video.visual.perceptualHash='fffffff000000000';
  const lawn={...photo('grass','2026-08-02',90,false),kind:'video'};
  assert.deepEqual(selectDiverseAssets([still,video,lawn],102).map(a=>a.id),['clip']);
});

test('mixed one-minute timelines hold clips longer, keep every scene and fit the selected length',()=>{
  const videos=Array.from({length:102},(_,i)=>i%9===0);
  for(const pulse of [0,0.5,0.67]){
    const scenes=filmTimeline(videos.length,60,pulse,videos);
    assert.equal(scenes.at(-1).end,60);
    scenes.forEach(({start,end},i)=>{
      assert.equal(start,scenes[i-1]?.end??0);
      assert.ok(end-start>0.23);
      if(videos[i])assert.ok(end-start>1);
    });
  }
});

test('preview and export cue the chosen instant and clamp cuts at either end',async()=>{
  const { clipStartSeconds, cueClip }=await import('../app/lib/media-store.ts');
  assert.equal(clipStartSeconds(10,2,0.8),7);
  assert.equal(clipStartSeconds(10,2,0.02),0);
  assert.equal(clipStartSeconds(10,2,0.99),8);
  assert.equal(clipStartSeconds(10,2,0.8,3000),3);
  assert.equal(clipStartSeconds(0.6,2,0.8),0);
  const video={duration:10, position:0,get currentTime(){return this.position;},set currentTime(t){this.position=t;queueMicrotask(()=>this.onseeked());}};
  const controller=new AbortController();
  await cueClip(video,{frameFraction:0.8},2,0,controller.signal);
  assert.equal(video.currentTime,7);
  controller.abort();
  await assert.rejects(cueClip(video,{},2,0,controller.signal),{name:'AbortError'});
});

test('the full-frame check rejects ground even if the center crop scored as scenery',async()=>{
  const {frameLayout,checkLayout}=await import('../app/lib/visual-model.ts');
  const data=new Uint8ClampedArray(64*64*4);
  for(let i=0;i<data.length;i+=4){
    const light=(i/4)%73;
    data.set([65+light,95+light,69+light,255],i);
  }
  const frame={data,width:64,height:64};
  const scene=photo('field','2026-07-02').visual;
  assert.equal(checkLayout(scene,frameLayout(frame)).reason,'ground');
  // Keep the field when the subject is a person in the center.
  for(let y=20;y<52;y++)for(let x=24;x<40;x++)data.set([178,69,37,255],(y*64+x)*4);
  const kept=checkLayout(scene,frameLayout(frame));
  assert.equal(kept.eligible,true);
  assert.equal(kept.palette.length,48);
});

test('same-view skyline shots group across exposure changes without merging a different scene',()=>{
  const view={...photo('view','2026-01-01').visual,perceptualHash:'0000000000000000',palette:Array(48).fill(30)};
  const next={...view,fingerprint:'next',perceptualHash:'ffffffff00000000',embedding:[0.82,0.57],palette:Array(48).fill(41)};
  assert.equal(similarImages(view,next,600000),true);
  assert.equal(similarImages(view,{...next,palette:Array(48).fill(100)},600000),false);
  assert.equal(similarImages(view,{...next,embedding:[0,1]},600000),false);
});

test('a portrait with distant subjects above an empty grassy crop stays out of automatic highlights',async()=>{
  const {frameLayout}=await import('../app/lib/visual-model.ts');
  const {fitWholeClip}=await import('../app/lib/film-timeline.ts');
  const data=new Uint8ClampedArray(36*64*4);
  for(let i=0;i<data.length;i+=4)data.set(i<36*14*4 ? [180,135,114,255] : [76,96,79,255],i);
  assert.equal(frameLayout({data,width:36,height:64}).lawn,true);
  assert.equal(fitWholeClip(1080,1920,false),true);
  assert.equal(fitWholeClip(1080,1920,true),false);
  assert.equal(fitWholeClip(1920,1080,true),true);
});

test('ranking groups across window edges, keeps distant moments and rejects exact copies anywhere', () => {
  const a = photo('a', '2026-01-01', 90);
  const b = photo('b', '2026-01-02', 80);
  const c = photo('c', '2026-08-02', 80);
  const copy = photo('copy', '2026-12-03', 60);
  // Deliberately straddle a bucket boundary by two seconds.
  const boundary = Math.ceil(Date.parse(a.captureTime) / 172800000) * 172800000;
  a.captureTime = new Date(boundary - 1000).toISOString();
  b.captureTime = new Date(boundary + 1000).toISOString();
  for (const item of [a, b, c, copy]) item.visual.perceptualHash = '1122334455667788';
  copy.visual.fingerprint = a.visual.fingerprint;
  assert.deepEqual(selectDiverseAssets([copy, c, b, a], 50).map(a => a.id), ['a', 'c']);
});

test('a 1,877-item library ranks across the year with saved edits and without re-parsing dates per pair', t => {
  const assets = Array.from({length:1877}, (_, i) => photo(String(i), new Date(Date.UTC(2026, 0, 1 + (i % 340))).toISOString().slice(0,10)));
  const parsed = t.mock.method(Date, 'parse');
  const selected = selectDiverseAssets(assets, 102);
  assert.equal(selected.length, 102);
  assert.equal(new Set(selected.map(item => item.captureTime.slice(0, 7))).size, 12);
  assert.ok(parsed.mock.callCount() <= assets.length);
});

test('full songs include additional social moments and motion without padding from rejected subjects',()=>{
  const shots=Array.from({length:72},(_,i)=>photo(String(i),'2026-01-01'));
  for (const reason of ['unclear','routine','ground','promo','document','passive','object','unavailable']) {
    const clip={...photo(reason,'2026-02-01',58,false),kind:'video',durationMs:9000};
    Object.assign(clip.visual,{reason,embedding:new Int8Array(512).fill(1),margin:0.005,supporting:'standalone'});
    shots.push(clip);
  }
  const before=createStoryProject(shots,2026,'UTC',60);
  before.beats[0].caption='Snow day';
  const full=createStoryProject(shots,2026,'UTC',209,before);
  assert.equal(before.beats.length,72);
  assert.equal(full.beats.length,73);
  assert.equal(full.beats.at(-1).assetId,'unclear');
  assert.equal(full.beats[0].caption,'Snow day');
  assert.equal(createStoryProject(Array.from({length:240},(_,i)=>photo(String(i),'2026-01-01')),2026,'UTC',209).beats.length,171);
});

test('an uncertain outing needs independent evidence, and a cross-month re-encode stays out',()=>{
  const make=(id,day,hash,a,b)=>{
    const p=photo(id,day);
    const embedding=new Int8Array(512);
    embedding.set([a,b]);
    Object.assign(p.visual,{perceptualHash:hash,embedding});
    return p;
  };
  const anchor=make('friends','2026-04-01','1122334455667788',100,0);
  const copy=make('reencoded','2026-11-02','1022334455677788',98,2);
  const candid=make('angle','2026-04-01','abcdef0012349876',70,70);
  Object.assign(candid.visual,{eligible:false,reason:'unclear',supporting:'event'});
  const unrelated={...candid,id:'unrelated',captureTime:'2026-07-01T10:00:00Z'};
  const shots=[anchor,copy,candid,unrelated];
  assert.deepEqual(selectDiverseAssets(shots,110,true).map(a=>a.id),['friends','angle']);
  assert.deepEqual(selectDiverseAssets(shots,110).map(a=>a.id),['friends']);
  anchor.excluded=true;
  assert.deepEqual(selectDiverseAssets([anchor,candid],110,true),[]);
});

test('a close scenery win can support the recap but a strong screenshot match vetoes it',()=>{
  const bank={labels:[{id:'scenery',kind:'positive',label:'Places',vectors:[[1,0,0]]},
    {id:'unclear',kind:'neutral',label:'Ordinary',vectors:[[0,1,0]]}]};
  const scene=[0.237,0.230,0.944];
  assert.equal(classifyImage(scene,bank,'','').supporting,'standalone');
  bank.labels[1].id='document';
  bank.labels[1].kind='negative';
  assert.equal(classifyImage(scene,bank,'','').supporting,false);
});

test('a series of related viewpoints at one outing keeps two angles and a different subject',()=>{
  const shots=['court1','court2','court3','other'].map((id,i)=>{
    const p=photo(id,'2026-03-02');
    p.captureTime='2026-03-02T1'+i+':00:00Z';
    const vector=new Int8Array(512);
    if(i<3) vector[0]=93;
    vector[i+1]=40;
    Object.assign(p.visual,{embedding:vector,perceptualHash:['a','b','c','d'][i].repeat(16)});
    return p;
  });
  assert.deepEqual(selectDiverseAssets(shots,100,true).map(x=>x.id),['court1','court2','other']);
});
