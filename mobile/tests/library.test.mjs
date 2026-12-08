import test from "node:test";
import assert from "node:assert/strict";
import {
  eligibleAssets,
  rankVisualCandidates,
  selectForRecap,
  newScene,
  selectionVersion,
  addToRecap, removeFromRecap, exportScenes, momentLabel, tripError, validDay,
} from "../src/library.ts";
const photo = (id, date, extra = {}) => ({
  id,
  name: id + ".jpg",
  kind: "image",
  captureTime: date,
  width: 4000,
  height: 3000,
  durationMs: 0,
  favorite: false,
  visual: {
    version: selectionVersion,
    score: 65,
    eligible: true,
    reason: "moment",
    labels: [],
    facets: ["Places & scenery"],
    people: 0,
    smiles: 0,
    aesthetic: 0.5,
    utility: false,
    textCoverage: 0,
  },
  ...extra,
});
test("the full range excludes screenshots, recordings, hidden items and duplicate IDs", () => {
  const first = new Date(2026, 0, 1),
    last = new Date(2026, 11, 31, 23, 59, 59);
  const good = photo("camera", first.toISOString());
  const assets = [
    good,
    good,
    photo("old", "2025-12-30T12:00:00Z"),
    photo("future", "2027-01-01T12:00:00Z"),
    photo("screen", "2026-06-01T12:00:00Z", { screenshot: true }),
    photo("record", "2026-06-01T12:00:00Z", { screenRecording: true }),
    photo("hidden", "2026-06-01T12:00:00Z", { hidden: true }),
    photo("bad", "not-a-date"),
  ];
  assert.deepEqual(
    eligibleAssets(assets, first, last).map((a) => a.id),
    ["camera"],
  );
});
function year() {
  const assets = [];
  for (let month = 1; month <= 12; month++)
    for (let day = 1; day <= 20; day++)
      for (let i = 0; i < 8; i++)
        assets.push(
          photo(
            `${month}-${day}-${i}`,
            `2026-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T12:00:00Z`,
            { favorite: i === 4 },
          ),
        );
  return assets;
}
test("selection considers the whole library and spreads comparable memories across months and events", () => {
  const assets = year(),
    chosen = rankVisualCandidates(assets, 102);
  assert.equal(chosen.length, 102);
  assert.equal(
    new Set(chosen.slice(0, 12).map((a) => a.captureTime.slice(0, 7))).size,
    12,
  );
  assert.equal(
    new Set(chosen.map((a) => a.captureTime.slice(0, 10))).size,
    102,
  );
  assert.ok(chosen.every((a) => a.favorite));
  const late = photo("strong-late-photo", "2026-12-30T12:00:00Z");
  late.visual.score = 99;
  assert.equal(rankVisualCandidates([...assets, late], 1)[0].id, late.id);
});
test("documents, objects and unreviewed images never fill gaps, even when favorited", () => {
  const good = photo("good", "2026-01-01T12:00:00Z");
  const rejected = photo("test-paper", "2026-08-01T12:00:00Z", {
    favorite: true,
  });
  rejected.visual = {
    ...rejected.visual,
    score: 100,
    eligible: false,
    reason: "document",
  };
  const unreviewed = photo("unknown", "2026-12-01T12:00:00Z", {
    visual: undefined,
  });
  assert.deepEqual(
    selectForRecap([good, rejected, unreviewed], 90).map((a) => a.id),
    ["good"],
  );
  assert.deepEqual(selectForRecap([rejected, unreviewed], 60), []);
});
test("routine classroom and passive portraits cannot fill the yearly recap", () => {
  const football = photo("football-game", "2026-10-12T12:00:00Z");
  const rejected = ["classroom-routine", "everyday-routine", "no-moment-cue"].map((reason, i) => {
    const asset = photo(reason, `2026-0${i+1}-01T12:00:00Z`, { favorite:true });
    asset.visual = { ...asset.visual, eligible:false, reason, score:95 };
    return asset;
  });
  for (const seconds of [30,60,90]) {
    assert.deepEqual(selectForRecap([...rejected,football],seconds).map(a=>a.id),[football.id]);
  }
});
test("calendar variety cannot displace much stronger memories from one event", () => {
  const event = Array.from({length:12},(_,i)=> {
    const asset=photo(`celebration-${i}`,`2026-10-12T12:${String(i).padStart(2,"0")}:00Z`);
    asset.visual.score=88;
    asset.visual.facets=["Celebrations", "Smiling faces"];
    return asset;
  });
  const quieter=Array.from({length:8},(_,i)=> {
    const asset=photo(`quiet-${i}`,`2026-0${i+1}-01T12:00:00Z`);
    asset.visual.score=55;
    return asset;
  });
  assert.ok(rankVisualCandidates([...quieter,...event],8).every(a=>a.id.startsWith("celebration-")));
});
test("visual quality chooses the burst frame and changing length preserves the content gate", () => {
  const a = photo("a", "2026-01-01T12:00:00Z", {
    burstId: "burst",
    favorite: true,
  });
  const b = photo("b", "2026-01-01T12:00:01Z", { burstId: "burst" });
  b.visual.score = 90;
  const c = photo("c", "2026-01-02T12:00:00Z");
  assert.deepEqual(
    rankVisualCandidates([a, b, c]).map((a) => a.id),
    ["b", "c"],
  );
  assert.equal(newScene(b).id, "b");
});
test("reel pacing selects far more than ten photos, without repeats or padding", () => {
  const assets = year();
  for (const [seconds, count] of [
    [30, 51],
    [60, 102],
    [90, 153],
  ]) {
    const chosen = selectForRecap(assets, seconds);
    assert.equal(chosen.length, count);
    assert.equal(new Set(chosen.map((a) => a.id)).size, count);
    assert.ok(
      chosen.every(
        (a, i) => i === 0 || a.captureTime >= chosen[i - 1].captureTime,
      ),
    );
    assert.equal(
      new Set(chosen.map((a) => a.captureTime.slice(0, 7))).size,
      12,
    );
  }
  assert.equal(selectForRecap(assets.slice(0, 6), 60).length, 6);
});
const draftOf = assets => ({assets,scenes:assets.map(newScene),seconds:60,portrait:true,musicName:"Song",latest:assets.at(-1)?.captureTime || "",libraryCount:assets.length});
test("manual picks bypass subjective ranking, stay chronological and survive duration changes", () => {
  const a=photo("auto","2026-08-01T12:00:00Z");
  const manual=photo("my-memory","2026-04-01T12:00:00Z");
  manual.visual.eligible=false;
  const next=addToRecap(draftOf([a]),[manual,manual]);
  assert.deepEqual(next.scenes.map(s=>s.id),[manual.id,a.id]);
  for(const seconds of [30,60,90]) assert.ok(selectForRecap(next.assets,seconds).some(a=>a.id===manual.id));
  assert.equal(next.scenes[0].manual,true);
  const removed=removeFromRecap(next,manual.id);
  assert.ok(removed.assets.some(a=>a.id===manual.id));
  assert.deepEqual(removed.excludedIds,[manual.id]);
  assert.equal(addToRecap(removed,[manual]).excludedIds.length,0);
});
test("manual add obeys the renderer limit without discarding existing selections", () => {
  const assets=Array.from({length:179},(_,i)=>photo(`a${i}`,"2026-03-01T12:00:00Z"));
  const result=addToRecap(draftOf(assets),[photo("one","2026-02-01T12:00:00Z"),photo("two","2026-02-02T12:00:00Z")]);
  assert.equal(result.scenes.length,180);
  assert.ok(result.scenes.some(s=>s.id==="one"));
  assert.ok(!result.scenes.some(s=>s.id==="two"));
});
test("trip dates are inclusive, validated, and never invent a location", () => {
  const trip={id:"oregon",title:"Oregon",startDate:"2026-07-02",endDate:"2026-07-08"};
  const asset=photo("travel","2026-07-09T02:00:00Z",{captureDay:"2026-07-08",place:"Portland"});
  assert.equal(momentLabel(asset,[trip]).stampTitle,"Oregon");
  assert.equal(momentLabel(asset,[]).stampTitle,"Portland");
  assert.equal(momentLabel(photo("unknown","2026-01-01T12:00:00Z"),[]).stampTitle,"");
  assert.equal(tripError(trip,[]),"");
  for(const day of ["2026-02-30","2026-13-01","invalid","2025-12-31"]) assert.equal(validDay(day),false);
  assert.ok(tripError({...trip,endDate:"2026-07-01"},[]));
  assert.ok(tripError({...trip,id:"overlap"},[trip]));
  const draft={...draftOf([asset]),trips:[trip]};
  assert.equal(exportScenes(draft)[0].stampTitle,"Oregon");
  assert.equal(exportScenes({...draft,showMomentLabels:false})[0].stampTitle,"");
  assert.equal(exportScenes({...draft,showMomentLabels:false})[0].stampDate,"");
});
