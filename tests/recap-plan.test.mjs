import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { detectGrid, embeddedGrid } from '../app/lib/beat-grid.ts';
registerHooks({resolve(specifier, context, next) {
  return next(specifier === './film-timeline' ? './film-timeline.ts' : specifier, context);
}});
const { planRecap, recapDuration } = await import('../app/lib/recap-plan.ts');
const grid = { offset: 0.09, period: 60 / 128, accents: [8,40,56,88,116,120] };
const makeShots = count => Array.from({length:count}, (_,i) => ({
  beat: { chapterId: Math.floor(i / 20), caption: '' },
  asset: { width: i % 3 ? 1600 : 900, height: 1200, kind: i % 5 < 2 ? 'video' : 'image' },
}));

test('a bounded user text cue sheet is optional and cannot supply unsafe timing', () => {
  function tag(value) {
    const data = new TextEncoder().encode('KAPCHAGI_GRID\0' + value + '\0');
    const bytes = new Uint8Array(21 + data.length);
    bytes.set([73,68,51,4,0,0,0,0,0,data.length+11,84,88,88,88,0,0,0,data.length+1,0,0,3]);
    bytes.set(data,21);
    return bytes.buffer;
  }
  assert.deepEqual(embeddedGrid(tag('128,0.09,8,40,56,88,116,120')),grid);
  assert.deepEqual(embeddedGrid(tag('128,0.09,8,40,56,88,116,120;lift=40')), {...grid,lift:40});
  assert.equal(embeddedGrid(tag('128,0.09,8,40;lift=33')),undefined);
  for(const bad of ['0,0', 'Infinity,0', '128,10', '120,0,3.2', '245,0', '128,0,99999']) assert.equal(embeddedGrid(tag(bad)), undefined);
  assert.equal(embeddedGrid(tag('128,0.09').slice(0,-3)), undefined);
});

test('untagged audio retains the pickup and fractional beat length over a minute', () => {
  const samples = new Float32Array(8000*60);
  assert.equal(detectGrid(samples,8000,60), undefined);
  for(let i = 0; i < 128; i++) {
    const start = Math.round((grid.offset + grid.period * i) * 8000);
    for(let j=0; j<800; j++) samples[start+j] = Math.sin(0.1*j)*Math.exp(-j/120);
  }
  const detected = detectGrid(samples,8000,60);
  assert.ok(Math.abs(detected.offset-grid.offset) < 0.012);
  assert.ok(Math.abs(detected.offset + 127 * detected.period - grid.offset - 127 * grid.period) < 0.020);
});

test('a 73-highlight montage hits all six cues and gives the outro one uninterrupted hold', () => {
  for (const tall of [true,false]) {
    const shots = makeShots(73), plan = planRecap(shots,tall,60,grid);
    const ids = plan.flatMap(s=>s.indices).sort((a,b)=>a-b);
    assert.deepEqual(ids,shots.map((_,i)=>i));
    assert.equal(plan[0].intro, 3.84);
    assert.equal(plan.at(-1).start,56.34);
    assert.equal(plan.at(-1).end,60);
    const starts=plan.slice(1).map(s=>(s.start-grid.offset)/grid.period);
    assert.ok(starts.every(n=> Math.abs(n-Math.round(n))<1e-6));
    for(const beat of grid.accents.slice(1)) assert.ok(starts.some(n=>Math.abs(n-beat)<1e-6));
    assert.ok(plan.filter(s=>s.effect==='cut').length > plan.length/2);
    assert.equal(plan.some(s=>s.indices.length>=3),tall);
    assert.ok(plan.every(s=>s.indices.length===1 || s.indices.every(i=>shots[i].asset.kind==='image' && shots[i].asset.width > shots[i].asset.height)));
  }
});

test('strips preserve captions, locks and chapter boundaries at all lengths', () => {
  for(const n of [1,15,16,73,102,180]) for(const duration of [3,30,60,90]) {
    const shots=makeShots(n);
    if(n>15){shots[8].beat.locked=true;shots[12].beat.caption='Oregon';}
    const plan=planRecap(shots,true,duration,grid);
    assert.equal(plan.at(-1).end,duration);
    assert.equal(new Set(plan.flatMap(s=>s.indices)).size,n);
    plan.forEach((scene,i)=>{
      assert.equal(scene.start, plan[i-1]?.end??0);
      assert.ok(scene.end>scene.start && scene.end-scene.start>scene.transition);
      assert.ok(scene.indices.length<=5);
      if(scene.indices.length>1){
        assert.ok(scene.indices.every(id=>!shots[id].beat.caption && !shots[id].beat.locked && shots[id].beat.chapterId === shots[scene.indices[0]].beat.chapterId));
      }
    });
  }
});

test('four or five consecutive horizontal photos move together as one strip',()=>{
  for(const count of [4,5]) {
    const shots=makeShots(count);
    for(const shot of shots) Object.assign(shot.asset,{width:1600, height:count===4 ? 1200 : 900,kind:'image'});
    const plan=planRecap(shots,true,10,grid);
    assert.equal(plan.length,1);
    assert.equal(plan[0].indices.length,count);
  }
});

test('sparse wide stills share the musical break without changing the saved draft',()=>{
  const shots=makeShots(72);
  for(const shot of shots) shot.asset.width=900;
  const wide=[10,18,34,59,61];
  for(const i of wide) Object.assign(shots[i].asset,{kind:'image',width:1600});
  const original=structuredClone(shots);
  const plan=planRecap(shots,true,60,grid);
  const strip=plan.find(s=>s.indices.length>1);
  assert.deepEqual(strip.indices,wide);
  assert.equal(strip.start,18.84);
  assert.equal(strip.end-strip.start,6*grid.period);
  assert.equal(plan.at(-1).start,56.34);
  assert.equal(plan.at(-1).end,60);
  assert.deepEqual(plan.flatMap(s=>s.indices).sort((a,b)=>a-b),shots.map((_,i)=>i));
  assert.deepEqual(shots,original);
  shots[18].beat.locked=true;
  assert.ok(!planRecap(shots,true,60,grid).some(s=>s.indices.length>1 && s.indices.includes(18)));
});

test('a marked short edit finishes on the full outro without changing the 60s selection', () => {
  const track = { period: 60/128, offset: 0.24, accents: [8,40,64,96,124,128] };
  const shots = makeShots(72);
  const total = recapDuration(60,63.97,shots.length,track);
  assert.equal(total,63.97);
  const scenes = planRecap(shots,true,total,track);
  assert.equal(scenes.at(-1).end,total);
  assert.ok(Math.abs(scenes.at(-1).start-60.24)<1e-6);
  assert.equal(scenes.flatMap(s=>s.indices).length,72);
  assert.equal(recapDuration(60,63.97,72,track,false),60);
  assert.equal(recapDuration(60,63.97,72),60);
  assert.equal(recapDuration(60,63.97,15,track),60);
  assert.equal(recapDuration(30,63.97,72,track),30);
  assert.equal(recapDuration(60,217,72,track),60);
  assert.equal(recapDuration(60,57,72,track),57);
});

test('a marked chorus increases the cut rate across different collections and preserves its ending', () => {
  const song = {period:60/128,offset:0.05625,lift:81,accents:[8,81,97,113,129,141,145]};
  assert.equal(recapDuration(60,71.275,72,song),71.275);
  assert.equal(recapDuration(60,71.275,72,song,false),60);
  assert.equal(recapDuration(30,71.275,72,song),30);
  for (const n of [42,72,92]) for (const tall of [false,true]) {
    const shots=makeShots(n);
    for (const s of shots) s.asset.width = 900;
    for (const i of [5,12,23,28,35]) Object.assign(shots[i].asset,{width:1600,kind:'image'});
    const plan=planRecap(shots,tall,71.275,song);
    const lift=plan.find(s=>Math.abs(s.start-38.025)<1e-6);
    assert.ok(lift);
    assert.equal(lift.effect, 'dissolve');
    assert.ok(lift.transition > 0 && lift.transition <= 1.5 * song.period);
    if (tall) assert.equal(lift.indices.length,5);
    assert.equal(plan.at(-1).start,68.025);
    assert.equal(plan.at(-1).end,71.275);
    const before=plan.indexOf(lift);
    assert.ok(before/38.025 < (plan.length-before)/33.25);
    assert.deepEqual(plan.flatMap(s=>s.indices).sort((a,b)=>a-b),shots.map((_,i)=>i));
  }
});

test('full song gives clips room, retains every highlight and follows the music to 3:29', () => {
  const grid = {period:60/128,offset:0.091,lift:151,accents:[8,81,145,151,215,279,327,369,401,429,433,438]};
  for(const n of [72,93,107]) for(const tall of [false,true]) {
    const shots=makeShots(n);
    for(const {asset} of shots) asset.durationMs=8000;
    const total=recapDuration(209,209,n,grid);
    const plan=planRecap(shots,tall,total,grid);
    assert.equal(plan.at(-1).end,209);
    assert.deepEqual(plan.flatMap(s=>s.indices).sort((a,b)=>a-b),shots.map((_,i)=>i));
    const holds=kind=>plan.slice(1,-1).filter(s=>s.indices.length===1 && shots[s.indices[0]].asset.kind===kind)
      .map(s=>s.end-s.start).sort((a,b)=>a-b);
    const median=times=>times[Math.floor(times.length/2)];
    const clip=median(holds('video')), photo=median(holds('image'));
    assert.ok(clip>=2.3 && clip>photo && photo>=0.9, JSON.stringify({n,tall,clip,photo}));
    assert.ok(plan.some(s=>Math.abs(s.start-grid.offset-grid.lift*grid.period)<0.0001));
  }
});

test('dense recap shows every pick and holds on the last sung line',()=>{
  const markers={period:60/128,offset:0.091,lift:151,accents:[8,81,145,151,217,249,277,281]};
  for(const count of [85,100,110])for(const tall of [true,false]){
    const shots=makeShots(count);
    for (const {asset} of shots) asset.durationMs=8000;
    const plan=planRecap(shots,tall,134,markers);
    assert.equal(plan.at(-1).end,134);
    assert.ok(plan.at(-1).start>131 && plan.at(-1).start<132);
    assert.deepEqual(plan.flatMap(s=>s.indices).sort((a,b)=>a-b),shots.map((_,i)=>i));
    assert.ok(plan.every(s=>s.end-s.start>0.45));
  }
});

test('both chorus runs hit the measured vowel attacks consecutively while preserving every highlight',async()=>{
  const {recapGrid}=await import('../app/lib/chorus-blend.ts');
  const g=recapGrid();
  for(const n of [34,55,72,89,110]) for(const tall of [false,true]) for(const mode of ['mixed','wide','clips','strip']){
    const shots=makeShots(n);
    shots.forEach(({asset},i)=>{
      asset.durationMs=8000;
      if(mode==='wide') Object.assign(asset,{width:1600,kind:'image'});
      if(mode==='clips') asset.kind='video';
      if(mode==='strip') Object.assign(asset,{width:i>=4&&i<=8?1600:900,kind:'image'});
    });
    const plan=planRecap(shots,tall,134,g);
    assert.deepEqual(plan.flatMap(s=>s.indices).sort((a,b)=>a-b),shots.map((_,i)=>i));
    assert.equal(plan.at(-1).end,134);
    assert.equal(plan.at(-1).start,g.release);
    assert.ok(plan.every(s=>s.end-s.start>0.24 && s.transition<s.end-s.start));
    if (plan.length<30) continue;
    assert.ok(plan.some(s=>s.start===g.offset+g.lift*g.period));
    for(const phrase of g.phrases) {
      const index=plan.findIndex(s=>s.start===phrase[0]);
      assert.ok(index>0,JSON.stringify({n,tall,mode,phrase}));
      assert.deepEqual(plan.slice(index,index+phrase.length).map(s=>s.start),phrase);
      assert.ok(plan.slice(index,index+phrase.length).every(s=>s.effect==='cut'&&s.transition===0));
    }
  }
});

test('truncated or malformed vocal runs cannot generate spurious microcuts',async()=>{
  const {recapGrid}=await import('../app/lib/chorus-blend.ts');
  const g=recapGrid();
  g.phrases.push([5.125,5.129],[NaN,7],[20,18],[24,40]);
  for(const duration of [30,57,60,90,120]){
    const scenes=planRecap(makeShots(35),true,duration,g);
    assert.equal(scenes.at(-1).end,duration);
    assert.ok(scenes.every(s=>s.start>=0&&s.end>s.start+0.2));
  }
});
