import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});
const { createStoryProject, selectDiverseAssets } = await import('../app/lib/story-engine.ts');
const { VISUAL_VERSION } = await import('../app/lib/visual-model.ts');

function photo(id, score = 82, date = '2026-07-08') {
  return {
    id, name: id + '.jpg', kind: 'image', width: 900, height: 1200,
    captureTime: date + 'T12:00:00Z', quarter: Math.ceil(Number(date.slice(5, 7)) / 3),
    visual: { version: VISUAL_VERSION, eligible: true, score, fingerprint: id,
      label: 'People together', perceptualHash: '', embedding: [1, 0] },
  };
}
const wide = (id, score = 79) => ({ ...photo(id, score), width: 1600 });
const portraits = count => Array.from({ length: count }, (_, i) => photo('portrait-' + i));

test('a minute can include four closely ranked landscapes without changing monthly coverage or scores', () => {
  const photos = Array.from({ length: 120 }, (_, i) => photo('portrait-' + i, 82,
    '2026-' + String(i % 12 + 1).padStart(2, '0') + '-08'));
  const extras = Array.from({ length: 7 }, (_, i) => wide('wide-' + i, 81 - Math.floor(i / 2)));
  const assets = [...photos, ...extras];
  const original = structuredClone(assets);
  const project = createStoryProject(assets, 2026, 'UTC', 60);
  const selected = project.beats.map(beat => assets.find(asset => asset.id === beat.assetId));
  assert.equal(selected.length, 102);
  assert.deepEqual(selected.filter(s => s.width > s.height), extras.slice(0, 4));
  const months = shots => shots.map(s => s.captureTime.slice(0, 7));
  assert.deepEqual(months(selected), months(selectDiverseAssets(photos, 102)));
  assert.deepEqual(assets, original);
});

test('a scarce landscape never bypasses quality, duplicate, screen or removal checks', () => {
  const base = portraits(20);
  const filtered = [
    wide('low-quality', 70),
    { ...wide('saved'), name: 'Screenshot-12.jpg' },
    { ...wide('poster'), videoStill: true },
    { ...wide('deleted'), excluded: true },
    { ...wide('copy'), visual: { ...base[0].visual, score: 81 } },
    { ...wide('ground'), visual: { ...wide('ground').visual, eligible: false } },
    { ...wide('unverified'), visual: { ...wide('unverified').visual, provisional: true } },
  ];
  assert.deepEqual(selectDiverseAssets([...base, ...filtered], 12), base.slice(0, 12));
});

test('manual picks and videos keep their slots and existing landscapes count toward the strip', () => {
  const fixed = [
    { ...photo('manual', 0), manual: true, visual: undefined },
    { ...photo('clip', 71), kind: 'video' },
    wide('best', 84),
  ];
  const selected = selectDiverseAssets([...fixed, ...portraits(16), wide('second'), wide('third')], 12);
  assert.ok(fixed.every(asset => selected.includes(asset)));
  assert.deepEqual(selected.filter(asset => asset.width > asset.height).map(a => a.id), ['best', 'second']);
});

test('a near tie cannot remove the only example of a day or category', () => {
  const base = portraits(10);
  base[0].visual.label = 'Celebrations';
  const fixed = [photo('yesterday', 81, '2026-07-07'), { ...photo('manual'), manual: true }];
  const selected = selectDiverseAssets([...fixed, ...base, wide('first'), wide('second')], 12);
  assert.ok([...fixed, base[0]].every(asset => selected.includes(asset)));
  assert.equal(selected.filter(asset => asset.width > asset.height).length, 2);
});

test('phone-shaped PNG grabs can be manually restored but never win an automatic slot', () => {
  const grab={...photo('IMG_1000'),name:'IMG_1000.PNG',width:148,height:320,camera:'Phone'};
  assert.equal(selectDiverseAssets([grab],102).length,0);
  assert.equal(selectDiverseAssets([{...grab,manual:true}],102).length,1);
});

test('a busy winter cannot crowd distinct eligible late months out of a full recap', () => {
  const winter = Array.from({length: 140}, (_,i) => ({
    ...photo('winter-'+i, 99, '2026-01-' + String(1 + i%28).padStart(2,'0')), kind:'video', durationMs:5000
  }));
  const late = [photo('summer', 60, '2026-07-03'), photo('autumn', 61, '2026-11-03')];
  const rejected = photo('screen',99,'2026-12-03');
  rejected.visual.eligible = false;
  const keep = {...photo('pinned',10,'2026-01-08'),manual:true};
  const assets = [...winter,keep,...late,rejected];
  const chosen = selectDiverseAssets(assets,110,true);
  assert.equal(chosen.length,110);
  assert.ok([keep,...late].every(asset => chosen.includes(asset)));
  assert.ok(!chosen.includes(rejected));
  assert.deepEqual(selectDiverseAssets(assets,1,true),[keep]);
});
