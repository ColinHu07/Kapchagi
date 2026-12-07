"use client";

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X, Plus, Play, Pause, Check, ChevronDown, ImagePlus, FolderOpen, LoaderCircle } from 'lucide-react';
import { createStoryProject } from './lib/story-engine';
import { loadLatestLocalProject, saveLocalProject } from './lib/local-project-store';
import { isSupported, readMediaDescriptor } from './lib/browser-import';
import { googleJson, pickGooglePhotos } from './lib/google-photos-client';
import { flowUrl, startFlow } from './lib/google-picker-flow';
import { analyzeMedia } from './lib/analyze-media';
import { renderBrowserFilm, type BrowserFilm } from './lib/browser-render';
import type { LocalAssetManifest, OutputRatio, StoryBeat, StoryProject } from './lib/types';

type UserSummary = { displayName: string; email: string } | null;
type DialogName = 'photos' | 'about' | 'edit' | null;
const DEFAULT_SONG = { name: 'Piano', url: '/audio/piano.mp3', builtin: true };
const SAMPLE = [
  { name: 'Coast', url: '/sample/coast.webp', date: '2026-07-12T12:00:00Z', width: 1100, height: 729 },
  { name: 'Picnic', url: '/sample/picnic.webp', date: '2026-08-18T12:00:00Z', width: 1100, height: 739 },
];

export function KapchagiStudio({ user }: { user: UserSummary }) {
  const [project, setProject] = useState<StoryProject | null>(null);
  const [assets, setAssets] = useState<LocalAssetManifest[]>([]);
  const [selected, setSelected] = useState(0);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [notice, setNotice] = useState('');
  const [googleConnected, setGoogleConnected] = useState(false);
  const [pickerUrl, setPickerUrl] = useState('');
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState(0);
  const [seconds, setSeconds] = useState(30);
  const [ratio, setRatio] = useState<OutputRatio>('landscape');
  const [song, setSong] = useState(DEFAULT_SONG);
  const [songPlaying, setSongPlaying] = useState(false);
  const [film, setFilm] = useState<BrowserFilm | null>(null);
  const [excluded, setExcluded] = useState(0);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const musicInput = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const aborter = useRef<AbortController | null>(null);
  const objectUrls = useRef(new Set<string>());
  const activeBeat = project?.beats[Math.min(selected, Math.max(0, project.beats.length - 1))];
  const activeAsset = assets.find(asset => asset.id === activeBeat?.assetId);
  const sample = assets.length > 0 && assets.every(asset => asset.source === 'demo');

  useEffect(() => {
    folderInput.current?.setAttribute('webkitdirectory', '');
    const urls = objectUrls.current;
    return () => { aborter.current?.abort(); urls.forEach(url => URL.revokeObjectURL(url)); };
  }, []);
  useEffect(() => {
    if (!project || sample) return;
    const timer = setTimeout(() => { void saveLocalProject(project, assets).catch(() => undefined); }, 500);
    return () => clearTimeout(timer);
  }, [project, assets, sample]);
  useEffect(() => {
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); }
    }), { threshold: 0.08 });
    document.querySelectorAll('[data-reveal]').forEach(element => observer.observe(element));
    return () => observer.disconnect();
  }, [project]);

  useEffect(() => {
    const result = new URLSearchParams(location.search).get('google');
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
    return () => { active = false; };
  }, []);
  function invalidate() { if (film) URL.revokeObjectURL(film.url); setFilm(null); }
  function remember(url: string) { objectUrls.current.add(url); return url; }
  async function importFiles(files: File[]) {
    if (busy) return;
    const supported = files.filter(isSupported);
    if (!supported.length) { setNotice('Choose photos or videos from your camera roll.'); return; }
    setDialog(null); setBusy('Reading photos'); setNotice(''); setProgress(0);
    try {
      const descriptors = [];
      const urls = new Map<string, string>();
      let skipped = 0;
      for (let index = 0; index < supported.length; index++) {
        const file = supported[index];
        const id = crypto.randomUUID();
        const url = remember(URL.createObjectURL(file));
        const descriptor = await readMediaDescriptor(file, id, url);
        const video = descriptor.mimeType.startsWith('video/');
        const cameraPhoto = !!descriptor.camera && !/screenshot|screen[ _-]?shot|screen[ _-]?record/i.test(file.name);
        if ((!video && !cameraPhoto) || descriptor.captureTime < '2026-01-01' || !descriptor.width || !descriptor.height) {
          skipped++; URL.revokeObjectURL(url); objectUrls.current.delete(url);
        } else { descriptors.push(descriptor); urls.set(id, url); }
        setProgress(Math.round((index + 1) / supported.length * 95));
      }
      if (!descriptors.length) throw new Error('No eligible photos found. Choose camera photos with capture metadata, or videos, from January 1, 2026 onward. Screenshots are excluded.');
      const analyzed = analyzeMedia(descriptors, 2026);
      const imported = analyzed.map(asset => {
        const previous = !sample && assets.find(other => other.name === asset.name && other.size === asset.size && other.captureTime === asset.captureTime);
        return { ...asset, previewUrl: urls.get(asset.id), id: previous ? previous.id : asset.id };
      });
      const nextAssets = sample ? imported : [...assets.filter(asset => !imported.some(item => item.id === asset.id)), ...imported];
      const reconnecting = project && !sample && imported.every(asset => assets.some(previous => previous.id === asset.id));
      const next = reconnecting ? project : createStoryProject(nextAssets, 2026, Intl.DateTimeFormat().resolvedOptions().timeZone);
      setAssets(nextAssets); setProject(next); setSelected(0); setExcluded(value => value + skipped); invalidate();
      if (skipped) setNotice(`${skipped} files skipped: screenshots, missing camera metadata, dates before 2026, or unsupported formats.`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) { setNotice(error instanceof Error ? error.message : 'These files could not be opened. Please try again.'); }
    finally { setBusy(''); }
  }
  function loadSample() {
    const demoAssets: LocalAssetManifest[] = SAMPLE.map((item, index) => ({ id: `sample-${index}`, name: item.name, source: 'demo', kind: 'image', mimeType: 'image/webp', size: 0, captureTime: item.date, width: item.width, height: item.height, durationMs: 0, previewUrl: item.url, color: '#75836a', tags: [], qualityScore: 1, eventId: `sample-${index}`, quarter: 3 }));
    const next = createStoryProject(demoAssets, 2026, Intl.DateTimeFormat().resolvedOptions().timeZone);
    setAssets(demoAssets); setProject(next); setSelected(0); setExcluded(0); invalidate(); setNotice('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  async function restore() {
    try {
      const saved = await loadLatestLocalProject();
      if (!saved) { setNotice('No saved scrapbook on this device yet.'); return; }
      setProject(saved.project); setAssets(saved.assets); setSelected(0); invalidate();
      setNotice('Your edit is restored. Add the original files again to preview or export.');
    } catch { setNotice('This browser could not open the saved scrapbook.'); }
  }
  async function connectGoogle() {
    if (busy) return;
    const flow = crypto.randomUUID();
    try { startFlow(localStorage, flow); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Allow website storage to connect Google Photos.'); return; }
    // Navigate immediately during the tap. No blank tab waiting on its opener.
    const popup = window.open(flowUrl(flow), '_blank');
    const controller = new AbortController(); aborter.current = controller;
    setNotice(''); setBusy('Connecting Google Photos'); setProgress(0);
    try {
      const result = await pickGooglePhotos({ flow, popup, signal: controller.signal, progress: (message, value) => { setBusy(message); setProgress(value); }, picker: setPickerUrl, remember });
      const merged = sample ? result.assets : [...assets.filter(asset => !result.assets.some(item => item.id === asset.id)), ...result.assets];
      setAssets(merged); setProject(createStoryProject(merged, 2026, Intl.DateTimeFormat().resolvedOptions().timeZone));
      setSelected(0); setExcluded(value => value + result.skipped); setGoogleConnected(true); setDialog(null); invalidate();
      if (result.skipped || result.failed) setNotice([result.skipped ? `${result.skipped} files skipped by the date and camera filter.` : '', result.failed ? `${result.failed} files could not be downloaded. You can choose them again.` : ''].filter(Boolean).join(' '));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch(error) { if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : 'Google Photos could not finish. Please try again.'); }
    finally { setBusy(''); setPickerUrl(''); aborter.current = null; }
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
      const result = await renderBrowserFilm({ beats: project.beats, assets, ratio, seconds, musicUrl: song.url, signal: controller.signal, onProgress: setProgress });
      remember(result.url); setFilm(result);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setNotice(error instanceof Error ? error.message : 'The export stopped. Please try again.');
    } finally { setBusy(''); aborter.current = null; }
  }
  async function chooseMusic(file?: File) {
    if (!file) return;
    if (file.size > 40 * 1024 * 1024) { setNotice('Choose a song smaller than 40 MB.'); return; }
    audio.current?.pause(); setSongPlaying(false); invalidate();
    setSong({ name: file.name.replace(/\.[^.]+$/, ''), url: remember(URL.createObjectURL(file)), builtin: false });
  }
  const latest = assets.map(asset => asset.captureTime).sort().at(-1);

  return <div className={`kapchagi ${project ? 'has-project' : ''}`}>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="site-header">
      <button className="wordmark" onClick={() => { if (!busy) { setProject(null); setNotice(''); } }} aria-label="Kapchagi home">kapchagi</button>
      <nav aria-label="Main navigation"><button onClick={() => setDialog('about')}>About</button>{project ? <button disabled={!!busy} onClick={() => setDialog('photos')}>Add photos <Plus size={16}/></button> : <button onClick={restore}>Open draft</button>}</nav>
    </header>
    {notice && <div className="notice" role="status"><span>{notice}</span><button className="icon-button" aria-label="Dismiss notice" onClick={() => setNotice('')}><X size={18}/></button></div>}
    <main id="main">
      {!project ? <>
        <section className="home-hero" aria-label="Create a yearly recap">
          <div className="hero-copy">
            <h1>Your 2026,<br/>in photos.</h1>
            <p>A scrapbook from your camera roll.</p>
            <div className="hero-actions"><button className="button primary" disabled={!!busy} onClick={() => setDialog('photos')}>Start your recap</button><button className="underlined" disabled={!!busy} onClick={loadSample}>Try a sample</button></div>
          </div>
          <div className={`photo-collage ${dragging ? 'dragging' : ''}`} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); void importFiles([...event.dataTransfer.files]); }}>
            <figure className="photo-print print-coast"><span className="paper-tape"/>
              {/* Static sample images are already compressed and served locally. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/sample/coast.webp" width="1100" height="733" alt="A quiet afternoon by the sea" fetchPriority="high"/><figcaption>by the sea</figcaption></figure>
            <figure className="photo-print print-picnic">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/sample/picnic.webp" width="1100" height="733" alt="Friends sharing a picnic in the park"/><figcaption>an ordinary sunday</figcaption></figure>
            <span className="sample-note">sample photos</span>
          </div>
        </section>
        <section className="start-section" data-reveal aria-labelledby="start-title">
          <div><h2 id="start-title">Photos. Music. Done.</h2><p>From January 1 to your latest photo.</p></div>
          <div className="start-options"><button onClick={() => setDialog('photos')}>Choose photos <Plus size={20}/></button><button onClick={loadSample}>See a sample <Play size={18}/></button></div>
        </section>
      </> : <section className="scrapbook" aria-label="Scrapbook editor">
        <div className="scrapbook-heading"><div><h1>Your 2026.</h1><p>{sample ? 'Sample scrapbook' : `${assets.length} photos & videos`}</p></div><button className="underlined" disabled={!!busy} onClick={() => setDialog('photos')}>Add photos</button></div>
        <div className="editor-layout">
          <div className="preview-area">
            <div className={`scrapbook-preview ${ratio}`}>
              {/* Captions are rendered into the movie; user video speech has no transcript. */}
              {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
              {film ? <video className="finished-film" src={film.url} controls playsInline aria-label="Your recap"/> : activeAsset?.previewUrl ? <button className="preview-edit" disabled={!!busy} onClick={() => setDialog('edit')} aria-label="Edit selected photo"><Media asset={activeAsset} crop={ratio === 'portrait' ? activeBeat?.cropPortrait.x : activeBeat?.cropLandscape.x}/>{activeBeat?.caption && <span className="photo-caption">{activeBeat.caption}</span>}</button> : <div className="preview-empty"><ImagePlus size={34}/><p>{project.beats.length ? 'Add your original files to preview.' : 'Add a photo to start.'}</p><button className="underlined" onClick={() => setDialog('photos')}>Choose photos</button></div>}
            </div>
            <div className="preview-meta"><span>{film ? 'Your recap' : sample ? 'Sample photos' : 'Tap a photo to edit'}</span><span>{film ? `${Math.round(film.duration)} sec` : `${project.beats.length} selected`}</span></div>
            <div className="photo-strip" aria-label="Selected photos">{project.beats.map((beat, index) => <button key={beat.id} aria-label={`Select photo ${index + 1}`} aria-pressed={selected === index} disabled={!!busy} onClick={() => { setSelected(index); invalidate(); }}><Media asset={assets.find(asset => asset.id === beat.assetId)} compact/><span>{index + 1}</span></button>)}<button className="add-photo" aria-label="Add photos to scrapbook" disabled={!!busy} onClick={() => setDialog('photos')}><Plus size={22}/></button></div>
          </div>
          <aside className="recap-options" aria-label="Recap options">
            <div className="option-block"><div className="option-label"><h2>Photos</h2><button className="underlined" disabled={!!busy} onClick={() => setDialog('photos')}>Add</button></div><p className="date-range">Jan 1, 2026 — {latest ? new Date(latest).toLocaleDateString('en', { month: 'short', day: 'numeric' }) : 'Latest'}</p><details className="photo-details"><summary>Camera photos & videos <ChevronDown size={15}/></summary><p>Screenshots and images without camera metadata are skipped. Highlights are selected across the date range.{excluded > 0 ? ` ${excluded} files skipped.` : ''}</p></details></div>
            <div className="option-block"><div className="option-label"><h2>Music</h2><button className="underlined" disabled={!!busy} onClick={() => musicInput.current?.click()}>Change</button></div><div className="song-row"><button className="song-play icon-button" aria-label={songPlaying ? 'Pause music' : 'Play music'} onClick={async () => { if (songPlaying) audio.current?.pause(); else try { await audio.current?.play(); } catch { setNotice('This song cannot be played in your browser. Choose an MP3 or WAV file.'); } }} disabled={!!busy}>{songPlaying ? <Pause size={17}/> : <Play size={17}/>}</button><div><span title={song.name}>{song.name}</span><small>{song.builtin ? 'Included instrumental' : 'Your song'}</small></div></div>{!song.builtin && <button className="reset-song" disabled={!!busy} onClick={() => { audio.current?.pause(); setSong(DEFAULT_SONG); invalidate(); }}>Use included music</button>}</div>
            <div className="option-block"><div className="option-label"><h2>Length</h2><span className="secondary">up to</span></div><div className="choice-group" aria-label="Recap length">{[30,60,90].map(value => <button key={value} aria-pressed={seconds === value} disabled={!!busy} onClick={() => { setSeconds(value); invalidate(); }}>{value} sec</button>)}</div></div>
            <div className="option-block"><h2>Format</h2><div className="choice-group" aria-label="Video format"><button aria-pressed={ratio === 'landscape'} disabled={!!busy} onClick={() => { setRatio('landscape'); invalidate(); }}><span className="ratio-icon wide"/>Wide</button><button aria-pressed={ratio === 'portrait'} disabled={!!busy} onClick={() => { setRatio('portrait'); invalidate(); }}><span className="ratio-icon tall"/>Tall</button></div></div>
            <div className="create-actions">{film ? <><a className="button primary" href={film.url} download={`Kapchagi-2026.${film.extension}`}>Save video</a><button className="underlined" onClick={invalidate}>Keep editing</button></> : <button className="button primary" disabled={!!busy || !project.beats.length} onClick={() => void createFilm()}>{busy === 'Creating your recap' ? <><LoaderCircle className="spin" size={18}/>Creating… {progress}%</> : 'Create recap'}</button>}<p>{busy === 'Creating your recap' ? 'Keep this tab open while it exports.' : 'Your recap is created on this device.'}</p>{busy === 'Creating your recap' && <button className="underlined" onClick={() => aborter.current?.abort()}>Cancel</button>}</div>
          </aside>
        </div>
      </section>}
      {busy && busy !== 'Creating your recap' && <div className="import-progress" role="status"><LoaderCircle className="spin" size={20}/><span>{busy}{busy === 'Reading photos' ? ` · ${progress}%` : ''}</span></div>}
    </main>
    <footer className="site-footer"><span>kapchagi © 2026</span></footer>
    {dialog === 'photos' && <Modal title="Your photos" onClose={() => { if (busy) aborter.current?.abort(); setDialog(null); }}><p className="modal-intro">January 1, 2026 to your latest photo.</p><div className="source-choices"><button disabled={!!busy} onClick={() => fileInput.current?.click()}><ImagePlus size={23}/><span>This device</span><Plus size={18}/></button><button disabled={!!busy} onClick={() => void connectGoogle()}><GoogleMark/><span>Google Photos</span><Plus size={18}/></button><button className="folder-choice" disabled={!!busy} onClick={() => folderInput.current?.click()}><FolderOpen size={23}/><span>A folder / Google Takeout</span><Plus size={18}/></button></div><p className="small-note">Camera photos and videos only. Screenshots are skipped.</p>{pickerUrl && <div className="google-picking" role="status"><p>{busy}</p><a className="button primary" href={pickerUrl} target="_blank" rel="noreferrer">Open Google Photos</a><p className="small-note">Choose your 2026 photos, tap Done, then return here.</p><button className="underlined" onClick={() => aborter.current?.abort()}>Cancel</button></div>}{busy && !pickerUrl && <div className="google-picking" role="status"><p>{busy} · {progress}%</p><button className="underlined" onClick={() => aborter.current?.abort()}>Cancel</button></div>}{googleConnected && !busy && <button className="underlined disconnect-google" onClick={() => void disconnectGoogle()}>Disconnect Google Photos</button>}{!user && <a className="underlined sign-in" href="/signin-with-chatgpt?return_to=%2F">Sign in with ChatGPT</a>}{notice && <p className="inline-notice" role="status">{notice}</p>}</Modal>}
    {dialog === 'about' && <Modal title="Kapchagi" onClose={() => setDialog(null)}><p>A yearly recap from your own photos and music.</p><p>Choose photos from 2026, adjust the selection, and save a video. Highlights and the finished video are created on your device.</p><p className="small-note">Google shares only the photos you select. You can disconnect it in the photo chooser.</p><div className="credits"><p>Design reference: <a href="https://rumahjaime.com" target="_blank" rel="noreferrer">Rumah Jaime</a></p><p>Sample photos: <a href="https://unsplash.com/photos/a-group-of-people-sitting-on-the-grass-T6u2WbHBHuA" target="_blank" rel="noreferrer">Yifei Wong</a> & <a href="https://unsplash.com/photos/a-view-of-the-ocean-from-the-shore-of-a-beach-p6jlhK4K41g" target="_blank" rel="noreferrer">Megan Nixon</a></p><p>Type: Kalam & Gaegu. Included music: original instrumental.</p></div></Modal>}
    {dialog === 'edit' && activeBeat && activeAsset && <Modal title="Edit photo" onClose={() => setDialog(null)}><div className="edit-photo"><Media asset={activeAsset}/></div><label className="field-label" htmlFor="caption">Caption <span>optional</span></label><input id="caption" value={activeBeat.caption} maxLength={56} placeholder="Add a caption" onChange={event => editBeat({ caption: event.target.value })}/><label className="field-label" htmlFor="crop">Crop position</label><input id="crop" type="range" min="0" max="100" value={ratio === 'portrait' ? activeBeat.cropPortrait.x : activeBeat.cropLandscape.x} onChange={event => { const key = ratio === 'portrait' ? 'cropPortrait' : 'cropLandscape'; editBeat({ [key]: { ...activeBeat[key], x: Number(event.target.value) } }); }}/>{activeAsset.kind === 'video' && <label className="checkbox"><input type="checkbox" checked={activeBeat.originalAudio} onChange={event => editBeat({ originalAudio: event.target.checked })}/>Keep the clip’s sound</label>}<div className="edit-actions"><button className="underlined" onClick={() => { setProject(value => value && { ...value, revision: value.revision + 1, beats: value.beats.filter(beat => beat.id !== activeBeat.id) }); setSelected(0); invalidate(); setDialog(null); }}>Remove photo</button><button className="button primary" onClick={() => setDialog(null)}>Done <Check size={16}/></button></div></Modal>}
    <input ref={fileInput} type="file" className="hidden-input" multiple accept="image/*,video/*,.heic,.heif" onChange={event => { void importFiles([...event.target.files || []]); event.target.value = ''; }}/>
    <input ref={folderInput} type="file" className="hidden-input" multiple accept="image/*,video/*,.heic,.heif" onChange={event => { void importFiles([...event.target.files || []]); event.target.value = ''; }}/>
    <input ref={musicInput} type="file" className="hidden-input" accept="audio/*" onChange={event => { void chooseMusic(event.target.files?.[0]); event.target.value = ''; }}/>
    {/* User-selected music has no speech transcript. */}
    {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
    <audio ref={audio} src={song.url} preload="metadata" onPlay={() => setSongPlaying(true)} onPause={() => setSongPlaying(false)} onEnded={() => setSongPlaying(false)}/>
  </div>;
}

function Media({ asset, compact = false, crop = 50 }: { asset?: LocalAssetManifest; compact?: boolean; crop?: number }) {
  if (!asset?.previewUrl) return <span className="missing-photo"><ImagePlus size={24}/></span>;
  if (asset.kind === 'video') return <video src={asset.previewUrl} muted playsInline preload="metadata" style={{ objectPosition: `${crop}% 50%` }} aria-label={asset.name}/>;
  // Local blob previews never pass through a remote image optimizer.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={asset.previewUrl} alt={compact ? '' : asset.name} style={{ objectPosition: `${crop}% 50%` }} loading={compact ? 'lazy' : 'eager'}/>;
}
function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; const element = ref.current; element?.showModal(); return () => { element?.close(); previous?.focus(); }; }, []);
  return <dialog ref={ref} className="modal" onCancel={event => { event.preventDefault(); onClose(); }}><button className="modal-close icon-button" aria-label="Close dialog" onClick={onClose}><X size={22}/></button><h2>{title}</h2>{children}</dialog>;
}
function GoogleMark() { return <svg width="23" height="23" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21.6 12.2c0-.7-.1-1.5-.2-2.2H12v4h5.4a4.6 4.6 0 0 1-2 3v2.5h3.3c2-1.8 2.9-4.3 2.9-7.3ZM12 22c2.7 0 5-1 6.7-2.5L15.4 17A6 6 0 0 1 6 14H2.6v2.6A10 10 0 0 0 12 22ZM6 14a6 6 0 0 1 0-4V7.4H2.6a10 10 0 0 0 0 9.2L6 14ZM12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.8A10 10 0 0 0 2.6 7.4L6 10a6 6 0 0 1 6-4Z"/></svg>; }
