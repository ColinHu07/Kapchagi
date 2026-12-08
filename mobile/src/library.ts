export type PhotoAccess =
  | "notDetermined"
  | "authorized"
  | "limited"
  | "denied"
  | "restricted";
export type LibraryAsset = {
  id: string;
  name: string;
  kind: "image" | "video";
  captureTime: string;
  width: number;
  height: number;
  durationMs: number;
  favorite: boolean;
  burstId?: string;
  screenshot?: boolean;
  screenRecording?: boolean;
  hidden?: boolean;
  previewPath?: string;
  camera?: string;
  visual?: VisualAssessment;
  manual?: boolean;
  captureDay?: string;
  place?: string;
};
export type RecapScene = {
  id: string;
  caption: string;
  cropX: number;
  cropY: number;
  zoom: number;
  originalAudio: boolean;
  manual?: boolean;
  stampTitle?: string;
  stampDate?: string;
  stampKey?: string;
};
export type RecapTrip = { id: string; title: string; startDate: string; endDate: string };
export type MobileDraft = {
  assets: LibraryAsset[];
  scenes: RecapScene[];
  excludedIds?: string[];
  seconds: number;
  portrait: boolean;
  musicPath?: string;
  musicName: string;
  latest: string;
  libraryCount: number;
  reviewedCount?: number;
  filteredCount?: number;
  unavailableCount?: number;
  duplicateCount?: number;
  selectionVersion?: number;
  trips?: RecapTrip[];
  showMomentLabels?: boolean;
};

export function eligibleAssets(
  assets: LibraryAsset[],
  start: Date,
  end = new Date(),
) {
  const seen = new Set<string>();
  return assets.filter((asset) => {
    const date = Date.parse(asset.captureTime);
    if (
      seen.has(asset.id) ||
      !Number.isFinite(date) ||
      date < +start ||
      date > +end ||
      asset.hidden ||
      asset.screenshot ||
      asset.screenRecording ||
      !asset.width ||
      !asset.height
    )
      return false;
    seen.add(asset.id);
    return true;
  });
}

export function newScene(asset: LibraryAsset): RecapScene {
  return {
    id: asset.id,
    caption: "",
    cropX: 50,
    cropY: 50,
    zoom: 100,
    originalAudio: false,
    manual: asset.manual,
  };
}

export type VisualAssessment = {
  version: number;
  score: number;
  eligible: boolean;
  reason: string;
  labels: string[];
  facets: string[];
  people: number;
  smiles: number;
  aesthetic: number;
  utility: boolean;
  textCoverage: number;
};
// Keep in step with VisualAssessment.version in the native analyzer.
export const selectionVersion = 2;
export const montagePhotoCount = (seconds: number) =>
  Math.min(160, Math.max(1, Math.round(seconds * 1.7)));

/** Quality gates come first. Date/event variety never fills gaps with rejected content. */
export function rankVisualCandidates(assets: LibraryAsset[], limit = 180) {
  const remaining = assets.filter(
    (a) => a.visual?.eligible && Number.isFinite(a.visual.score),
  );
  const entries = remaining.map((asset) => {
    const date = new Date(asset.captureTime);
    return {
      asset,
      month: `${date.getFullYear()}-${date.getMonth()}`,
      day: `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`,
    };
  });
  const months = new Map<string, number>(),
    days = new Map<string, number>(),
    facets = new Set<string>(),
    bursts = new Set<string>();
  const selected: LibraryAsset[] = [];
  while (entries.length && selected.length < limit) {
    let best = -1,
      bestScore = -Infinity;
    for (let i = 0; i < entries.length; i++) {
      const { asset, month, day } = entries[i];
      if (asset.burstId && bursts.has(asset.burstId)) continue;
      const m = months.get(month) || 0,
        d = days.get(day) || 0;
      const freshFacet = asset.visual!.facets.some((f) => !facets.has(f));
      const score =
        asset.visual!.score +
        (asset.favorite ? 2 : 0) +
        // Variety breaks ties between good memories. It must not let a weaker
        // photo from an empty month beat a much stronger event photograph.
        (m === 0 ? 4 : -Math.min(3, m * 0.5)) +
        (d === 0 ? 3 : -Math.min(6, d * 1.5)) +
        (freshFacet ? 2 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) break;
    const [{ asset, month, day }] = entries.splice(best, 1);
    selected.push(asset);
    months.set(month, (months.get(month) || 0) + 1);
    days.set(day, (days.get(day) || 0) + 1);
    asset.visual!.facets.forEach((f) => facets.add(f));
    if (asset.burstId) bursts.add(asset.burstId);
  }
  return selected;
}
export function selectForRecap(assets: LibraryAsset[], seconds: number) {
  const manual = assets.filter(a => a.manual).slice(0, 180);
  return [...manual, ...rankVisualCandidates(assets.filter(a => !a.manual), Math.max(0, montagePhotoCount(seconds)-manual.length))].sort((a, b) =>
    a.captureTime.localeCompare(b.captureTime),
  );
}

export function captureDay(asset: LibraryAsset) {
  if (asset.captureDay && validDay(asset.captureDay)) return asset.captureDay;
  const date = new Date(asset.captureTime);
  if (!Number.isFinite(+date)) return "";
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
}
export function validDay(value: string) {
  const date = new Date(`${value}T12:00:00Z`);
  return /^2026-\d{2}-\d{2}$/.test(value) && Number.isFinite(+date) && date.toISOString().slice(0,10) === value;
}
export function tripError(trip: RecapTrip, others: RecapTrip[]) {
  if (!trip.title.trim()) return "Give this trip a name.";
  if (!validDay(trip.startDate) || !validDay(trip.endDate)) return "Choose valid dates in 2026.";
  if (trip.endDate < trip.startDate) return "The end date must be on or after the start date.";
  if (others.some(t => t.id !== trip.id && trip.startDate <= t.endDate && trip.endDate >= t.startDate)) return "These dates overlap another trip. Adjust its dates first.";
  return "";
}
function shortDate(day: string) {
  return validDay(day) ? new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined,{month:"short",day:"numeric",timeZone:"UTC"}) : "";
}
export function momentLabel(asset: LibraryAsset, trips: RecapTrip[] = []) {
  const day = captureDay(asset);
  const trip = trips.find(t => day >= t.startDate && day <= t.endDate);
  if (trip) return { stampTitle:trip.title, stampDate:trip.startDate===trip.endDate ? shortDate(trip.startDate) : `${shortDate(trip.startDate)} – ${shortDate(trip.endDate)}`, stampKey:`trip:${trip.id}` };
  return { stampTitle:asset.place || "", stampDate:shortDate(day), stampKey:`${day}:${asset.place || ""}` };
}
export function exportScenes(draft: MobileDraft) {
  return draft.scenes.map(scene => {
    const asset = draft.assets.find(a => a.id===scene.id);
    return {...scene, ...(draft.showMomentLabels !== false && asset ? momentLabel(asset,draft.trips) : {stampTitle:"",stampDate:"",stampKey:""})};
  });
}
export function addToRecap(draft: MobileDraft, additions: LibraryAsset[]): MobileDraft {
  const assets = new Map(draft.assets.map(a=>[a.id,a]));
  const scenes = new Map(draft.scenes.map(s=>[s.id,s]));
  for (const addition of additions) {
    if (scenes.size >= 180 && !scenes.has(addition.id)) break;
    const asset = {...assets.get(addition.id), ...addition, manual:true};
    assets.set(asset.id,asset);
    scenes.set(asset.id,{...(scenes.get(asset.id) || newScene(asset)),manual:true});
  }
  return {...draft, assets:[...assets.values()], scenes:[...scenes.values()].sort((a,b)=>assets.get(a.id)!.captureTime.localeCompare(assets.get(b.id)!.captureTime)), excludedIds:draft.excludedIds?.filter(id=>!scenes.has(id))};
}
export function removeFromRecap(draft: MobileDraft, id: string): MobileDraft {
  return {...draft, scenes:draft.scenes.filter(s=>s.id!==id), excludedIds:[...new Set([...(draft.excludedIds || []),id])]};
}
