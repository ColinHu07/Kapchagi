"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { X, Plus, Play, Pause, Check, ChevronDown, ImagePlus, Smartphone, FolderOpen, LoaderCircle } from 'lucide-react';
import { checkpointDue, runRecapWork, waitForEditor } from './lib/recap-work';
import { useVisibleMedia } from './use-visible-media';
import { YearHero } from './year-hero';
import { createStoryProject, likelyScreenCapture, SELECTION_VERSION } from './lib/story-engine';
import { loadLatestLocalProject, saveLocalProject } from './lib/local-project-store';
import { isSupported, readMediaDescriptor } from './lib/browser-import';
import { googleJson, pickGooglePhotos, resumeGoogleImport } from './lib/google-photos-client';
import { flowUrl, startFlow } from './lib/google-picker-flow';
import { analyzeMedia } from './lib/analyze-media';
import { analyzeVisuals, needsClipReview, refreshSavedVisuals } from './lib/visual-analysis';
import { emptyImportReport, newestCapture, importCountText, recapCoverage, type ImportReport } from './lib/import-report';
import { importJob } from './lib/google-import-store';
import { cueClip, openAssetMedia, editorPreview, saveMedia, makeThumbnail, restoreThumbnails, storedMedia } from './lib/media-store';
import { prepareRecording, cueForRecording, isRecapEdit, recapGrid } from './lib/chorus-blend';
import { embeddedGrid, type BeatGrid } from './lib/beat-grid';
import { planRecap, recapDuration } from './lib/recap-plan';
import { VISUAL_VERSION } from './lib/visual-model';
import { renderBrowserFilm, type BrowserFilm } from './lib/browser-render';
import type { LocalAssetManifest, OutputRatio, StoryBeat, StoryProject } from './lib/types';

type UserSummary = { displayName: string; email: string } | null;
type Arrangement = { url: string; grid: BeatGrid; duration: number };
type DialogName = 'shortcut' | 'photos' | 'about' | 'edit' | 'review' | null;
function clockLabel(value: number) {
  const s = Math.round(value);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
const DEFAULT_SONG = { name: 'Piano', url: '/audio/piano.mp3', builtin: true };


function importIsCurrent(job?: { expiresAt: string } | null) {
  return !!job && Date.parse(job.expiresAt) > Date.now();
}

export function KapchagiStudio({ user }: { user: UserSummary }) {
  const [project, setProject] = useState<StoryProject | null>(null);
  const [assets, setAssets] = useState<LocalAssetManifest[]>([]);
  const [selected, setSelected] = useState(0);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [notice, setNotice] = useState('');
  const [googleConnected, setGoogleConnected] = useState(false);
  const [pickerUrl, setPickerUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [seconds, setSeconds] = useState(60);
  const [ratio, setRatio] = useState<OutputRatio>('portrait');
  const [track, setTrack] = useState<typeof DEFAULT_SONG & { grid?: BeatGrid; duration?: number; blend?: Arrangement; recap?: Arrangement }>(DEFAULT_SONG);
  const [useBlend, setUseBlend] = useState(true);
  const arrangement = useCallback((value: number) => {
    if (track.recap?.duration === value) return track.recap;
    if (value <= 90 && useBlend && track.blend) return track.blend;
    return track;
  }, [track, useBlend]);
  const song = useMemo(() => ({ ...track, ...arrangement(seconds) }), [track, arrangement, seconds]);
  const [skipScreens, setSkipScreens] = useState(false);
  const [allowClipAudio, setAllowClipAudio] = useState(true);
  const [finishSong, setFinishSong] = useState(true);
  const [songLength, setSongLength] = useState(Infinity);
  const [songPlaying, setSongPlaying] = useState(false);
  const [film, setFilm] = useState<BrowserFilm | null>(null);
  const [pendingImport, setPendingImport] = useState(false);
  const [reviewPage, setReviewPage] = useState(0);
  const [reviewMonth, setReviewMonth] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const musicInput = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const aborter = useRef<AbortController | null>(null);
  const objectUrls = useRef(new Set<string>());
  const activeIndex = Math.min(selected, Math.max(0, (project?.beats.length ?? 0) - 1));
  const activeBeat = project?.beats[activeIndex];
  const byId = useMemo(() => new Map(assets.map(asset => [asset.id, asset])), [assets]);
  const activeAsset = activeBeat && byId.get(activeBeat.assetId);
  const screens = useMemo(() => new Set(project?.beats.filter(beat => {
    const asset = byId.get(beat.assetId);
    return asset && likelyScreenCapture(asset);
  }).map(beat => beat.assetId)), [project?.beats, byId]);
  const exportBeats = useMemo(() => (project?.beats ?? []).filter(beat => !skipScreens || !screens.has(beat.assetId)), [project?.beats, screens, skipScreens]);
  const clipCount = exportBeats.filter(beat => byId.get(beat.assetId)?.kind === 'video').length;
  const trackDuration = track.duration ?? songLength;
  const fullDuration = recapDuration(seconds, songLength, exportBeats.length, song.grid);
  const plannedDuration = finishSong ? fullDuration : Math.min(seconds, fullDuration);
  const previewGrid = song.grid;
  const timeline = useMemo(() => {
    if (!exportBeats.length || exportBeats.some(beat => !byId.has(beat.assetId))) return [];
    const shots = exportBeats.map(beat => ({ beat, asset: byId.get(beat.assetId)! }));
    return planRecap(shots, ratio === 'portrait', plannedDuration, previewGrid);
  }, [exportBeats, byId, ratio, plannedDuration, previewGrid]);
  const scene = activeAsset?.kind === 'video' ? timeline.find(s => s.indices.some(i => exportBeats[i] === activeBeat)) : undefined;
  const background = activeAsset?.previewIsImage && activeAsset.previewUrl ? { backgroundImage: `url("${activeAsset.previewUrl}")` } : undefined;
  const clipPreview = scene && activeAsset && activeBeat && !busy && activeAsset.previewUrl
    ? <ClipPreview key={activeAsset.id} asset={activeAsset} hold={scene.end - scene.start} trimStartMs={activeBeat.trimStartMs}/>
    : null;
  const sample = useMemo(() => assets.length > 0 && assets.every(asset => asset.source === 'demo'), [assets]);
  const working = !!busy;
  const savedProject = useRef<StoryProject | null>(null);
  const stillCount = useMemo(() => assets.filter(a => a.videoStill).length, [assets]);
  const moreClips = useMemo(() => assets.some(needsClipReview), [assets]);
  const unfinished = useMemo(() => assets.some(asset => asset.visual?.version !== VISUAL_VERSION || asset.visual.provisional || asset.visual.reason === 'unavailable'), [assets]);

  useEffect(() => {
    void importJob('read').then(job => setPendingImport(importIsCurrent(job))).catch(() => undefined);
    const urls = objectUrls.current;
    return () => { aborter.current?.abort(); urls.forEach(url => URL.revokeObjectURL(url)); };
  }, []);
  useEffect(() => {
    // Imports and scans own their checkpoints. The debounced editor save
    // would otherwise clone the same embeddings a second time.
    if (!project || sample || working || project === savedProject.current) return;
    const timer = setTimeout(() => { void saveLocalProject(project, assets).catch(() => undefined); }, 500);
    return () => clearTimeout(timer);
  }, [project, assets, sample, working]);
  useEffect(() => {
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); }
    }), { threshold: 0.08 });
    document.querySelectorAll('[data-reveal]').forEach(element => observer.observe(element));
    return () => observer.disconnect();
  }, [project]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const openShortcut = params.has('shortcut') ? requestAnimationFrame(() => setDialog('shortcut')) : undefined;
    const result = params.get('google');
    if (result) {
      history.replaceState(null, '', location.pathname);
      if (window.opener) window.opener.postMessage({ type: 'kapchagi-google', result }, location.origin);
    }
    let active = true;
    void googleJson<{ connected: boolean }>('/api/google-photos/status').then(status => { if (active) setGoogleConnected(status.connected); }).catch(() => undefined).finally(() => {
      if (active && result) {
        setNotice(result === 'connected' ? 'Google Photos connected. You can choose your photos now.' : result === 'cancelled' ? 'Google sign-in was cancelled.' : 'Google sign-in did not finish. Please try again.');
        setDialog('photos');
      }
    });
    return () => {
      active = false;
      if (openShortcut !== undefined) cancelAnimationFrame(openShortcut);
    };
  }, []);
  function invalidate() {
    if (film) { URL.revokeObjectURL(film.url); objectUrls.current.delete(film.url); }
    setFilm(null);
  }
  function remember(url: string) { objectUrls.current.add(url); return url; }
  function makeProject(nextAssets: LocalAssetManifest[], length = seconds, base = project) {
    return createStoryProject(nextAssets, 2026, Intl.DateTimeFormat().resolvedOptions().timeZone, length, base);
  }
  async function findHighlights(nextAssets: LocalAssetManifest[], controller: AbortController, base = project, revisitClips = false) {
    const analyzed = [...nextAssets];
    const positions = new Map(analyzed.map((asset, index) => [asset.id, index]));
    const draft = base ?? makeProject([]);
    setAssets(nextAssets); setProject(draft); setSelected(0); invalidate();
    let processed = 0, lastProgress = -Infinity;
    let lastSave: number | undefined;
    let saving: Promise<void> | undefined;
    const reportScan = (message: string) => {
      if (performance.now() - lastProgress < 200 && message.startsWith('Looking through')) return;
      setBusy(message);
      lastProgress = performance.now();
    };
    const pause = () => { if (document.hidden) controller.abort(); };
    document.addEventListener('visibilitychange', pause);
    setScanning(true);
    try {
      pause();
      await analyzeVisuals(nextAssets, controller.signal, reportScan, asset => {
        const index = positions.get(asset.id)!;
        const old = analyzed[index].previewUrl;
        if (old && old !== asset.previewUrl) { URL.revokeObjectURL(old); objectUrls.current.delete(old); }
        if (asset.previewUrl) remember(asset.previewUrl);
        analyzed[index] = asset;
        processed++;
        lastSave ??= performance.now();
        if (!saving && checkpointDue(processed, performance.now() - lastSave)) {
          // An interrupted draft will rank its completed assessments on open.
          saving = saveLocalProject({ ...draft, selectionVersion: undefined }, [...analyzed])
            .catch(() => undefined).finally(() => { saving = undefined; });
          processed = 0;
          lastSave = performance.now();
        }
      }, revisitClips);
      await saving;
    } catch (error) {
      await saving;
      const partial = makeProject(analyzed, seconds, draft);
      setAssets(analyzed); setProject(partial);
      await saveLocalProject(partial, analyzed); savedProject.current = partial;
      const reason = controller.signal.aborted ? 'Analysis paused.' : error instanceof Error ? error.message : 'AI couldn’t finish.';
      setNotice(`${reason} ${partial.beats.length} highlights saved. Use Find highlights to continue or Review photos to pick your own.`);
      return;
    } finally {
      document.removeEventListener('visibilitychange', pause);
      setScanning(false);
    }
    setAssets(analyzed);
    const next = makeProject(analyzed, seconds, draft);
    setProject(next);
    const unreadable = analyzed.filter(asset => asset.visual?.reason === 'unavailable').length;
    await saveLocalProject(next, analyzed); savedProject.current = next;
    const chosen = next.beats.filter(beat => !skipScreens || !likelyScreenCapture(analyzed[positions.get(beat.assetId)!]));
    setNotice(chosen.length
      ? `${chosen.length} highlights chosen from ${analyzed.length} photos & videos. Review them before creating your recap.${unreadable ? ` ${unreadable} could not be analyzed.` : ''}`
      : 'No clear highlights found. Review photos to choose the moments you want.');
  }
  async function retryHighlights(revisitClips = false) {
    if (busy) return;
    const controller = new AbortController(); aborter.current = controller;
    setNotice(''); setBusy('Looking through your photos');
    try { await runRecapWork(() => findHighlights(assets, controller, project, revisitClips)); }
    catch (error) { setNotice(controller.signal.aborted ? 'Paused. Your photos are here; find highlights again to continue.' : error instanceof Error ? error.message : 'Photo analysis stopped. Please retry.'); }
    finally { setBusy(''); aborter.current = null; }
  }
  function togglePhoto(asset: LocalAssetManifest) {
    if (!project || busy) return;
    const included = project.beats.some(beat => beat.assetId === asset.id);
    if (!included && project.beats.length >= 180) { setNotice('Keep up to 180 photos in one recap. Remove one before adding another.'); return; }
    const nextAssets = assets.map(item => item.id === asset.id ? { ...item, manual: !included, excluded: included } : item);
    const added = included ? undefined : createStoryProject([{ ...asset, manual: true, excluded: false }], 2026, project.timezone).beats[0];
    const beats = included ? project.beats.filter(beat => beat.assetId !== asset.id) : [...project.beats, added!];
    const dates = new Map(assets.map(item => [item.id, item.captureTime]));
    beats.sort((a, b) => dates.get(a.assetId)!.localeCompare(dates.get(b.assetId)!));
    setAssets(nextAssets); setProject({ ...project, beats: beats.map((beat, order) => ({ ...beat, order })), revision: project.revision + 1 });
    setSelected(0); setNotice(''); invalidate();
  }
  async function importFiles(files: File[]) {
    if (busy || aborter.current) return;
    try { await runRecapWork(() => readFiles(files)); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not start the import.'); }
  }
  async function readFiles(files: File[]) {
    if (busy) return;
    const isZip = files.length === 1 && /\.zip$/i.test(files[0].name);
    const controller = new AbortController(); aborter.current = controller;
    const { signal } = controller;
    setDialog(null); setBusy(isZip ? 'Opening ZIP' : 'Reading photos'); setNotice(''); setProgress(0);
    const urls = new Map<string, string>();
    const key = (asset: {name: string; size: number; captureTime: string}) => JSON.stringify([asset.name, asset.size, asset.captureTime]);
    const existing = new Map(assets.map(asset => [key(asset), asset]));
    const processed = new Set<string>();
    const draftId = project?.id ?? crypto.randomUUID();
    const report = emptyImportReport('local');
    const imported: LocalAssetManifest[] = [];
    let archive: Awaited<ReturnType<typeof import('./lib/shortcut-import').openShortcutArchive>> | undefined;
    const combined = () => sample ? imported.slice() : [...assets.filter(asset => !urls.has(asset.id)), ...imported];
    const remaining = () => report.selected - report.imported - (report.alreadySaved ?? 0) -
      report.failed.length - Object.values(report.skipped).reduce((a, b) => a + b, 0);
    const checkpoint = async () => {
      const next = combined();
      await saveLocalProject({ ...makeProject(next), id: draftId, selectionVersion: undefined,
        importReport: { ...report, pending: remaining() } }, next);
    };
    try {
      if (isZip) {
        const { openShortcutArchive } = await import('./lib/shortcut-import');
        archive = await openShortcutArchive(files[0], signal);
      }
      const items = archive?.items ?? files.filter(isSupported).map(file => ({ name: file.name, read: async () => file }));
      if (!items.length) throw new Error('Choose photos or videos from your camera roll.');
      report.selected = archive ? items.length : files.length;
      report.skipped.unsupported = report.selected - items.length;
      let stopped = '';
      for (const [index, item] of items.entries()) {
        if (signal.aborted) break;
        const id = crypto.randomUUID();
        try {
          const file = await item.read();
          const descriptor = await readMediaDescriptor(file, id);
          const video = descriptor.mimeType.startsWith('video/');
          const inRange = new Date(descriptor.captureTime).getFullYear() === 2026;
          if (inRange) report.latestSelected = newestCapture([report.latestSelected, descriptor.captureTime]);
          if (!inRange) report.skipped.date++;
          else if (/screen[ _-]?(shot|record|capture)/i.test(file.name)) report.skipped.screenshot++;
          else if (!archive && !video && !descriptor.camera) report.skipped.camera++;
          else {
            const identity = key(descriptor);
            const previous = existing.get(identity);
            if (processed.has(identity) || (archive && previous?.mediaKey && previous.previewUrl)) {
              report.alreadySaved = (report.alreadySaved ?? 0) + 1;
              setProgress(Math.round((index + 1) / items.length * 95));
              continue;
            }
            descriptor.id = previous?.id ?? id;
            const { thumbnail, ...dimensions } = await makeThumbnail(file, video ? 'video' : 'image', signal);
            const [asset] = analyzeMedia([{ ...descriptor, ...dimensions }], 2026);
            if (archive && likelyScreenCapture(asset)) report.skipped.screenshot++;
            else {
              await saveMedia(asset.id, file, thumbnail);
              const url = remember(URL.createObjectURL(thumbnail));
              processed.add(identity);
              urls.set(asset.id, url);
              imported.push({ ...asset, previewUrl: url, mediaKey: asset.id, previewIsImage: true,
                manual: previous?.manual, excluded: previous?.excluded });
              report.imported++;
            }
          }
        } catch (error) {
          if (signal.aborted) break;
          const reason = error instanceof Error ? error.message : 'Could not read file.';
          report.failed.push({ id, name: item.name, reason });
          if (/storage|quota/i.test(reason)) { stopped = reason; break; }
        }
        report.eligible = report.imported + report.failed.length;
        if (archive && imported.length && (index + 1) % 48 === 0) await checkpoint();
        setProgress(Math.round((index + 1) / items.length * 95));
        if (archive && index % 5 === 0) setBusy(`Reading ZIP · ${index + 1} of ${items.length}`);
      }
      await archive?.close(); archive = undefined;
      if (!imported.length && report.alreadySaved && !stopped && !signal.aborted) {
        report.complete = true;
        if (project) setProject({ ...project, importReport: report });
        setNotice('Matching files are already saved in this draft. Check Import details for any skipped files.');
        return;
      }
      if (!imported.length) throw new Error(stopped || report.failed[0]?.reason || 'No eligible photos or videos found. Check the dates and Photos access.');
      const nextAssets = combined();
      for (const old of assets) if (urls.has(old.id) && old.previewUrl) { URL.revokeObjectURL(old.previewUrl); objectUrls.current.delete(old.previewUrl); }
      report.complete = !signal.aborted && !stopped;
      if (!report.complete) {
        report.pending = remaining();
        const partial = { ...makeProject(nextAssets), id: draftId, importReport: report, selectionVersion: undefined };
        setAssets(nextAssets); setProject(partial); setSelected(0); invalidate(); urls.clear();
        await saveLocalProject(partial, nextAssets);
        setNotice(`${stopped || 'Import paused.'} ${report.imported} saved. Add the same files again to finish.`);
        return;
      }
      if (isZip) await checkpoint();
      urls.clear();
      await findHighlights(nextAssets, controller, { ...makeProject(nextAssets), id: draftId, importReport: report });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) { setNotice(signal.aborted ? 'Import paused. Add the files again to continue.' : error instanceof Error ? error.message : 'These files could not be opened. Please try again.'); }
    finally {
      urls.forEach(url => { URL.revokeObjectURL(url); objectUrls.current.delete(url); });
      setBusy(''); aborter.current = null;
      await archive?.close();
    }
  }
  async function restore() {
    if (busy) return;
    setBusy('Opening draft');
    try {
      const saved = await loadLatestLocalProject();
      if (!saved) { setNotice('No saved scrapbook on this device yet.'); return; }
      const restored = await refreshSavedVisuals(await restoreThumbnails(saved.assets, remember));
      const revised = saved.project.selectionVersion === SELECTION_VERSION ? saved.project : makeProject(restored, seconds, saved.project);
      savedProject.current = saved.project;
      setProject(revised); setAssets(restored); setSelected(0); invalidate();
      const missing = restored.filter(asset => !asset.previewUrl).length;
      const job = await importJob('read');
      setPendingImport(importIsCurrent(job));
      if (importIsCurrent(job) && job?.report.pending) {
        setNotice(`Google sent ${job.report.selected} items. Resume import to finish the remaining ${job.report.pending}.`);
      } else if (missing) setNotice(`Your edit is restored. ${missing} older imports need their originals selected once more.`);
      else if (saved.project.selectionVersion !== SELECTION_VERSION) {
        setNotice(restored.some(asset => asset.visual?.version !== VISUAL_VERSION || asset.visual.provisional)
          ? 'Your edits are here. Choose Find highlights to finish checking your photos.'
          : `Updated your picks from ${restored.length} saved photos and videos. Your manual choices are saved.`);
      } else setNotice('Your photos and edits are restored.');
    } catch { setNotice('This browser could not open the saved scrapbook.'); }
    finally { setBusy(''); }
  }
  async function runGoogleImport(flow?: string, popup?: Window | null) {
    const controller = new AbortController(); aborter.current = controller;
    setNotice(''); setBusy(flow ? 'Connecting Google Photos' : 'Resuming import'); setProgress(0);
    let pickerStarted = false;
    let workingAssets = assets;
    let workingProject = project ?? makeProject([]);
    const work = async () => {
      if (!flow && !project) {
        const saved = await loadLatestLocalProject();
        if (saved) { workingAssets = await refreshSavedVisuals(await restoreThumbnails(saved.assets, remember)); workingProject = saved.project; }
      }
      const imported = new Map(workingAssets.map(asset => [asset.id, asset]));
      let lastProgress = -Infinity;
      const options = {
        previous: workingAssets,
        signal: controller.signal,
        progress: (message: string, value: number) => {
          if (value > 0 && value < 100 && performance.now() - lastProgress < 200) return;
          setBusy(message); setProgress(value);
          lastProgress = performance.now();
        }, remember,
        onImport: async (asset: LocalAssetManifest | undefined, report: ImportReport, flush: boolean) => {
          if (asset) {
            const previous = imported.get(asset.id);
            if (previous?.previewUrl) { URL.revokeObjectURL(previous.previewUrl); objectUrls.current.delete(previous.previewUrl); }
            imported.set(asset.id, { ...asset, manual: previous?.manual, excluded: previous?.excluded });
          }
          // Media is already on disk. Flush manifests in batches to avoid rewriting
          // hundreds of signed URLs and the entire draft after every transfer.
          if (!flush) return;
          workingAssets = [...imported.values()];
          workingProject = { ...workingProject, importReport: report };
          await saveLocalProject(workingProject, workingAssets);
          savedProject.current = workingProject;
          setAssets(workingAssets); setProject(workingProject); setDialog(null); setPickerUrl(''); setPendingImport(true); invalidate();
        },
      };
      pickerStarted = !!flow;
      const report = flow ? await pickGooglePhotos({ ...options, flow, popup: popup ?? null, picker: setPickerUrl }) : await resumeGoogleImport(options);
      setGoogleConnected(true); setPendingImport(!!report.failed.length);
      workingProject = { ...workingProject, importReport: report };
      if (workingAssets.length) {
        await waitForEditor(controller.signal);
        await findHighlights(workingAssets, controller, workingProject);
      } else setNotice('No photos could be imported. Open Import details to see why, then retry.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    try { await runRecapWork(work); }
    catch(error) {
      // pickGooglePhotos owns the popup once it opens. Preserve the
      // confirmation page if the transfer is interrupted after submission.
      if (popup && !popup.closed && !pickerStarted) popup.close();
      const job = await importJob('read').catch(() => undefined);
      setPendingImport(importIsCurrent(job));
      setNotice(controller.signal.aborted ? 'Paused. Downloaded photos are saved; resume the import when you’re ready.' : error instanceof Error ? error.message : 'Google Photos could not finish. Please retry.');
    } finally { setBusy(''); setPickerUrl(''); aborter.current = null; }
  }
  async function connectGoogle() {
    if (busy) return;
    const flow = crypto.randomUUID();
    try { startFlow(localStorage, flow); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Allow website storage to connect Google Photos.'); return; }
    const popup = window.open(flowUrl(flow), '_blank');
    await runGoogleImport(flow, popup);
  }
  async function disconnectGoogle() {
    try { await googleJson('/api/google-photos/disconnect', { method: 'POST' }); setGoogleConnected(false); setNotice('Google Photos disconnected. Your imported photos are still in this recap.'); }
    catch(error) { setNotice(error instanceof Error ? error.message : 'Could not disconnect. Please try again.'); }
  }
  function editBeat(patch: Partial<StoryBeat>) {
    if (!project || !activeBeat) return;
    invalidate(); setProject({ ...project, revision: project.revision + 1, beats: project.beats.map(beat => beat.id === activeBeat.id ? { ...beat, ...patch } : beat) });
  }
  async function createFilm() {
    if (!project?.beats.length || busy) return;
    audio.current?.pause(); invalidate(); setBusy('Creating your recap'); setProgress(0); setNotice('');
    const controller = new AbortController(); aborter.current = controller;
    try {
      const result = await runRecapWork(() => renderBrowserFilm({ beats: exportBeats, assets, ratio, seconds, musicUrl: song.url, musicGrid: song.grid, allowClipAudio, finishSong, signal: controller.signal, onProgress: setProgress }));
      remember(result.url); setFilm(result);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setNotice(error instanceof Error ? error.message : 'The export stopped. Please try again.');
    } finally { setBusy(''); aborter.current = null; }
  }
  function changeLength(value: number) {
    audio.current?.pause(); setSongPlaying(false); invalidate();
    setSeconds(value); setFinishSong(true); setSelected(0);
    if (value !== seconds) setProject(makeProject(assets, value));
    if (track.duration) setSongLength(arrangement(value).duration ?? track.duration);
  }
  function releaseTrack() {
    audio.current?.pause();
    setSongPlaying(false);
    if (!track.builtin) for (const url of [track.url, track.blend?.url, track.recap?.url]) {
      if (url) { URL.revokeObjectURL(url); objectUrls.current.delete(url); }
    }
  }
  async function chooseMusic(file?: File) {
    if (!file || busy) return;
    if (file.size > 40 * 1024 * 1024) { setNotice('Choose a song smaller than 40 MB.'); return; }
    audio.current?.pause(); setSongPlaying(false); invalidate();
    setBusy('Preparing music'); setProgress(0);
    const controller = new AbortController();
    aborter.current = controller;
    try {
      const edited = await isRecapEdit(file);
      const grid = edited ? recapGrid() : embeddedGrid(await file.slice(0, 65536).arrayBuffer());
      const cue = await cueForRecording(file);
      const edit = cue && await prepareRecording(file, cue);
      if (controller.signal.aborted) return;
      releaseTrack();
      const blend = edit && { url: remember(URL.createObjectURL(edit.blend.file)), grid: edit.blend.grid, duration: edit.blend.duration };
      const full = edit?.full;
      const recap = edit && { url: remember(URL.createObjectURL(edit.recap.file)), grid: edit.recap.grid, duration: edit.recap.duration };
      const duration = edited ? 134 : full?.duration;
      if (recap || edited) {
        changeLength(recap?.duration ?? 134);
        setSkipScreens(true);
      } else if (seconds > 90) changeLength(60);
      setUseBlend(true); setFinishSong(true); setSongLength(recap?.duration ?? duration ?? Infinity);
      setAllowClipAudio(false);
      setTrack({ grid: full?.grid ?? grid, duration, blend, recap, name: file.name.replace(/\.[^.]+$/, ''), url: remember(URL.createObjectURL(full?.file ?? file)), builtin: false });
    } catch {
      setNotice('Could not prepare the music. Try choosing the original MP3 again.');
    } finally {
      setBusy(''); aborter.current = null;
    }
  }
  const latest = useMemo(() => newestCapture(assets.map(asset => asset.captureTime)), [assets]);
  const coverage = useMemo(() => recapCoverage(assets, exportBeats), [assets, exportBeats]);
  const reviewAssets = useMemo(() => dialog === 'review'
    ? assets.filter(a => reviewMonth === null || new Date(a.captureTime).getMonth() === reviewMonth)
      .sort((a, b) => a.captureTime.localeCompare(b.captureTime)) : [], [assets, dialog, reviewMonth]);
  function review(month: number | null = null) {
    setReviewMonth(month);
    setReviewPage(0);
    setDialog('review');
  }
  const report = project?.importReport;
  const shortDate = (date: string) => new Date(date).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });

  return <div className={`kapchagi ${project ? 'has-project' : ''}`}>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="site-header">
      <button className="wordmark" onClick={() => { if (!busy) {
        if (project && !sample) void saveLocalProject(project, assets).catch(() => undefined);
        for (const asset of assets) if (asset.previewUrl) { URL.revokeObjectURL(asset.previewUrl); objectUrls.current.delete(asset.previewUrl); }
        invalidate(); setAssets([]); setProject(null); setNotice('');
      } }} aria-label="Kapchagi home">kapchagi</button>
      <nav aria-label="Main navigation"><button onClick={() => setDialog('about')}>About</button>{project ? <button disabled={!!busy} onClick={() => setDialog('photos')}>Add photos <Plus size={16}/></button> : <button disabled={!!busy} onClick={restore}>Open draft</button>}</nav>
    </header>
    {notice && <div className="notice" role="status"><span>{notice}</span><button className="icon-button" aria-label="Dismiss notice" onClick={() => setNotice('')}><X size={18}/></button></div>}
    <main id="main">
      {!project ? <>
        <section className="home-hero" aria-label="Create a yearly recap">
          <div className="hero-copy">
            <h1>Your 2026,<br/>in photos.</h1>
            <p>A scrapbook from your camera roll.</p>
            <div className="hero-actions">{pendingImport && <button className="underlined" disabled={!!busy} onClick={() => void runGoogleImport()}>Resume import</button>}<button className="button primary" disabled={!!busy} onClick={() => setDialog('photos')}>Start your recap</button></div>
          </div>
          <div className={`year-drop ${dragging ? 'dragging' : ''}`} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); void importFiles([...event.dataTransfer.files]); }}>
            <YearHero paused={!!busy || !!dialog}/>
          </div>
        </section>
        <section className="start-section" data-reveal aria-labelledby="start-title">
          <div><h2 id="start-title">Photos. Music. Done.</h2><p>From January 1 to your latest photo.</p></div>
          <div className="start-options"><button onClick={() => setDialog('photos')}>Choose photos <Plus size={20}/></button></div>
        </section>
      </> : <section className="scrapbook" aria-label="Scrapbook editor">
        <div className="scrapbook-heading"><div><h1>Your 2026.</h1><p>{sample ? 'Sample scrapbook' : `${assets.length} saved photos & videos`}</p></div><button className="underlined" disabled={!!busy} onClick={() => setDialog('photos')}>Add photos</button></div>
        <div className="editor-layout">
          <div className="preview-area">
            <div className={`scrapbook-preview ${ratio}`}>
              {/* Captions are rendered into the movie; user video speech has no transcript. */}
              {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
              {film ? <video className="finished-film" src={film.url} controls playsInline aria-label="Your recap"/>
                : clipPreview && !dialog ? <div className="preview-edit" style={background}>{clipPreview}{activeBeat?.caption && <span className="photo-caption">{activeBeat.caption}</span>}</div>
                : activeAsset?.previewUrl ? <button className="preview-edit" style={background} disabled={!!busy} onClick={() => setDialog('edit')} aria-label="Edit selected photo"><Media key={activeAsset.id} asset={activeAsset} thumbnailOnly={!!busy || !!dialog}/>{activeBeat?.caption && <span className="photo-caption">{activeBeat.caption}</span>}</button> : <div className="preview-empty"><ImagePlus size={34}/><p>{project.beats.length ? 'Add your original files to preview.' : 'Choose your favorite moments.'}</p><button className="underlined" disabled={!!busy} onClick={() => assets.length ? review() : setDialog('photos')}>{assets.length ? 'Review photos' : 'Choose photos'}</button></div>}
            </div>
            <div className="preview-meta">
              {film ? <span>Your recap</span> : activeAsset?.kind === 'video'
                ? <button className="underlined" disabled={!!busy} onClick={() => setDialog('edit')}>Edit clip</button>
                : <span>{sample ? 'Sample photos' : 'Tap a photo to edit'}</span>}
              <span>{film ? clockLabel(film.duration) : `${exportBeats.length} highlights${clipCount ? ` · ${clipCount} ${clipCount === 1 ? 'clip' : 'clips'}` : ''}`}</span>
            </div>
            <div className="photo-strip" aria-label="Selected photos and clips">{project.beats.map((beat, index) =>
              <button key={beat.id} title={byId.get(beat.assetId)?.manual ? 'Your pick' : byId.get(beat.assetId)?.visual?.label} aria-label={`Select ${byId.get(beat.assetId)?.kind === 'video' ? 'clip' : 'photo'} ${index + 1}`} aria-pressed={activeIndex === index} style={skipScreens && screens.has(beat.assetId) ? { opacity: 0.4 } : undefined} disabled={!!busy} onClick={() => { setSelected(index); invalidate(); }}>
                <Media asset={byId.get(beat.assetId)} compact/><span>{index + 1}</span>
              </button>)}
              <button className="add-photo" aria-label="Add photos to scrapbook" disabled={!!busy} onClick={() => setDialog('photos')}><Plus size={22}/></button>
            </div>
          </div>
          <aside className="recap-options" aria-label="Recap options">
            <div className="option-block"><div className="option-label"><h2>Photos</h2><button className="underlined" disabled={!!busy} onClick={() => setDialog('photos')}>Add</button></div><p className="date-range">Jan 1, 2026 — latest photo</p>
              {latest && <p className="range-coverage">Latest photo or clip · {shortDate(latest)}</p>}
              {coverage.lastHighlight && <p className="range-coverage">Last highlight · {shortDate(coverage.lastHighlight)}</p>}
              {!working && !unfinished && coverage.lastHighlight && !!coverage.missing.length &&
                <p className="month-gap">No highlights in {coverage.missing.join(', ')}.</p>}
              {!!coverage.rows.length && <details className="photo-details month-detail">
                <summary>Review by month <ChevronDown size={15}/></summary>
                <table>
                  <thead><tr><th>Month</th><th>Photos</th><th>Clips</th><th>In video</th></tr></thead>
                  <tbody>{coverage.rows.map(row => <tr key={row.name}>
                    <th scope="row">{row.photos + row.clips
                      ? <button className="underlined" disabled={working} aria-label={`Review ${row.name}`} onClick={() => review(row.index)}>{row.name}</button>
                      : row.name}</th>
                    <td>{row.photos}</td><td>{row.clips}</td><td>{row.highlights}</td>
                  </tr>)}</tbody>
                </table>
                <p>Tap a month to review it. Use Add for missing photos or clips.</p>
              </details>}
              <details className="photo-details"><summary>Photo filters <ChevronDown size={15}/></summary><p>Google Photos and Shortcut imports without camera tags get a visual check. Known screenshots are skipped. AI looks for friends, celebrations, activities, and places across the date range. Documents and routine shots are left out. You can change any choice.</p></details>{report && <><p className="range-coverage">Latest import · {importCountText(report)}</p>{stillCount > 0 && <p className="range-coverage">{stillCount} videos only have a still frame. Auto-picks skip them. Add the original clips from your device to play them.</p>}<details className="photo-details import-details"><summary>Import details <ChevronDown size={15}/></summary>{report.latestSelected && <p>Latest in this selection · {shortDate(report.latestSelected)}</p>}<ul><li>{report.skipped.screenshot} screenshots / screen recordings</li><li>{report.skipped.camera} without camera metadata</li><li>{report.skipped.date} outside 2026 / invalid dates</li><li>{report.skipped.unsupported} unsupported or still processing</li></ul>{report.failed.length > 0 && <><p>Failed files were not analyzed or counted as highlights.</p><ul className="failed-files">{report.failed.map(item => <li key={item.id}>{item.name}: {item.reason}</li>)}</ul></>}{!report.complete && <p>Import is incomplete. Resume it to include the remaining photos.</p>}</details></>}{!busy && !pendingImport && report?.source === 'google-photos' && !!(report.failed.length || report.pending) && <p className="range-coverage">Google’s selection expired. Use Add to select missing photos again. Your saved photos stay here.</p>}{screens.size > 0 && <label className="checkbox"><input type="checkbox" checked={skipScreens} disabled={!!busy} onChange={event => { setSkipScreens(event.target.checked); invalidate(); }}/>Skip {screens.size} likely {screens.size === 1 ? 'screenshot' : 'screenshots'} in this video</label>}<div className="photo-review-actions">{pendingImport && <button className="underlined" disabled={!!busy} onClick={() => void runGoogleImport()}>{report?.failed.length ? `Retry ${report.failed.length} downloads` : 'Resume import'}</button>}<button className="underlined" disabled={!!busy} onClick={() => review()}>Review photos</button>{unfinished && <button className="underlined" disabled={!!busy} onClick={() => void retryHighlights()}>Find highlights</button>}{seconds > 90 && moreClips && !unfinished && <button className="underlined" disabled={!!busy} onClick={() => void retryHighlights(true)}>Find more clips</button>}</div></div>
            <div className="option-block"><div className="option-label"><h2>Music</h2><button className="underlined" disabled={!!busy} onClick={() => musicInput.current?.click()}>Change</button></div><div className="song-row"><button className="song-play icon-button" aria-label={songPlaying ? 'Pause music' : 'Play music'} onClick={async () => { if (songPlaying) audio.current?.pause(); else try { await audio.current?.play(); } catch { setNotice('This song cannot be played in your browser. Choose an MP3 or WAV file.'); } }} disabled={!!busy}>{songPlaying ? <Pause size={17}/> : <Play size={17}/>}</button><div><span title={song.name}>{song.name}</span><small>{song.builtin ? 'Included instrumental' : song.grid ? `${Math.round(60 / song.grid.period)} BPM · beat synced` : 'Your song'}</small></div></div>
              {seconds <= 90 && track.blend && <label className="checkbox">
                <input type="checkbox" checked={useBlend} disabled={!!busy} onChange={e => {
                  audio.current?.pause(); setSongPlaying(false); invalidate();
                  setUseBlend(e.target.checked); setFinishSong(true);
                  setSongLength(e.target.checked ? track.blend!.duration : track.duration ?? Infinity);
                }}/>
                Intro to final chorus
              </label>}
              {!song.builtin && <button className="reset-song" disabled={!!busy} onClick={() => { if (seconds > 90) changeLength(60); releaseTrack(); setTrack(DEFAULT_SONG); setSongLength(Infinity); setAllowClipAudio(true); invalidate(); }}>Use included music</button>}{clipCount > 0 && <label className="checkbox"><input type="checkbox" checked={allowClipAudio} disabled={!!busy} onChange={e => { setAllowClipAudio(e.target.checked); invalidate(); }}/>Include sound from unmuted clips</label>}</div>
            <div className="option-block"><div className="option-label"><h2>Length</h2><span className="secondary">up to</span></div><div className="choice-group" aria-label="Recap length">{[30,60,90].map(value => <button key={value} aria-pressed={seconds === value} disabled={!!busy} onClick={() => changeLength(value)}>{value} sec</button>)}</div>
              {!track.builtin && Number.isFinite(trackDuration) && trackDuration > 90 && <div className="choice-group">
                {track.recap && <button aria-pressed={seconds === track.recap.duration} disabled={!!busy} onClick={() => changeLength(track.recap!.duration)}>
                  Recap · {clockLabel(track.recap.duration)}
                </button>}
                <button aria-pressed={seconds === trackDuration} disabled={!!busy} onClick={() => changeLength(trackDuration)}>
                  Full song · {clockLabel(trackDuration)}
                </button>
              </div>}
              {seconds > 90 && plannedDuration + 0.1 < seconds && <p className="range-coverage">
                {clockLabel(plannedDuration)} available. Add {Math.ceil(seconds / 4) - exportBeats.length} more moments to reach {clockLabel(seconds)}.
              </p>}
              {fullDuration > seconds + 0.1 && <label className="checkbox">
                <input type="checkbox" checked={finishSong} disabled={!!busy} onChange={e => { setFinishSong(e.target.checked); invalidate(); }}/>
                Keep the song’s ending ({Math.round(fullDuration)} sec)
              </label>}
            </div>
            <div className="option-block"><h2>Format</h2><div className="choice-group" aria-label="Video format"><button aria-pressed={ratio === 'landscape'} disabled={!!busy} onClick={() => { setRatio('landscape'); invalidate(); }}><span className="ratio-icon wide"/>Wide</button><button aria-pressed={ratio === 'portrait'} disabled={!!busy} onClick={() => { setRatio('portrait'); invalidate(); }}><span className="ratio-icon tall"/>Tall</button></div></div>
            <div className="create-actions">{film ? <><a className="button primary" href={film.url} download={`Kapchagi-2026.${film.extension}`}>Save video</a><button className="underlined" onClick={invalidate}>Keep editing</button></> : <button className="button primary" disabled={!!busy || !exportBeats.length} onClick={() => void createFilm()}>{busy === 'Creating your recap' ? <><LoaderCircle className="spin" size={18}/>Creating… {progress}%</> : 'Create recap'}</button>}<p>{busy === 'Creating your recap' ? 'Keep this tab open while it exports.' : 'Your recap is created on this device.'}</p>{busy === 'Creating your recap' && <button className="underlined" onClick={() => aborter.current?.abort()}>Cancel</button>}</div>
          </aside>
        </div>
      </section>}
      {busy && busy !== 'Creating your recap' && <div className="import-progress" role="status"><LoaderCircle className="spin" size={20}/><span>{busy}{busy === 'Reading photos' ? ` · ${progress}%` : ''}</span>{scanning ? <button className="underlined" onClick={() => aborter.current?.abort()}>Pause</button> : busy !== 'Opening draft' && <button className="icon-button" aria-label="Cancel photo import" onClick={() => aborter.current?.abort()}><X size={20}/></button>}</div>}
    </main>
    <footer className="site-footer"><span>kapchagi © 2026</span></footer>
    {dialog === 'photos' && <Modal title="Your photos" onClose={() => { if (busy) aborter.current?.abort(); setDialog(null); }}>
    <input ref={fileInput} type="file" className="hidden-input" multiple accept="image/*,video/*,.heic,.heif" onChange={event => { void importFiles([...event.target.files || []]); event.target.value = ''; }}/>
    <input ref={el => { folderInput.current = el; el?.setAttribute('webkitdirectory', ''); }} type="file" className="hidden-input" multiple accept="image/*,video/*,.heic,.heif" onChange={event => { void importFiles([...event.target.files || []]); event.target.value = ''; }}/>
      <p className="modal-intro">January 1, 2026 to your latest photo. You can add more months in separate selections.</p><div className="source-choices"><button disabled={!!busy} onClick={() => fileInput.current?.click()}><ImagePlus size={23}/><span>This device</span><Plus size={18}/></button><button disabled={!!busy} onClick={() => setDialog('shortcut')}><Smartphone size={23}/><span>iPhone Shortcut</span><Plus size={18}/></button><button disabled={!!busy} onClick={() => void connectGoogle()}><GoogleMark/><span>Google Photos</span><Plus size={18}/></button><button className="folder-choice" disabled={!!busy} onClick={() => folderInput.current?.click()}><FolderOpen size={23}/><span>A folder / Google Takeout</span><Plus size={18}/></button></div><p className="small-note">Kapchagi checks filenames, screen sizes and image content for screenshots. You can review the picks.</p><p className="small-note">AI picks highlights on your device. The first run downloads a photo model (about 90 MB).</p>{pickerUrl && <div className="google-picking" role="status"><p>{busy}</p><a className="button primary" href={pickerUrl} target="_blank" rel="noreferrer">Open Google Photos</a><p className="small-note">Search for 2026. On a computer, click the first photo and Shift-click the last to select a range (up to 2,000 at a time). Tap Done once, then switch back to Kapchagi.</p><button className="underlined" onClick={() => aborter.current?.abort()}>Cancel</button></div>}{busy && !pickerUrl && <div className="google-picking" role="status"><p>{busy} · {progress}%</p><button className="underlined" onClick={() => aborter.current?.abort()}>Cancel</button></div>}{googleConnected && !busy && <button className="underlined disconnect-google" onClick={() => void disconnectGoogle()}>Disconnect Google Photos</button>}{!user && <a className="underlined sign-in" href="/signin-with-chatgpt?return_to=%2F">Sign in with ChatGPT</a>}{notice && <p className="inline-notice" role="status">{notice}</p>}</Modal>}
    {dialog === 'shortcut' && <Modal title="iPhone Shortcut" onClose={() => setDialog(null)}>
      <p className="modal-intro">Bring in a month or all of 2026 from Apple Photos. Screenshots are skipped.</p>
      <ol className="shortcut-steps">
        <li>On your iPhone, <a className="underlined" href="/Kapchagi.shortcut" download="Kapchagi.shortcut">download Kapchagi</a>. Open the file and tap Add Shortcut.</li>
        <li><a className="underlined" href="shortcuts://run-shortcut?name=Kapchagi">Run Kapchagi</a>, allow Photos access and pick a range. Save the ZIP to <strong>On My iPhone</strong>.</li>
        <li>Choose the ZIP here or AirDrop it to your Mac and choose it there.</li>
      </ol>
      <label className="button primary zip-picker">Choose ZIP
        <input type="file" accept=".zip,application/zip,application/x-zip-compressed" onChange={event => { const zip = event.target.files?.[0]; if (zip) void importFiles([zip]); event.target.value = ''; }}/>
      </label>
      <p className="small-note">Files stay on this device. For large libraries, start with one month and keep this tab open.</p>
      {!project && <p className="small-note">Adding to a recap? <button className="underlined" onClick={() => { setDialog(null); void restore(); }}>Open draft</button> on the original device first.</p>}
      <button className="underlined" onClick={() => setDialog('photos')}>Other ways to add photos</button>
    </Modal>}
    {dialog === 'review' && project && <Modal title={reviewMonth === null ? 'Your moments' : coverage.rows[reviewMonth].name + ' 2026'} onClose={() => setDialog(null)}>
      <p className="modal-intro">{reviewMonth === null ? project.beats.length : coverage.rows[reviewMonth].highlights} {reviewMonth === null ? 'selected' : 'in video'} from {reviewAssets.length}. Tap to add or remove.</p>
      {reviewMonth !== null && <button className="underlined" onClick={() => review()}>All months</button>}
      <div className="review-grid">{reviewAssets.slice(reviewPage * 36, (reviewPage + 1) * 36).map(asset => {
      const included = project.beats.some(beat => beat.assetId === asset.id);
      return <button key={asset.id} className="review-photo" title={asset.manual ? 'Your pick' : asset.excluded ? 'Removed' : asset.visual?.label} aria-pressed={included} aria-label={`${included ? 'Remove' : 'Include'} ${asset.name}`} disabled={!!busy} onClick={() => togglePhoto(asset)}><Media asset={asset} compact/><span className="review-check">{included ? <Check size={18}/> : <Plus size={18}/>}</span><span className="review-date">{new Date(asset.captureTime).toLocaleDateString('en', { month: 'short', day: 'numeric' })}</span></button>;
    })}</div><div className="review-pagination"><button className="underlined" disabled={reviewPage === 0} onClick={() => setReviewPage(page => page - 1)}>Previous</button><span>{reviewPage + 1} / {Math.max(1, Math.ceil(reviewAssets.length / 36))}</span><button className="underlined" disabled={(reviewPage + 1) * 36 >= reviewAssets.length} onClick={() => setReviewPage(page => page + 1)}>Next</button></div><button className="button primary" onClick={() => setDialog(null)}>Done</button></Modal>}
    {dialog === 'about' && <Modal title="Kapchagi" onClose={() => setDialog(null)}><p>Kapchagi uses AI to pick out highlights from your photos and turn them into a yearbook-style video keepsake.</p><p>Choose the moments and music you love, make it your own, and look back on your year.</p></Modal>}
    {dialog === 'edit' && activeBeat && activeAsset && <Modal title={activeAsset.kind === 'video' ? 'Edit clip' : 'Edit photo'} onClose={() => setDialog(null)}><div className="edit-photo">{clipPreview ?? <Media asset={activeAsset}/>}</div><label className="field-label" htmlFor="caption">Caption <span>optional</span></label><input id="caption" value={activeBeat.caption} maxLength={56} placeholder="Add a caption" onChange={event => editBeat({ caption: event.target.value })}/>{activeAsset.kind === 'video' && <label className="checkbox"><input type="checkbox" disabled={!allowClipAudio} checked={allowClipAudio && activeBeat.originalAudio} onChange={event => editBeat({ originalAudio: event.target.checked })}/>{allowClipAudio ? 'Keep the clip’s sound' : 'Clip sound is off in Music'}</label>}<div className="edit-actions"><button className="underlined" onClick={() => { togglePhoto(activeAsset); setDialog(null); }}>Remove {activeAsset.kind === 'video' ? 'clip' : 'photo'}</button><button className="button primary" onClick={() => setDialog(null)}>Done <Check size={16}/></button></div></Modal>}
    <input ref={musicInput} type="file" className="hidden-input" accept="audio/*" onChange={event => { void chooseMusic(event.target.files?.[0]); event.target.value = ''; }}/>
    {/* User-selected music has no speech transcript. */}
    {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
    <audio key={song.url} ref={audio} src={song.url} preload="metadata" onLoadedMetadata={e => setSongLength(e.currentTarget.duration > 0 ? e.currentTarget.duration : Infinity)} onPlay={() => setSongPlaying(true)} onPause={() => setSongPlaying(false)} onEnded={() => setSongPlaying(false)}/>
  </div>;
}

// Only the selected clip owns a video element. Its poster remains visible
// while the browser opens the locally saved original and seeks to the cut.
function ClipPreview({ asset, hold, trimStartMs }: {
  asset: LocalAssetManifest; hold: number; trimStartMs: number;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const visible = useVisibleMedia(player);
  const played = useRef(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const video = player.current;
    if (!video || !visible) return;
    const controller = new AbortController();
    const { signal } = controller;
    let release: (() => void) | undefined;
    let start = 0;
    const fail = () => { if (!signal.aborted) setFailed(true); };
    const play = () => { void video.play().catch(() => { /* Native controls allow manual playback. */ }); };
    const replay = () => {
      video.pause();
      video.currentTime = start;
      if (++played.current < 2) play();
    };
    const loop = () => {
      if (!video.paused && !video.seeking && video.currentTime >= start + hold) replay();
    };
    const ready = async () => {
      try {
        start = await cueClip(video, asset.visual, hold, trimStartMs, signal);
        signal.throwIfAborted();
        video.ontimeupdate = loop;
        video.onended = replay;
        if (!played.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) play();
      } catch { fail(); }
    };
    const timer = setTimeout(async () => {
      try {
        const media = await openAssetMedia(asset);
        if (signal.aborted) { media.release(); return; }
        release = media.release;
        video.muted = true;
        video.addEventListener('loadeddata', ready, { once: true, signal });
        video.addEventListener('error', fail, { signal });
        video.src = media.url;
      } catch { fail(); }
    }, 100);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (!video.paused) played.current = 2;
      video.onended = video.ontimeupdate = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      release?.();
    };
  }, [asset, hold, trimStartMs, failed, visible]);
  if (failed) return <span className="missing-photo">Clip unavailable. Add the original video again.</span>;
  return <video ref={player} poster={asset.previewIsImage ? asset.previewUrl : undefined} aria-label={`Clip preview, ${asset.name}`}
    muted playsInline controls preload="auto" style={{ objectFit: 'contain' }}/>;
}

function Media({ asset, compact = false, thumbnailOnly = false }: { asset?: LocalAssetManifest; compact?: boolean; thumbnailOnly?: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const [preview, setPreview] = useState<{ key: string; url: string } | null>(null);
  const key = !compact && !thumbnailOnly ? asset?.mediaKey : undefined;
  const kind = asset?.kind, source = asset?.source;
  const fingerprint = asset?.visual?.fingerprint, frameFraction = asset?.visual?.frameFraction;
  const width = asset?.width ?? 0, height = asset?.height ?? 0;
  useEffect(() => {
    if (!key || !kind || !source) return;
    const controller = new AbortController();
    let url: string | undefined;
    // Keep showing the small poster while preparing a single screen-size preview.
    // Debounce rapid scrubbing and never put full camera originals in the DOM.
    const timer = setTimeout(async () => {
      try {
        const media = await storedMedia(key);
        if (!media || controller.signal.aborted) return;
        const fullSize = await editorPreview(media.blob, { kind, source, width, height, fingerprint, frameFraction }, controller.signal);
        if (!controller.signal.aborted) {
          url = URL.createObjectURL(fullSize);
          setPreview({ key, url });
        }
      } catch { /* Keep the existing thumbnail. */ }
    }, 140);
    return () => { clearTimeout(timer); controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [key, kind, source, width, height, fingerprint, frameFraction]);
  const full = key && preview?.key === key ? preview.url : undefined;
  const url = full && full !== failedUrl ? full : asset?.previewUrl;
  if (!url || !asset || url === failedUrl) return <span className="missing-photo"><ImagePlus size={24}/>{!compact && "Preview unavailable. Add the original again."}</span>;
  if (asset.kind === 'video' && !asset.previewIsImage && url === asset.previewUrl) return <video src={url} muted playsInline preload="metadata" aria-label={asset.name}/>;
  // eslint-disable-next-line @next/next/no-img-element
  const image = <img key={url} onError={() => setFailedUrl(url)} src={url} alt={compact ? '' : asset.name} loading={compact ? 'lazy' : 'eager'}/>;
  return compact && asset.kind === 'video' ? <>{image}<Play className="clip-badge" aria-hidden="true" fill="currentColor" size={20}/></> : image;
}
function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; const element = ref.current; element?.showModal(); return () => { element?.close(); previous?.focus(); }; }, []);
  return <dialog ref={ref} className="modal" onCancel={event => { event.preventDefault(); onClose(); }}><button className="modal-close icon-button" aria-label="Close dialog" onClick={onClose}><X size={22}/></button><h2>{title}</h2>{children}</dialog>;
}
function GoogleMark() { return <svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21.6 12.2c0-.7-.1-1.5-.2-2.2H12v4h5.4a4.6 4.6 0 0 1-2 3v2.5h3.3c2-1.8 2.9-4.3 2.9-7.3ZM12 22c2.7 0 5-1 6.7-2.5L15.4 17A6 6 0 0 1 6 14H2.6v2.6A10 10 0 0 0 12 22ZM6 14a6 6 0 0 1 0-4V7.4H2.6a10 10 0 0 0 0 9.2L6 14ZM12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.8A10 10 0 0 0 2.6 7.4L6 10a6 6 0 0 1 6-4Z"/></svg>; }
