/* eslint-disable @next/next/no-img-element -- Bundled Capacitor UI loads local PhotoKit previews without a Next image server. */
/* eslint-disable jsx-a11y/media-has-caption -- Previews play user-supplied music/video; speech transcription is not available. User captions are burned into exported scenes. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  LoaderCircle,
  Pause,
  Play,
  Plus,
  X,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  eligibleAssets,
  rankVisualCandidates,
  selectForRecap,
  selectionVersion,
  captureDay, momentLabel, exportScenes, addToRecap, removeFromRecap, tripError,
  type RecapScene, type RecapTrip,
  newScene,
  type LibraryAsset,
  type MobileDraft,
  type PhotoAccess,
} from "./library";
import { YearHero } from "../../app/year-hero";
import { fileUrl, isNative, native } from "./native";

export function App() {
  const [draft, setDraft] = useState<MobileDraft | null>(null);
  const [access, setAccess] = useState<PhotoAccess>("notDetermined");
  const [dialog, setDialog] = useState<"photos" | "edit" | "about" | "review" | "trips" | null>(
    null,
  );
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState("");
  const [film, setFilm] = useState<{ path: string; duration: number } | null>(
    null,
  );
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{scene:RecapScene; index:number} | null>(null);
  const [tripEdit, setTripEdit] = useState<RecapTrip | null>(null);
  const [tripIssue, setTripIssue] = useState("");
  const audio = useRef<HTMLAudioElement>(null);
  const cancelled = useRef(false);
  const scene =
    draft?.scenes[Math.min(selected, Math.max(0, draft.scenes.length - 1))];
  const asset = draft?.assets.find((item) => item.id === scene?.id);
  useEffect(() => {
    if (!isNative) return;
    let active = true;
    const listener = native.addListener("progress", (value) => {
      if (active) {
        setBusy(value.message);
        setProgress(value.percent);
      }
    });
    const refresh = () => {
      void native
        .authorization()
        .then((result) => {
          if (active) setAccess(result.status);
        })
        .catch(() => undefined);
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", refresh);
      void listener.then((value) => value.remove());
    };
  }, []);
  useEffect(() => {
    if (!isNative || !draft) return;
    const timer = setTimeout(() => {
      void native
        .saveDraft({ draft })
        .catch(() => setNotice("Your draft could not be saved."));
    }, 500);
    return () => clearTimeout(timer);
  }, [draft]);
  function change(patch: Partial<MobileDraft>) {
    setDraft((value) => (value ? { ...value, ...patch } : value));
    setFilm(null);
  }
  function removePhoto(id: string) {
    if (!draft) return;
    const index = draft.scenes.findIndex(s => s.id === id);
    if (index < 0) return;
    setRemoved({scene:draft.scenes[index],index});
    setDraft(removeFromRecap(draft,id)); setFilm(null);
    setSelected(Math.max(0,Math.min(selected-(index<selected ? 1:0),draft.scenes.length-2)));
  }
  function undoRemove() {
    if (!draft || !removed || draft.scenes.length >= 180) return;
    const scenes = draft.scenes.filter(s=>s.id!==removed.scene.id);
    scenes.splice(Math.min(removed.index,scenes.length),0,removed.scene);
    change({scenes,excludedIds:draft.excludedIds?.filter(id=>id!==removed.scene.id)});
    setSelected(Math.min(removed.index,scenes.length-1)); setRemoved(null);
  }
  async function withPlaces(assets: LibraryAsset[]) {
    setBusy("Adding dates & places");
    const result = await native.places({ids:assets.map(a=>a.id)});
    return assets.map(a=>({...a,...result.assets.find(p=>p.id===a.id)}));
  }
  async function addPhotos() {
    if (!draft || busy) return;
    if (!isNative) { setNotice("Add photos from your library in the iPhone app."); return; }
    if (draft.scenes.length >= 180) { setNotice("Remove a photo first. Each recap can hold up to 180 photos and clips."); return; }
    const previousDialog = dialog;
    setDialog(null); cancelled.current=false; setNotice(""); setBusy("Choose photos to add");
    try {
      const result=await native.pickPhotos({limit:180-draft.scenes.length,excludeIds:draft.scenes.map(s=>s.id)});
      const assets=await withPlaces(result.assets);
      if (cancelled.current) return;
      const next=addToRecap(draft,assets); setDraft(next); setFilm(null); setRemoved(null);
      if (assets[0]) setSelected(next.scenes.findIndex(s=>s.id===assets[0].id));
      setNotice([result.skipped ? `${result.skipped} screenshots or items outside 2026 were skipped.` : "",result.failed ? `${result.failed} items could not load. Check photo access in Settings and your iCloud connection.` : ""].filter(Boolean).join(" "));
    } catch(error) { if ((error as {code?:string}).code!=="CANCELLED") fail(error); }
    finally { setBusy(""); setProgress(0); if(previousDialog==="review") setDialog("review"); }
  }
  function startTrip(trip?: RecapTrip) {
    const day=asset ? captureDay(asset) : "2026-01-01";
    setTripEdit(trip || {id:crypto.randomUUID(),title:"",startDate:day,endDate:day}); setTripIssue("");
  }
  function saveTrip(value: RecapTrip | null = tripEdit) {
    if (!draft || !value) return;
    const issue=tripError(value,draft.trips || []);
    if(issue) {setTripIssue(issue);return;}
    change({trips:[...(draft.trips || []).filter(t=>t.id!==value.id),{...value,title:value.title.trim()}].sort((a,b)=>a.startDate.localeCompare(b.startDate))});
    setTripEdit(null);setTripIssue("");
  }
  function fail(error: unknown) {
    if (!cancelled.current)
      setNotice(
        error instanceof Error
          ? error.message
          : "Something went wrong. Please try again.",
      );
  }
  async function connect() {
    if (busy) return;
    if (!isNative) {
      setNotice(
        "Open Kapchagi on your iPhone to connect your photo library.",
      );
      setDialog(null);
      return;
    }
    cancelled.current = false;
    setNotice("");
    setBusy("Reading your library");
    setProgress(0);
    setDialog(null);
    try {
      const permission = await native.requestAuthorization();
      setAccess(permission.status);
      if (
        permission.status !== "authorized" &&
        permission.status !== "limited"
      ) {
        setDialog("photos");
        return;
      }
      const start = new Date(2026, 0, 1),
        end = new Date();
      let offset: number | null = 0;
      const all: LibraryAsset[] = [];
      while (offset !== null) {
        if (cancelled.current) return;
        const page = await native.scan({
          start: start.toISOString(),
          end: end.toISOString(),
          offset,
          limit: 500,
        });
        all.push(...page.assets);
        offset = page.nextOffset;
        setProgress(
          Math.round(((offset ?? page.total) / Math.max(1, page.total)) * 5),
        );
      }
      const eligible = eligibleAssets(all, start, end);
      const analyzed: LibraryAsset[] = [];
      let failed = 0;
      for (let index = 0; index < eligible.length; index += 8) {
        if (cancelled.current) return;
        const result = await native.analyze({
          ids: eligible.slice(index, index + 8).map((item) => item.id),
          completed: index,
          total: eligible.length,
        });
        analyzed.push(...result.assets);
        failed += result.failed;
        setBusy(
          `Reviewed ${Math.min(index + 8, eligible.length).toLocaleString()} of ${eligible.length.toLocaleString()} photos`,
        );
        setProgress(
          5 +
            Math.round(
              (Math.min(index + 8, eligible.length) /
                Math.max(1, eligible.length)) *
                75,
            ),
        );
        if (
          result.failed === Math.min(8, eligible.length - index) &&
          analyzed.length === 0 &&
          failed >= 16
        )
          throw new Error(
            "Photo analysis could not start. Check your connection for iCloud photos and try again.",
          );
      }
      if (eligible.length && !analyzed.length && failed) {
        throw new Error("Your photos could not be analyzed. Check your connection for iCloud photos, then reopen Kapchagi and retry.");
      }
      const filtered = analyzed.filter((item) => !item.visual?.eligible).length;
      const previousDraft = draft;
      const excluded = new Set(previousDraft?.excludedIds ?? []);
      const candidates = rankVisualCandidates(
        analyzed.filter((item) => !excluded.has(item.id) && !previousDraft?.assets.some(a=>a.id===item.id && a.manual)),
        Math.min(analyzed.length, 720),
      );
      const manualIds=previousDraft?.assets.filter(a=>a.manual && !excluded.has(a.id)).map(a=>a.id) || [];
      const manualResult=manualIds.length ? await native.prepare({ids:manualIds,manual:true}) : {assets:[],failed:0};
      let prepared: LibraryAsset[] = [...manualResult.assets];
      failed += manualResult.failed;
      let duplicates = 0;
      for (
        let index = 0;
        index < candidates.length && prepared.length < 180;

      ) {
        if (cancelled.current) return;
        setBusy("Choosing a mix of moments");
        const batch = candidates.slice(
          index,
          index + Math.min(8, 180 - prepared.length),
        );
        index += batch.length;
        const result = await native.prepare({
          ids: batch.map((item) => item.id),
          avoidIds: prepared.map((item) => item.id),
          deduplicate: true,
        });
        prepared.push(
          ...result.assets.map((item) => ({
            ...item,
            visual: batch.find((candidate) => candidate.id === item.id)?.visual,
          })),
        );
        failed += result.failed;
        duplicates += result.duplicates;
        setProgress(
          80 + Math.round((index / Math.max(1, candidates.length)) * 20),
        );
      }
      if (cancelled.current) return;
      if (!prepared.length)
        throw new Error(
          "No strong camera-photo candidates were found. Documents, utility images and ordinary objects are filtered out. You can retry after allowing more photos.",
        );
      prepared.sort((a, b) => a.captureTime.localeCompare(b.captureTime));
      prepared = await withPlaces(prepared);
      if (cancelled.current) return;
      const seconds = previousDraft?.seconds ?? 60;
      const edits = new Map(previousDraft?.scenes.map((item) => [item.id, item]));
      setDraft({
        assets: prepared,
        scenes: selectForRecap(prepared, seconds).map((item) => edits.get(item.id) || newScene(item)),
        excludedIds: previousDraft?.excludedIds,
        seconds,
        portrait: previousDraft?.portrait ?? true,
        musicPath: previousDraft?.musicPath,
        musicName: previousDraft?.musicName ?? "Piano",
        trips: previousDraft?.trips,
        showMomentLabels: previousDraft?.showMomentLabels ?? true,
        latest:
          eligible
            .map((item) => item.captureTime)
            .sort()
            .at(-1) || prepared.at(-1)!.captureTime,
        libraryCount: eligible.length,
        reviewedCount: analyzed.length,
        filteredCount: filtered,
        unavailableCount: failed,
        duplicateCount: duplicates,
        selectionVersion,
      });
      setFilm(null);
      setSelected(0);
      setRemoved(null);
      setNotice(
        [
          permission.status === "limited"
            ? "Only the photos you allowed were considered. Allow Full Access in Settings to include the whole year."
            : "",
          failed
            ? `${failed} files could not be loaded. Connect to the internet and refresh to include photos stored in iCloud.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (error) {
      fail(error);
    } finally {
      setBusy("");
      setProgress(0);
    }
  }
  async function restore() {
    if (!isNative) {
      setNotice("Open Kapchagi on your iPhone to see your saved recap.");
      return;
    }
    cancelled.current = false;
    setBusy("Opening your draft");
    setNotice("");
    try {
      const saved = await native.loadDraft();
      if (!saved.draft) {
        setNotice("No saved recap on this phone yet.");
        return;
      }
      const auto = await native.prepare({ids:saved.draft.assets.filter(a=>!a.manual).map(a=>a.id)});
      const manual = await native.prepare({ids:saved.draft.assets.filter(a=>a.manual).map(a=>a.id),manual:true});
      const result = {assets:await withPlaces([...auto.assets,...manual.assets])};
      const ids = new Set(result.assets.map((item) => item.id));
      const scenes = saved.draft.scenes.filter((item) => ids.has(item.id));
      if (!scenes.length && saved.draft.scenes.length)
        throw new Error("Allow photo access to open this draft.");
      setDraft({
        ...saved.draft,
        assets: result.assets.map((item) => ({
          ...saved.draft!.assets.find(old=>old.id===item.id),
          ...item,
          visual: saved.draft!.assets.find((old) => old.id === item.id)?.visual,
        })),
        scenes,
      });
      setFilm(null);
      setSelected(0);
      setRemoved(null);
      if ((saved.draft.selectionVersion ?? 0) < selectionVersion)
        setNotice(
          "Photo picking has improved. Tap Refresh to choose your highlights again.",
        );
      else if (scenes.length !== saved.draft.scenes.length)
        setNotice(
          "Some photos are no longer available. The rest of your draft is restored.",
        );
    } catch (error) {
      fail(error);
    } finally {
      setBusy("");
    }
  }
  async function render() {
    if (!draft || busy) return;
    if (!isNative) {
      setNotice(
        "Connect your photo library in the iPhone app to create and save your own recap.",
      );
      return;
    }
    audio.current?.pause();
    cancelled.current = false;
    setNotice("");
    setFilm(null);
    setBusy("Creating your recap");
    setProgress(0);
    try {
      const result = await native.render({
        scenes: exportScenes(draft),
        seconds: draft.seconds,
        portrait: draft.portrait,
        musicPath: draft.musicPath,
      });
      if (!cancelled.current) setFilm(result);
    } catch (error) {
      fail(error);
    } finally {
      setBusy("");
    }
  }
  function changeLength(seconds: number) {
    if (!draft) return;
    const edits = new Map(draft.scenes.map((item) => [item.id, item]));
    const available = draft.assets.filter(
      (item) => !draft.excludedIds?.includes(item.id),
    );
    change({
      seconds,
      scenes: selectForRecap(available, seconds).map((item) => edits.get(item.id) || newScene(item)),
    });
    setSelected(0);
  }
  async function chooseMusic() {
    if (!isNative) {
      setNotice("Choose your own song inside the iPhone app.");
      return;
    }
    try {
      const result = await native.chooseMusic();
      audio.current?.pause();
      change({ musicName: result.name, musicPath: result.path });
    } catch (error) {
      if ((error as { code?: string }).code !== "CANCELLED") fail(error);
    }
  }
  async function save() {
    if (!film || saving || savedPath === film.path) return;
    setSaving(true);
    try {
      await native.saveVideo({ path: film.path });
      setSavedPath(film.path);
      setNotice("Saved to Photos.");
    } catch (error) {
      fail(error);
    } finally {
      setSaving(false);
    }
  }
  const denied = access === "denied" || access === "restricted";
  const preview = (item: LibraryAsset) =>
    item.id.startsWith("sample-")
      ? item.previewPath
      : fileUrl(item.previewPath || "");
  return (
    <div className="kapchagi mobile-app">
      <header className="site-header">
        <button
          className="wordmark"
          disabled={!!busy}
          onClick={() => {
            setDraft(null);
            setFilm(null);
            setNotice("");
          }}
          aria-label="Kapchagi home"
        >
          kapchagi
        </button>
        <nav aria-label="Main navigation">
          <button onClick={() => setDialog("about")}>About</button>
          <button disabled={!!busy} onClick={() => void restore()}>
            Open draft
          </button>
        </nav>
      </header>
      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button
            className="icon-button"
            aria-label="Dismiss notice"
            onClick={() => setNotice("")}
          >
            <X size={18} />
          </button>
        </div>
      )}
      <main>
        {!draft ? (
          <section className="home-hero">
            <div className="hero-copy">
              <h1>
                Your 2026,
                <br />
                in photos.
              </h1>
              <p>A scrapbook from your camera roll.</p>
              <div className="hero-actions">
                <button
                  className="button primary"
                  disabled={!!busy}
                  onClick={() => setDialog("photos")}
                >
                  Start your recap
                </button>

              </div>
            </div>
            <YearHero />
          </section>
        ) : (
          <section className="scrapbook">
            <div className="scrapbook-heading">
              <div>
                <h1>Your 2026</h1>
                <p>
                  {draft.scenes.length} photos & clips · {draft.seconds}-second
                  recap
                </p>
              </div>
              <button
                className="underlined"
                disabled={!!busy}
                onClick={() => setDialog("photos")}
              >
                Photos <Plus size={16} />
              </button>
            </div>
            <div className="editor-layout">
              <div className="preview-area">
                <div
                  className={`scrapbook-preview ${draft.portrait ? "portrait" : ""}`}
                >
                  {film ? (
                    <video
                      className="finished-film"
                      controls
                      playsInline
                      src={fileUrl(film.path)}
                      aria-label="Your finished recap"
                    />
                  ) : asset && scene ? (
                    <button
                      className="preview-edit"
                      disabled={!!busy}
                      onClick={() => setDialog("edit")}
                      aria-label="Edit this highlight"
                    >
                      <img
                        src={preview(asset)}
                        alt={asset.name}
                        style={{
                          objectPosition: `${scene.cropX}% ${scene.cropY}%`,
                        }}
                      />
                      {scene.caption && (
                        <span className="photo-caption">{scene.caption}</span>
                      )}
                      {draft.showMomentLabels !== false && (
                        <span className="moment-stamp">
                          {momentLabel(asset,draft.trips).stampTitle && <strong>{momentLabel(asset,draft.trips).stampTitle}</strong>}
                          <span>{momentLabel(asset,draft.trips).stampDate}</span>
                        </span>
                      )}
                      {asset.kind === "video" && (
                        <span className="clip-label">Video</span>
                      )}
                    </button>
                  ) : (
                    <p>No photos yet. Add the moments you want to keep.</p>
                  )}
                </div>
                <div className="preview-meta">
                  <span>
                    {film
                      ? `${Math.round(film.duration)} seconds`
                      : asset
                        ? new Date(asset.captureTime).toLocaleDateString(
                            undefined,
                            { month: "short", day: "numeric" },
                          )
                        : ""}
                  </span>
                  <span>{film ? "Ready to save" : "Tap to edit"}</span>
                </div>
                <div className="photo-controls" aria-label="Photo controls">
                  <button className="underlined" disabled={!!busy} onClick={()=>setDialog("review")}>Review photos</button>
                  <button className="underlined" disabled={!!busy} onClick={()=>void addPhotos()}><Plus size={18} aria-hidden="true" /> Add photos</button>
                  <button className="underlined" disabled={!!busy || !scene} onClick={()=>scene && removePhoto(scene.id)}><Trash2 size={18} aria-hidden="true" /> Remove</button>
                </div>
                {removed && <div className="undo-row" role="status">Removed from recap. <button className="underlined" disabled={!!busy || draft.scenes.length>=180} onClick={undoRemove}><Undo2 size={16} aria-hidden="true" /> Undo</button></div>}
                <div className="photo-strip" aria-label="Highlights">
                  {draft.scenes.map((item, index) => {
                    const photo = draft.assets.find(
                      (value) => value.id === item.id,
                    );
                    return photo ? (
                      <button
                        key={item.id}
                        aria-label={`Highlight ${index + 1}`}
                        aria-pressed={index === selected}
                        disabled={!!busy}
                        onClick={() => {
                          setSelected(index);
                          setFilm(null);
                        }}
                      >
                        <img src={preview(photo)} alt="" loading="lazy" />
                        <span>{index + 1}</span>
                      </button>
                    ) : null;
                  })}
                </div>
              </div>
              <aside className="recap-options" aria-label="Recap options">
                <div className="option-block">
                  <div className="option-label"><h2>Dates & places</h2><button className="underlined" disabled={!!busy} onClick={()=>{setTripEdit(null);setDialog("trips");}}>Edit trips</button></div>
                  <label className="checkbox"><input type="checkbox" checked={draft.showMomentLabels !== false} onChange={e=>change({showMomentLabels:e.target.checked})} disabled={!!busy}/> Show in video</label>
                </div>
                <div className="option-block">
                  <div className="option-label">
                    <h2>Photos</h2>
                    <button
                      className="underlined"
                      disabled={!!busy}
                      onClick={() => void connect()}
                    >
                      Refresh
                    </button>
                  </div>
                  <p className="date-range">
                    Jan 1, 2026 —{" "}
                    {new Date(draft.latest).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    })}
                  </p>
                  <details className="photo-details">
                    <summary>
                      {(
                        draft.reviewedCount ?? draft.libraryCount
                      ).toLocaleString()}{" "}
                      photos & clips{" "}
                      {draft.reviewedCount == null ? "found" : "reviewed"}{" "}
                      <ChevronDown size={15} />
                    </summary>
                    <p>
                      {draft.scenes.length} chosen for this recap{draft.scenes.some(s=>s.manual) ? `, including ${draft.scenes.filter(s=>s.manual).length} added by you` : ""}. People,
                      places and occasions are balanced across the year.
                      Documents, utility images and ordinary objects are
                      filtered out.
                      {draft.duplicateCount
                        ? ` ${draft.duplicateCount} similar shots skipped.`
                        : ""}
                      {draft.filteredCount
                        ? ` ${draft.filteredCount} images filtered by visual review.`
                        : ""}
                      {draft.unavailableCount
                        ? ` ${draft.unavailableCount} files unavailable.`
                        : ""}{" "}
                      Automatic picks require camera metadata. Photos you add
                      yourself bypass visual review. Screenshots are skipped.
                    </p>
                  </details>
                </div>
                <div className="option-block">
                  <div className="option-label">
                    <h2>Music</h2>
                    <button
                      className="underlined"
                      disabled={!!busy}
                      onClick={() => void chooseMusic()}
                    >
                      Change
                    </button>
                  </div>
                  <div className="song-row">
                    <button
                      className="icon-button song-play"
                      disabled={!!busy}
                      aria-label={playing ? "Pause music" : "Play music"}
                      onClick={() => {
                        if (playing) audio.current?.pause();
                        else
                          void audio.current
                            ?.play()
                            .catch(() =>
                              setNotice(
                                "This song could not be played. Choose another file.",
                              ),
                            );
                      }}
                    >
                      {playing ? <Pause size={18} /> : <Play size={18} />}
                    </button>
                    <div>
                      <span>{draft.musicName}</span>
                      <small>
                        {draft.musicPath
                          ? "Your song"
                          : "Included instrumental"}
                      </small>
                    </div>
                  </div>
                  {draft.musicPath && (
                    <button
                      className="reset-song"
                      disabled={!!busy}
                      onClick={() =>
                        change({ musicPath: undefined, musicName: "Piano" })
                      }
                    >
                      Use included music
                    </button>
                  )}
                </div>
                <div className="option-block">
                  <h2>Length</h2>
                  <div className="choice-group" aria-label="Recap length">
                    {[30, 60, 90].map((value) => (
                      <button
                        key={value}
                        disabled={!!busy}
                        aria-pressed={draft.seconds === value}
                        onClick={() => changeLength(value)}
                      >
                        {value} sec
                      </button>
                    ))}
                  </div>
                </div>
                <div className="option-block">
                  <h2>Format</h2>
                  <div className="choice-group" aria-label="Video format">
                    <button
                      disabled={!!busy}
                      aria-pressed={!draft.portrait}
                      onClick={() => change({ portrait: false })}
                    >
                      <span className="ratio-icon wide" />
                      Wide
                    </button>
                    <button
                      disabled={!!busy}
                      aria-pressed={draft.portrait}
                      onClick={() => change({ portrait: true })}
                    >
                      <span className="ratio-icon tall" />
                      Tall
                    </button>
                  </div>
                </div>
                <div className="create-actions">
                  {film ? (
                    <>
                      <button
                        className="button primary"
                        disabled={saving || savedPath === film.path}
                        onClick={() => void save()}
                      >
                        {saving
                          ? "Saving…"
                          : savedPath === film.path
                            ? "Saved to Photos"
                            : "Save to Photos"}
                      </button>
                      <button
                        className="underlined"
                        onClick={() =>
                          void native
                            .shareVideo({ path: film.path })
                            .catch(fail)
                        }
                      >
                        Share video
                      </button>
                    </>
                  ) : (
                    <button
                      className="button primary"
                      disabled={!!busy || !draft.scenes.length}
                      onClick={() => void render()}
                    >
                      Generate recap
                    </button>
                  )}
                  <p>Created on your phone.</p>
                </div>
              </aside>
            </div>
          </section>
        )}
      </main>
      <footer className="site-footer">
        <span>kapchagi © 2026</span>
      </footer>
      {busy && (
        <div className="mobile-progress" role="status" aria-live="polite">
          <LoaderCircle className="spin" size={22} />
          <p>
            {busy}
            <span>{progress}%</span>
          </p>
          <progress value={progress} max={100} />
          <button
            className="underlined"
            onClick={() => {
              cancelled.current = true;
              void native.cancel();
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {dialog === "photos" && (
        <Modal title="Your photos" close={() => setDialog(null)}>
          <p>January 1, 2026 to your latest photo.</p>
          <p className="small-note">
            We’ll review your photos and choose a mix of people, places and
            moments.
          </p>
          {access === "limited" && (
            <p className="inline-notice">
              Only selected photos are available. Choose Full Access in Settings
              to include the whole year.
            </p>
          )}
          {denied ? (
            <>
              <p className="inline-notice">
                Photo access is off. You can enable it in Settings.
              </p>
              <button
                className="button primary"
                onClick={() => void native.openSettings()}
              >
                Open Settings
              </button>
            </>
          ) : (
            <button className="button primary" onClick={() => void connect()}>
              {access === "authorized" ? "Find my highlights" : "Continue"}
            </button>
          )}
          {access === "limited" && (
            <button
              className="underlined"
              onClick={() => void native.openSettings()}
            >
              Open Settings
            </button>
          )}
          <p className="small-note">
            Photos are analyzed on your phone. Keep Kapchagi open while it
            reviews your library.
          </p>
        </Modal>
      )}
      {dialog === "about" && (
        <Modal title="Kapchagi" close={() => setDialog(null)}>
          <p>Kapchagi uses AI to pick out highlights from your photos and turn them into a yearbook-style video keepsake.</p>
          <p>Choose the moments and music you love, make it your own, and look back on your year.</p>
        </Modal>
      )}
      {dialog === "review" && draft && (
        <Modal title="Your photos" close={()=>setDialog(null)}>
          <p className="small-note">{draft.scenes.length} photos & clips. Removing one here keeps it in your photo library.</p>
          <button className="underlined" onClick={()=>void addPhotos()}><Plus size={18} aria-hidden="true"/> Add photos</button>
          {removed && <div className="undo-row" role="status">Removed. <button className="underlined" onClick={undoRemove} disabled={draft.scenes.length>=180}>Undo</button></div>}
          {!draft.scenes.length && <p>No photos yet. Add the moments you want to keep.</p>}
          <div className="review-grid">
            {draft.scenes.map((item,index)=>{
              const photo=draft.assets.find(a=>a.id===item.id);
              if(!photo) return null;
              const label=momentLabel(photo,draft.trips);
              return <article className="review-photo" key={item.id}>
                <button className="review-image" aria-label={`Edit photo ${index+1}, ${label.stampTitle} ${label.stampDate}`} onClick={()=>{setSelected(index);setDialog("edit");}}><img src={preview(photo)} alt="" loading="lazy"/></button>
                <p>{label.stampTitle || label.stampDate}{photo.manual && <span>Added by you</span>}</p>
                {label.stampTitle && <small>{label.stampDate}</small>}
                <button className="underlined" aria-label={`Remove photo ${index+1} from recap`} onClick={()=>removePhoto(item.id)}><Trash2 size={16} aria-hidden="true"/> Remove</button>
              </article>;
            })}
          </div>
        </Modal>
      )}
      {dialog === "trips" && draft && (
        <Modal title="Dates & places" close={()=>setDialog(null)}>
          <p className="small-note">Photo dates appear automatically. Place names use saved photo locations. Add a trip to label all photos in its date range.</p>
          {(draft.trips || []).map(trip=><div className="trip-row" key={trip.id}><button className="trip-edit" onClick={()=>startTrip(trip)}><strong>{trip.title}</strong><span>{trip.startDate} — {trip.endDate}</span></button><button className="icon-button" aria-label={`Remove trip label ${trip.title}`} onClick={()=>{change({trips:draft.trips?.filter(t=>t.id!==trip.id)});if(tripEdit?.id===trip.id)setTripEdit(null);}}><Trash2 size={18}/></button></div>)}
          {tripEdit ? <form onSubmit={e=>{e.preventDefault();const fields=new FormData(e.currentTarget);saveTrip({...tripEdit,title:String(fields.get("title") || ""),startDate:String(fields.get("startDate") || ""),endDate:String(fields.get("endDate") || "")});}}>
            <label className="field-label" htmlFor="trip-title">Trip or event</label>
            <input name="title" id="trip-title" maxLength={48} placeholder="Oregon" value={tripEdit.title} onChange={e=>setTripEdit({...tripEdit,title:e.target.value})} aria-describedby={tripIssue ? "trip-issue":undefined}/>
            <div className="trip-dates"><label>From<input name="startDate" type="date" aria-label="Trip start date" min="2026-01-01" max="2026-12-31" value={tripEdit.startDate} onInput={e=>setTripEdit({...tripEdit,startDate:e.currentTarget.value})} onChange={e=>setTripEdit({...tripEdit,startDate:e.target.value})}/></label><label>To<input name="endDate" type="date" aria-label="Trip end date" min="2026-01-01" max="2026-12-31" value={tripEdit.endDate} onInput={e=>setTripEdit({...tripEdit,endDate:e.currentTarget.value})} onChange={e=>setTripEdit({...tripEdit,endDate:e.target.value})}/></label></div>
            {tripIssue && <p id="trip-issue" role="alert" className="inline-notice">{tripIssue}</p>}
            <div className="edit-actions"><button className="underlined" type="button" onClick={()=>setTripEdit(null)}>Cancel</button><button className="button primary" type="submit">Save trip</button></div>
          </form> : <button className="underlined" onClick={()=>startTrip()}><Plus size={18} aria-hidden="true"/> Add trip or event</button>}
        </Modal>
      )}
      {dialog === "edit" && draft && scene && asset && (
        <Modal title="Edit highlight" close={() => setDialog(null)}>
          <div className="edit-photo">
            <img src={preview(asset)} alt={asset.name} />
          </div>
          <p className="small-note">{[momentLabel(asset,draft.trips).stampTitle,momentLabel(asset,draft.trips).stampDate].filter(Boolean).join(" · ")}{asset.manual ? " · Added by you" : ""}</p>
          {!!asset.visual?.facets.length && (
            <p className="small-note">
              Chosen for: {asset.visual.facets.slice(0, 3).join(" · ")}.
            </p>
          )}
          <label className="field-label" htmlFor="caption">
            Caption <span>optional</span>
          </label>
          <input
            id="caption"
            maxLength={56}
            value={scene.caption}
            onChange={(event) =>
              change({
                scenes: draft.scenes.map((item) =>
                  item.id === scene.id
                    ? { ...item, caption: event.target.value }
                    : item,
                ),
              })
            }
          />
          <label className="field-label" htmlFor="crop">
            Crop position
          </label>
          <input
            id="crop"
            type="range"
            min={0}
            max={100}
            value={scene.cropX}
            onChange={(event) =>
              change({
                scenes: draft.scenes.map((item) =>
                  item.id === scene.id
                    ? { ...item, cropX: Number(event.target.value) }
                    : item,
                ),
              })
            }
          />
          {asset.kind === "video" && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={scene.originalAudio}
                onChange={(event) =>
                  change({
                    scenes: draft.scenes.map((item) =>
                      item.id === scene.id
                        ? { ...item, originalAudio: event.target.checked }
                        : item,
                    ),
                  })
                }
              />
              Keep the clip’s sound
            </label>
          )}
          <div className="edit-actions">
            <button
              className="underlined"
              onClick={() => {
                removePhoto(scene.id);
                setDialog("review");
              }}
            >
              <Trash2 size={16} aria-hidden="true"/> Remove
            </button>
            <button className="button primary" onClick={() => setDialog("review")}>
              Done <Check size={16} />
            </button>
          </div>
        </Modal>
      )}
      <audio
        ref={audio}
        src={draft?.musicPath ? fileUrl(draft.musicPath) : "/audio/piano.mp3"}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
    </div>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    element?.showModal();
    return () => {
      element?.close();
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <button
        className="modal-close icon-button"
        aria-label="Close dialog"
        onClick={close}
      >
        <X size={22} />
      </button>
      <h2>{title}</h2>
      {children}
    </dialog>
  );
}
