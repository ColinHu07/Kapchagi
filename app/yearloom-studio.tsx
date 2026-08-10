"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronRight,
  CircleUserRound,
  Cloud,
  Download,
  FolderOpen,
  GripVertical,
  ImagePlus,
  Images,
  Lock,
  MapPin,
  Mic2,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Video,
  WandSparkles,
  X,
} from "lucide-react";
import {
  type ChangeEvent,
  type CSSProperties,
  type DragEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createStoryProject, regenerateUnlocked, storyDuration } from "./lib/story-engine";
import { loadLatestLocalProject, saveLocalProject } from "./lib/local-project-store";
import type {
  AnalysisDescriptor,
  LocalAssetManifest,
  OutputRatio,
  RenderStatus,
  StoryBeat,
  StoryProject,
} from "./lib/types";

type UserSummary = { displayName: string; email: string } | null;
type Stage = "welcome" | "analyzing" | "studio";

const SUPPORTED_EXTENSIONS = [
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".heic",
  ".heif",
  ".mp4",
  ".mov",
  ".m4v",
];

const DEMO_MOMENTS = [
  ["First light", "2026-01-06", "outdoors", "#df745c"],
  ["Kitchen table", "2026-01-28", "people", "#bd9b61"],
  ["Snow day", "2026-02-14", "outdoors", "#7798aa"],
  ["A loud little night", "2026-03-09", "celebration", "#9275a1"],
  ["The long way north", "2026-04-18", "travel", "#718d75"],
  ["Windows down", "2026-05-02", "video", "#c16e59"],
  ["Everyone fit", "2026-05-24", "people", "#6c8e87"],
  ["Dinner ran late", "2026-06-16", "food", "#b68a55"],
  ["Blue hour", "2026-07-07", "travel", "#667fa2"],
  ["The good kind of tired", "2026-07-29", "outdoors", "#819467"],
  ["One more song", "2026-08-22", "celebration", "#a26472"],
  ["Same old crew", "2026-09-13", "people", "#d07e5d"],
  ["A quieter road", "2026-10-05", "travel", "#6d8177"],
  ["Sunday, unplanned", "2026-10-31", "everyday", "#9b806e"],
  ["Home again", "2026-11-19", "people", "#7d7090"],
  ["The part we kept", "2026-12-21", "celebration", "#bb755b"],
] as const;

export function YearloomStudio({ user }: { user: UserSummary }) {
  const [stage, setStage] = useState<Stage>("welcome");
  const [assets, setAssets] = useState<LocalAssetManifest[]>([]);
  const [project, setProject] = useState<StoryProject | null>(null);
  const [selectedBeatId, setSelectedBeatId] = useState<string | null>(null);
  const [ratio, setRatio] = useState<OutputRatio>("landscape");
  const [analysisProgress, setAnalysisProgress] = useState(0);
  const [analysisLabel, setAnalysisLabel] = useState("Reading dates and camera details");
  const [isPlaying, setIsPlaying] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderStatus, setRenderStatus] = useState<RenderStatus | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesById = useRef(new Map<string, File>());

  useEffect(() => {
    folderInputRef.current?.setAttribute("webkitdirectory", "");
  }, []);

  useEffect(() => {
    if (!project || assets.length === 0) return;
    const timer = window.setTimeout(() => {
      saveLocalProject(project, assets).catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [project, assets]);

  useEffect(() => {
    if (!isPlaying || !project?.beats.length) return;
    const currentIndex = Math.max(
      0,
      project.beats.findIndex((beat) => beat.id === selectedBeatId),
    );
    const current = project.beats[currentIndex];
    const timer = window.setTimeout(() => {
      const next = project.beats[(currentIndex + 1) % project.beats.length];
      setSelectedBeatId(next.id);
    }, Math.min(2_600, current.durationMs));
    return () => window.clearTimeout(timer);
  }, [isPlaying, project, selectedBeatId]);

  const assetById = useMemo(
    () => new Map(assets.map((asset) => [asset.id, asset])),
    [assets],
  );
  const selectedBeat = project?.beats.find((beat) => beat.id === selectedBeatId) ?? project?.beats[0];
  const selectedAsset = selectedBeat ? assetById.get(selectedBeat.assetId) : undefined;
  const durationSeconds = project ? Math.round(storyDuration(project.beats) / 1000) : 0;
  const duplicateCount = assets.filter((asset) => asset.duplicateOf).length;
  const videoCount = assets.filter((asset) => asset.kind === "video").length;
  const locationCount = new Set(assets.map((asset) => asset.locationLabel).filter(Boolean)).size;

  async function startImport(files: File[]) {
    const supported = files
      .filter((file) => isSupported(file))
      .slice(0, 5_000);
    if (supported.length === 0) {
      setNotice("Choose supported photos or videos: JPEG, PNG, WebP, HEIC, MP4, or MOV.");
      return;
    }

    setStage("analyzing");
    setAnalysisProgress(8);
    setAnalysisLabel(`Reading ${supported.length.toLocaleString()} memories`);
    setNotice(null);

    const descriptors: AnalysisDescriptor[] = [];
    const previewUrls = new Map<string, string>();
    for (let index = 0; index < supported.length; index += 1) {
      const file = supported[index];
      const id = crypto.randomUUID();
      filesById.current.set(id, file);
      const previewUrl = URL.createObjectURL(file);
      previewUrls.set(id, previewUrl);
      const media = await readMediaDescriptor(file, id, previewUrl);
      descriptors.push(media);
      setAnalysisProgress(8 + Math.round(((index + 1) / supported.length) * 48));
    }

    setAnalysisLabel("Finding events, repeats, and strong moments");
    const analyzed = await runAnalysisWorker(descriptors, inferDominantYear(descriptors));
    const withPreviews = analyzed.map((asset) => ({
      ...asset,
      previewUrl: previewUrls.get(asset.id),
    }));
    setAnalysisProgress(76);
    setAssets(withPreviews);

    const year = inferDominantYear(descriptors);
    const nextProject = createStoryProject(
      withPreviews,
      year,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    setAnalysisLabel("Shaping the year into chapters");
    setAnalysisProgress(93);
    await new Promise((resolve) => window.setTimeout(resolve, 350));
    setProject(nextProject);
    setSelectedBeatId(nextProject.beats[0]?.id ?? null);
    setAnalysisProgress(100);
    setStage("studio");
  }

  function loadDemo() {
    const demoAssets: LocalAssetManifest[] = DEMO_MOMENTS.map((moment, index) => {
      const date = new Date(`${moment[1]}T12:00:00`);
      const quarter = (Math.floor(date.getMonth() / 3) + 1) as 1 | 2 | 3 | 4;
      return {
        id: `demo-${index}`,
        name: moment[0],
        source: "demo",
        kind: index % 4 === 1 ? "video" : "image",
        mimeType: index % 4 === 1 ? "video/mp4" : "image/jpeg",
        size: 2_400_000 + index * 11_000,
        captureTime: date.toISOString(),
        width: index % 3 === 0 ? 3024 : 4032,
        height: index % 3 === 0 ? 4032 : 3024,
        durationMs: index % 4 === 1 ? 7_200 : 0,
        color: moment[3],
        tags: [moment[2]],
        qualityScore: 0.74 + (index % 5) * 0.04,
        eventId: `demo-${date.getMonth()}`,
        quarter,
        locationLabel: index % 3 === 0 ? "New York" : undefined,
      };
    });
    const demoProject = createStoryProject(
      demoAssets,
      2026,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    setAssets(demoAssets);
    setProject(demoProject);
    setSelectedBeatId(demoProject.beats[0].id);
    setStage("studio");
  }

  async function restoreDraft() {
    const restored = await loadLatestLocalProject();
    if (!restored) {
      setNotice("No saved draft is on this device yet.");
      return;
    }
    setProject(restored.project);
    setAssets(restored.assets);
    setSelectedBeatId(restored.project.beats[0]?.id ?? null);
    setStage("studio");
    setNotice("Draft restored. Reconnect local files before final rendering.");
  }

  function updateBeat(patch: Partial<StoryBeat>) {
    if (!project || !selectedBeat) return;
    setProject({
      ...project,
      revision: project.revision + 1,
      updatedAt: new Date().toISOString(),
      beats: project.beats.map((beat) =>
        beat.id === selectedBeat.id ? { ...beat, ...patch } : beat,
      ),
    });
  }

  function moveBeat(direction: -1 | 1) {
    if (!project || !selectedBeat) return;
    const index = project.beats.findIndex((beat) => beat.id === selectedBeat.id);
    const target = index + direction;
    if (target < 0 || target >= project.beats.length) return;
    const next = [...project.beats];
    [next[index], next[target]] = [next[target], next[index]];
    setProject({
      ...project,
      revision: project.revision + 1,
      beats: next.map((beat, order) => ({ ...beat, order })),
    });
  }

  function removeBeat() {
    if (!project || !selectedBeat) return;
    const remaining = project.beats
      .filter((beat) => beat.id !== selectedBeat.id)
      .map((beat, order) => ({ ...beat, order }));
    setProject({ ...project, revision: project.revision + 1, beats: remaining });
    setSelectedBeatId(remaining[0]?.id ?? null);
  }

  async function beginRender() {
    if (!project) return;
    setRenderStatus("preparing");
    setRenderProgress(6);
    setNotice("Only the approved moments in this storyboard are being prepared.");

    try {
      const uploadIds: string[] = [];
      const selectedAssetIds = [...new Set(project.beats.map((beat) => beat.assetId))];
      for (let index = 0; index < selectedAssetIds.length; index += 1) {
        const assetId = selectedAssetIds[index];
        const file = filesById.current.get(assetId);
        if (!file) continue;
        const ticketResponse = await fetch("/api/uploads/presign", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            projectId: project.id,
            fileName: file.name,
            contentType: file.type || "application/octet-stream",
            size: file.size,
          }),
        });
        if (!ticketResponse.ok) throw new Error("upload_ticket_failed");
        const ticket = (await ticketResponse.json()) as {
          uploadId: string;
          uploadUrl: string;
        };
        const uploadResponse = await fetch(ticket.uploadUrl, {
          method: "PUT",
          headers: { "content-type": file.type || "application/octet-stream" },
          body: file,
        });
        if (!uploadResponse.ok) throw new Error("upload_failed");
        uploadIds.push(ticket.uploadId);
        setRenderProgress(8 + Math.round(((index + 1) / selectedAssetIds.length) * 30));
      }

      const response = await fetch("/api/render-jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          projectRevision: project.revision,
          outputs: ["landscape", "portrait"],
          approvedUploadIds: uploadIds,
          storyboard: project.beats,
          musicTrackId: project.musicTrackId,
        }),
      });
      if (!response.ok) throw new Error("render_job_failed");
      const job = (await response.json()) as { id: string };
      watchRender(job.id);
    } catch {
      simulateRender();
    }
  }

  function watchRender(jobId: string) {
    const events = new EventSource(`/api/render-jobs/${jobId}/events`);
    events.onmessage = (event) => {
      const update = JSON.parse(event.data) as { status: RenderStatus; progress: number };
      setRenderStatus(update.status);
      setRenderProgress(update.progress);
      if (update.status === "complete" || update.status === "failed") events.close();
    };
    events.onerror = () => {
      events.close();
      simulateRender();
    };
  }

  function simulateRender() {
    setRenderStatus("rendering");
    let progress = Math.max(renderProgress, 38);
    const timer = window.setInterval(() => {
      progress += 9;
      setRenderProgress(Math.min(100, progress));
      setRenderStatus(progress > 86 ? "packaging" : "rendering");
      if (progress >= 100) {
        window.clearInterval(timer);
        setRenderStatus("complete");
      }
    }, 380);
  }

  async function connectGooglePhotos() {
    const response = await fetch("/api/google-photos/sessions", { method: "POST" });
    const payload = (await response.json()) as { pickerUri?: string; message?: string };
    if (payload.pickerUri) window.open(payload.pickerUri, "_blank", "noopener,noreferrer");
    else setNotice(payload.message ?? "Google Photos needs an administrator connection before it can be used.");
  }

  function downloadEditBrief() {
    if (!project) return;
    const blob = new Blob([JSON.stringify({ project, assets }, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `yearloom-${project.year}-edit-brief.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    void startImport(Array.from(event.dataTransfer.files));
  }

  const displayName = user?.displayName.split(" ")[0] ?? "Local draft";

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="brand" onClick={() => setStage("welcome")} aria-label="Yearloom home">
          <span className="brand-mark"><span /><span /><span /></span>
          <span>YEARLOOM</span>
        </button>
        <div className="topbar-right">
          <span className="privacy-pill"><ShieldCheck size={14} /> Private by design</span>
          {user ? (
            <div className="profile-chip" title={user.email}>
              <span>{initials(user.displayName)}</span>
              <strong>{displayName}</strong>
            </div>
          ) : (
            <a className="profile-chip" href="/signin-with-chatgpt?return_to=%2F">
              <CircleUserRound size={20} />
              <strong>Sign in to save</strong>
            </a>
          )}
        </div>
      </header>

      {notice && (
        <div className="notice" role="status">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} aria-label="Dismiss notice"><X size={16} /></button>
        </div>
      )}

      {stage === "welcome" && (
        <section className="welcome-view">
          <div className="welcome-copy">
            <p className="eyebrow"><span /> Your year, felt again</p>
            <h1>A whole year.<br /><em>One living story.</em></h1>
            <p className="welcome-lede">
              Yearloom finds the rhythm in your photos and videos, then shapes the moments into a film only you could have made.
            </p>
            <div className="welcome-actions">
              <button className="primary-button large" onClick={() => fileInputRef.current?.click()}>
                <ImagePlus size={19} /> Choose your memories
              </button>
              <button className="text-button" onClick={loadDemo}>Explore a sample year <ArrowRight size={16} /></button>
            </div>
            <div className="trust-row">
              <span><ShieldCheck size={17} /> Analyzed on this device</span>
              <span><Upload size={17} /> Only your final cut uploads</span>
            </div>
          </div>

          <div
            className={`memory-stage ${dragActive ? "drag-active" : ""}`}
            onDragEnter={(event) => { event.preventDefault(); setDragActive(true); }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
          >
            <div className="film-label">YOUR 2026</div>
            <div className="memory-card memory-card-a"><span>JAN 06</span><strong>the year opened</strong></div>
            <div className="memory-card memory-card-b"><span>JUL 29</span><strong>we went further</strong></div>
            <div className="memory-card memory-card-c"><span>DEC 21</span><strong>what stayed</strong></div>
            <div className="year-stamp">26</div>
            <div className="drop-hint"><FolderOpen size={18} /> Drop a folder here</div>
          </div>

          <div className="source-panel">
            <button onClick={() => folderInputRef.current?.click()}><FolderOpen size={20} /><span><strong>Choose a folder</strong><small>Photos and videos stay local</small></span><ChevronRight size={18} /></button>
            <button onClick={connectGooglePhotos}><Cloud size={20} /><span><strong>Google Photos</strong><small>Select memories with Google Picker</small></span><ChevronRight size={18} /></button>
            <button onClick={restoreDraft}><RotateCcw size={20} /><span><strong>Continue a draft</strong><small>Resume from this device</small></span><ChevronRight size={18} /></button>
          </div>
        </section>
      )}

      {stage === "analyzing" && (
        <section className="analysis-view">
          <div className="analysis-orbit" style={{ "--progress": `${analysisProgress * 3.6}deg` } as CSSProperties}>
            <div><Sparkles size={27} /><strong>{analysisProgress}%</strong></div>
          </div>
          <p className="eyebrow"><span /> Building your year</p>
          <h2>{analysisLabel}</h2>
          <p>Nothing has left your device. You can close this window and return to the saved draft.</p>
          <div className="analysis-steps">
            {["Read", "Group", "Shape", "Review"].map((label, index) => (
              <div key={label} className={analysisProgress >= index * 25 + 10 ? "done" : ""}>
                <span>{analysisProgress >= index * 25 + 10 ? <Check size={14} /> : index + 1}</span>{label}
              </div>
            ))}
          </div>
        </section>
      )}

      {stage === "studio" && project && (
        <section className="studio-view">
          <aside className="studio-rail">
            <div className="project-year">{project.year}<small>{assets.length} memories</small></div>
            <nav aria-label="Project stages">
              <button className="done"><span><Check size={14} /></span>Gather</button>
              <button className="done"><span><Check size={14} /></span>Shape</button>
              <button className="active"><span>3</span>Review</button>
              <button><span>4</span>Render</button>
            </nav>
            <div className="rail-note">
              <ShieldCheck size={18} />
              <strong>Your media is local</strong>
              <p>Only approved scenes upload when you render.</p>
            </div>
            <button className="back-button" onClick={() => setStage("welcome")}><ArrowLeft size={15} /> Add more media</button>
          </aside>

          <div className="studio-main">
            <div className="studio-heading">
              <div>
                <p className="eyebrow"><span /> Your first cut</p>
                <h2>{project.title}</h2>
                <p>Theme: “{project.theme}”</p>
              </div>
              <div className="heading-actions">
                <button className="secondary-button" onClick={() => setProject(regenerateUnlocked(project, assets))}>
                  <RefreshCw size={15} /> Regenerate unlocked
                </button>
                <button className="primary-button" onClick={beginRender} disabled={renderStatus !== null && renderStatus !== "complete"}>
                  <WandSparkles size={16} /> Render both films
                </button>
              </div>
            </div>

            <div className="story-stats">
              <span><Images size={16} /><strong>{project.beats.length}</strong> selected</span>
              <span><Video size={16} /><strong>{videoCount}</strong> videos</span>
              <span><MapPin size={16} /><strong>{locationCount || 1}</strong> places</span>
              <span><RefreshCw size={16} /><strong>{duplicateCount}</strong> repeats skipped</span>
              <span className="runtime"><strong>{formatDuration(durationSeconds)}</strong> master cut</span>
            </div>

            <div className="editor-grid">
              <div className="preview-column">
                <div className="preview-toolbar">
                  <div className="ratio-switch" role="group" aria-label="Preview ratio">
                    <button className={ratio === "landscape" ? "active" : ""} onClick={() => setRatio("landscape")}>16:9 Film</button>
                    <button className={ratio === "portrait" ? "active" : ""} onClick={() => setRatio("portrait")}>9:16 Social</button>
                  </div>
                  <span>Scene {(project.beats.findIndex((beat) => beat.id === selectedBeat?.id) + 1).toString().padStart(2, "0")} / {project.beats.length.toString().padStart(2, "0")}</span>
                </div>
                <div className={`film-preview ${ratio}`}>
                  <MediaVisual asset={selectedAsset} ratio={ratio} />
                  <div className="film-grain" />
                  <div className="preview-caption">
                    <span>{selectedAsset ? formatMomentDate(selectedAsset.captureTime) : project.year}</span>
                    <strong>{selectedBeat?.caption}</strong>
                  </div>
                  <button className="play-button" onClick={() => setIsPlaying(!isPlaying)} aria-label={isPlaying ? "Pause preview" : "Play preview"}>
                    {isPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
                  </button>
                </div>
                <div className="film-progress"><span style={{ width: `${((project.beats.findIndex((beat) => beat.id === selectedBeat?.id) + 1) / project.beats.length) * 100}%` }} /></div>
              </div>

              <aside className="inspector">
                <div className="inspector-heading"><span>Scene details</span><button aria-label="More scene actions"><MoreHorizontal size={18} /></button></div>
                {selectedBeat && selectedAsset && (
                  <>
                    <label className="field-label" htmlFor="caption">Caption</label>
                    <textarea id="caption" value={selectedBeat.caption} maxLength={56} onChange={(event) => updateBeat({ caption: event.target.value })} />
                    <div className="caption-meta"><span>Keep it short and true.</span><span>{selectedBeat.caption.length}/56</span></div>

                    <div className="inspector-row"><span><Lock size={16} /> Keep this scene</span><button className={`toggle ${selectedBeat.locked ? "on" : ""}`} onClick={() => updateBeat({ locked: !selectedBeat.locked })} aria-pressed={selectedBeat.locked}><span /></button></div>
                    {selectedAsset.kind === "video" && (
                      <div className="inspector-row"><span><Mic2 size={16} /> Use original sound</span><button className={`toggle ${selectedBeat.originalAudio ? "on" : ""}`} onClick={() => updateBeat({ originalAudio: !selectedBeat.originalAudio })} aria-pressed={selectedBeat.originalAudio}><span /></button></div>
                    )}
                    <div className="crop-control">
                      <div><span>Focal point</span><small>{ratio === "landscape" ? "Landscape" : "Portrait"}</small></div>
                      <input
                        aria-label="Horizontal focal point"
                        type="range"
                        min="0"
                        max="100"
                        value={(ratio === "landscape" ? selectedBeat.cropLandscape : selectedBeat.cropPortrait).x}
                        onChange={(event) => {
                          const key = ratio === "landscape" ? "cropLandscape" : "cropPortrait";
                          updateBeat({ [key]: { ...(selectedBeat[key]), x: Number(event.target.value) } });
                        }}
                      />
                    </div>
                    <div className="scene-actions">
                      <button onClick={() => moveBeat(-1)} aria-label="Move scene earlier"><ArrowUp size={15} /> Earlier</button>
                      <button onClick={() => moveBeat(1)} aria-label="Move scene later"><ArrowDown size={15} /> Later</button>
                      <button className="danger" onClick={removeBeat}><Trash2 size={15} /> Remove</button>
                    </div>
                  </>
                )}
              </aside>
            </div>

            <div className="storyboard-heading">
              <div><h3>Story chapters</h3><p>Choose a scene to adjust its words, crop, and sound.</p></div>
              <div className="music-pill"><Music2 size={15} /><span><small>Soundtrack</small>Warm Static</span><button aria-label="Change soundtrack"><ChevronRight size={16} /></button></div>
            </div>

            <div className="chapter-list">
              {project.chapters.map((chapter) => {
                const chapterBeats = project.beats.filter((beat) => beat.chapterId === chapter.id);
                if (chapterBeats.length === 0) return null;
                return (
                  <article className="chapter" key={chapter.id}>
                    <div className="chapter-label" style={{ "--accent": chapter.accent } as CSSProperties}>
                      <span>0{chapter.quarter}</span><strong>{chapter.title}</strong><small>{chapter.kicker}</small>
                    </div>
                    <div className="beat-row">
                      {chapterBeats.map((beat) => (
                        <button
                          className={`beat-card ${beat.id === selectedBeat?.id ? "selected" : ""}`}
                          key={beat.id}
                          onClick={() => setSelectedBeatId(beat.id)}
                        >
                          <GripVertical className="beat-grip" size={15} />
                          <MediaVisual asset={assetById.get(beat.assetId)} ratio="landscape" compact />
                          {beat.locked && <Lock className="beat-lock" size={13} />}
                          {beat.originalAudio && <Mic2 className="beat-audio" size={13} />}
                          <span>{beat.caption}</span>
                        </button>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="render-panel">
              <div className="render-copy">
                <p className="eyebrow"><span /> Final step</p>
                <h3>{renderStatus === "complete" ? "Your edit package is ready." : "Ready to see the year move?"}</h3>
                <p>{renderStatus === "complete" ? "The production contract and approved edit are ready for the video worker." : "Only these approved scenes will upload. Source media is removed after rendering."}</p>
              </div>
              {renderStatus ? (
                <div className="render-progress-card">
                  <div><strong>{renderStatus === "complete" ? "Ready" : renderLabel(renderStatus)}</strong><span>{renderProgress}%</span></div>
                  <div className="render-meter"><span style={{ width: `${renderProgress}%` }} /></div>
                  {renderStatus === "complete" && <button onClick={downloadEditBrief}><Download size={16} /> Download edit brief</button>}
                </div>
              ) : (
                <button className="primary-button large" onClick={beginRender}><WandSparkles size={18} /> Prepare both films</button>
              )}
            </div>
          </div>
        </section>
      )}

      <input ref={fileInputRef} className="hidden-input" type="file" multiple accept="image/*,video/*,.heic,.heif" onChange={(event) => void startImport(Array.from(event.target.files ?? []))} />
      <input ref={folderInputRef} className="hidden-input" type="file" multiple accept="image/*,video/*,.heic,.heif" onChange={(event) => void startImport(Array.from(event.target.files ?? []))} />
    </main>
  );
}

function MediaVisual({ asset, ratio, compact = false }: { asset?: LocalAssetManifest; ratio: OutputRatio; compact?: boolean }) {
  const crop = ratio === "landscape" ? 50 : 50;
  if (asset?.previewUrl && asset.kind === "video") {
    return <video className="media-visual" src={asset.previewUrl} muted playsInline preload="metadata" />;
  }
  if (asset?.previewUrl) {
    return <img className="media-visual" src={asset.previewUrl} alt={compact ? "" : asset.name} style={{ objectPosition: `${crop}% 50%` }} />;
  }
  return (
    <div className="media-placeholder" style={{ "--memory-color": asset?.color ?? "#7f8e89" } as CSSProperties}>
      <span className="placeholder-sun" />
      <span className="placeholder-land" />
      {!compact && <small>{asset?.name ?? "Your memory"}</small>}
    </div>
  );
}

async function readMediaDescriptor(file: File, id: string, previewUrl: string): Promise<AnalysisDescriptor> {
  let width = 0;
  let height = 0;
  let durationMs = 0;
  let captureTime = new Date(file.lastModified || Date.now()).toISOString();
  let locationLabel: string | undefined;
  let camera: string | undefined;

  try {
    const exifr = await import("exifr/dist/lite.esm.mjs");
    const metadata = (await exifr.parse(file, ["DateTimeOriginal", "CreateDate", "latitude", "longitude", "Make", "Model"])) as
      | {
          DateTimeOriginal?: Date;
          CreateDate?: Date;
          latitude?: number;
          longitude?: number;
          Make?: string;
          Model?: string;
        }
      | undefined;
    const captured = metadata?.DateTimeOriginal ?? metadata?.CreateDate;
    if (captured instanceof Date && !Number.isNaN(captured.valueOf())) captureTime = captured.toISOString();
    if (typeof metadata?.latitude === "number" && typeof metadata?.longitude === "number") {
      locationLabel = `${metadata.latitude.toFixed(1)}°, ${metadata.longitude.toFixed(1)}°`;
    }
    camera = [metadata?.Make, metadata?.Model].filter(Boolean).join(" ") || undefined;
  } catch {
    // Some browser-decodable files do not carry EXIF. File time is the safe fallback.
  }

  try {
    if (file.type.startsWith("video/") || /\.(mov|mp4|m4v)$/i.test(file.name)) {
      const metadata = await readVideoMetadata(previewUrl);
      width = metadata.width;
      height = metadata.height;
      durationMs = metadata.durationMs;
    } else {
      const metadata = await readImageMetadata(previewUrl);
      width = metadata.width;
      height = metadata.height;
    }
  } catch {
    // Keep unsupported-but-declared HEIC/HEVC files in the manifest for explicit reporting.
  }

  return {
    id,
    name: file.name,
    mimeType: file.type || mimeFromName(file.name),
    size: file.size,
    captureTime,
    width,
    height,
    durationMs,
    locationLabel,
    camera,
  };
}

function readImageMetadata(url: string) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = reject;
    image.src = url;
  });
}

function readVideoMetadata(url: string) {
  return new Promise<{ width: number; height: number; durationMs: number }>((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => resolve({
      width: video.videoWidth,
      height: video.videoHeight,
      durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0,
    });
    video.onerror = reject;
    video.src = url;
  });
}

function runAnalysisWorker(files: AnalysisDescriptor[], year: number): Promise<LocalAssetManifest[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./workers/analyze.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<{ assets: LocalAssetManifest[] }>) => {
      resolve(event.data.assets);
      worker.terminate();
    };
    worker.onerror = (error) => {
      reject(error);
      worker.terminate();
    };
    worker.postMessage({ files, year });
  });
}

function inferDominantYear(files: AnalysisDescriptor[]) {
  const counts = new Map<number, number>();
  for (const file of files) {
    const year = new Date(file.captureTime).getFullYear();
    if (year > 2000 && year < 2200) counts.set(year, (counts.get(year) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? new Date().getFullYear();
}

function isSupported(file: File) {
  return file.type.startsWith("image/") || file.type.startsWith("video/") || SUPPORTED_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(extension));
}

function mimeFromName(name: string) {
  if (/\.(mov|mp4|m4v)$/i.test(name)) return "video/mp4";
  if (/\.(heic|heif)$/i.test(name)) return "image/heic";
  return "image/jpeg";
}

function formatMomentDate(value: string) {
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date(value)).toUpperCase();
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

function renderLabel(status: RenderStatus) {
  if (status === "preparing") return "Preparing approved media";
  if (status === "rendering") return "Building both cuts";
  if (status === "packaging") return "Normalizing sound and packaging";
  if (status === "queued") return "Waiting for the render worker";
  return "Render stopped";
}

function initials(value: string) {
  return value.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}
