import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, ArrowUpRight, Check, Download, Film, FolderOpen, ImagePlus, LoaderCircle, Music2, Settings2, Upload, X, Play, Pause, Plus, Grid2X2 } from 'lucide-react';
import './style.css';

const initial = { assets: [], connections: {}, busy: null, progress: {}, result: null, music: null };
const duration = seconds => `${Math.floor(Math.max(0, seconds || 0) / 60)}:${String(Math.floor(Math.max(0, seconds || 0) % 60)).padStart(2, '0')}`;

function App() {
  const [state, setState] = useState(initial);
  const [clientError, setClientError] = useState(() => window.yearloom ? '' : 'Open Kapchagi using the desktop launcher to connect accounts and render movies.');
  const [tab, setTab] = useState('film');
  const [showExcluded, setShowExcluded] = useState(false);
  const [settings, setSettings] = useState(false);
  const [googleId, setGoogleId] = useState('');
  const [googleSecret, setGoogleSecret] = useState('');
  const [mode, setMode] = useState('local');
  const [seconds, setSeconds] = useState(60);
  const [title, setTitle] = useState('My 2026');
  const [brief, setBrief] = useState('');
  const [editing, setEditing] = useState(null);
  const [caption, setCaption] = useState('');
  const [swap, setSwap] = useState('');
  const [keepAudio, setKeepAudio] = useState(false);
  const videoRef = useRef(null);
  useEffect(() => {
    if (!window.yearloom) return;
    window.yearloom.call('state').then(value => { setState(value); if (value.title !== 'Our little year') setTitle(value.title); if (value.result?.mode === 'ChatGPT edit') setMode('ai'); setGoogleId(value.googleClientId); }).catch(error => setClientError(error.message));
    return window.yearloom.subscribe(setState);
  }, []);
  useEffect(() => {
    if (!settings && editing === null) return;
    const previousFocus = document.activeElement;
    const dialog = document.querySelector('[role="dialog"]');
    const focusable = () => [...dialog.querySelectorAll('button:not(:disabled), input, select, textarea, summary, a[href]')];
    focusable()[0]?.focus();
    const handleKey = event => {
      if (event.key === 'Escape') { setSettings(false); setGoogleSecret(''); setEditing(null); }
      if (event.key !== 'Tab') return;
      const controls = focusable(), first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', handleKey);
    return () => { document.removeEventListener('keydown', handleKey); previousFocus?.focus(); };
  }, [settings, editing]);
  const call = async (action, payload) => {
    setClientError('');
    try { const next = await window.yearloom.call(action, payload); setState(next); return next; }
    catch (error) { setClientError(error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')); return null; }
  };
  const busy = Boolean(state.busy);
  const needsRender = state.dirty || (state.result && title !== state.result.title);
  const ready = state.recap?.count > 0 && state.ffmpegReady && (mode === 'local' || state.connections.chatgpt?.plan);
  const byId = new Map(state.assets.map(asset => [asset.id, asset]));
  const connectGoogle = () => state.googleConfigured ? call('googleConnect') : setSettings(true);
  const generate = reuse => call('generate', { title, brief, mode, seconds, reuse });
  const openScene = index => {
    const scene = state.result.scenes[index];
    setEditing(index); setCaption(scene.caption); setSwap(scene.assetId); setKeepAudio(scene.originalAudio);
    if (videoRef.current) videoRef.current.currentTime = scene.start;
  };
  const closeSettings = () => { setSettings(false); setGoogleSecret(''); };
  const navigateTabs = event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'film' : event.key === 'End' ? 'photos' : tab === 'film' ? 'photos' : 'film';
    setTab(next);
    event.currentTarget.parentElement.querySelectorAll('button')[next === 'film' ? 0 : 1]?.focus();
  };
  return <div className="app-shell">
    <header className="topbar">
      <a className="wordmark" href="#top" aria-label="Kapchagi home">kapchagi</a>
      
      <div className="header-right"><button className="icon-button" aria-label="Settings" onClick={() => setSettings(true)}><Settings2 size={19}/></button></div>
    </header>
    <main id="top">
      <div className="page-heading"><h1>Your 2026.</h1><p>{state.assets.length ? `${state.assets.length} photos & videos` : 'A scrapbook from your camera roll.'}</p></div>
      {(state.error || clientError || state.notice) && <div className={`notice ${state.error || clientError ? 'error' : ''}`} role={state.error || clientError ? 'alert' : 'status'}>{clientError || state.error || state.notice}</div>}
      {busy && <div className="progress-panel" role="status"><div className="progress-info"><LoaderCircle className="spin" size={18}/><strong>{state.progress.label || 'Getting ready…'}</strong><span>{state.progress.percent > 0 ? `${state.progress.percent}%` : ''}</span><button onClick={() => call('cancel')}>Cancel</button></div><progress aria-label="Task progress" max="100" value={state.progress.percent || undefined}/></div>}
      <section className="workspace">
        <div className="preview-panel">
          <div className="preview-toolbar"><div className="view-tabs" role="tablist" aria-label="Project view"><button role="tab" onKeyDown={navigateTabs} tabIndex={tab === 'film' ? 0 : -1} aria-selected={tab === 'film'} aria-controls="project-view" onClick={() => setTab('film')}><Film size={15}/>Film</button><button role="tab" onKeyDown={navigateTabs} tabIndex={tab === 'photos' ? 0 : -1} aria-selected={tab === 'photos'} aria-controls="project-view" onClick={() => setTab('photos')}><Grid2X2 size={15}/>Photos <span>{state.assets.length}</span></button></div><span className="format-label">16:9 <span>·</span> 720p</span></div>
          <div id="project-view" role="tabpanel" aria-label={tab === 'film' ? 'Film preview' : 'Photo library'}>
          {tab === 'film' ? <>
            {/* Scene captions are burned into the rendered movie; imported clip speech has no transcript. */}
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            {state.result ? <div className="film-wrap"><video key={state.result.id} ref={videoRef} src={state.result.url} controls playsInline preload="metadata" aria-label="Your generated scrapbook"/><div className="film-meta"><span>{duration(state.result.duration)} / {state.result.scenes.length} scenes / {state.result.mode}</span>{needsRender && <span className="unsaved">Changes need rendering</span>}</div></div> : <div className={`film-cover ${state.assets.some(a => a.eligible) ? 'has-photos' : ''}`} aria-label="Recap cover preview">
              
              {state.assets.some(a => a.eligible) ? <div className="cover-photos">{state.assets.filter(a => a.eligible).slice(0,3).map((asset, index) => <img key={asset.id} src={asset.thumb} alt={`Memory ${index + 1}`}/>)}</div> : <div className="desktop-collage"><figure><img src="/sample/coast.webp" alt="Sample: an afternoon by the sea"/><figcaption>by the sea</figcaption></figure><figure><img src="/sample/picnic.webp" alt="Sample: a picnic in the park"/><figcaption>an ordinary sunday</figcaption></figure></div>}

            </div>}
            {!state.result && <div className="preview-caption"><p>{state.assets.length ? 'Create your recap to see the full video.' : 'Sample photos. Add yours to begin.'}</p></div>}
          </> : <div className="library-view">
            <div className="library-heading"><div><h2>Your photos</h2><p>{state.recap?.count || 0} eligible · {state.recap?.excludedImages || 0} images excluded</p></div><button className="icon-button" aria-label="Add photos" disabled={busy} onClick={() => call('import')}><Plus size={20}/></button></div>
            {state.assets.length > 0 && <label className="checkbox-label"><input type="checkbox" checked={showExcluded} onChange={e => setShowExcluded(e.target.checked)}/>Show excluded & out-of-range files</label>}
            {state.assets.length ? <div className="library-grid">{state.assets.filter(a => showExcluded || a.eligible).map(a => <figure key={a.id}><img loading="lazy" src={a.thumb} alt={a.name}/><figcaption><span>{a.name}</span><small>{a.eligible ? new Date(a.captureTime).toLocaleDateString('en',{month:'short',day:'numeric'}) : a.photoOrigin === 'screenshot' ? 'Screenshot · excluded' : a.photoOrigin === 'unknown' ? 'No camera metadata' : 'Outside recap range'}</small></figcaption></figure>)}</div> : <div className="library-empty"><ImagePlus size={32}/><h3>Start with your camera roll.</h3><p>Import photos and videos to build your recap.</p><button className="subtle-button" disabled={busy} onClick={() => call('import')}>This device</button></div>}
          </div>}
          </div>
          <Soundtrack music={state.music} busy={busy} call={call}/>
          {state.result && <div className="result-actions"><button className="export-button" disabled={busy || needsRender} onClick={() => call('export')}><Download size={17}/> Export MP4</button><button className="subtle-button" disabled={busy} onClick={() => generate(true)}><Film size={16}/>{needsRender ? 'Render changes' : 'Re-render this edit'}</button></div>}
        </div>
        <aside className="create-panel" aria-label="Film setup">
          
          <section className="setup-section"><div className="section-label"><h3>Photos</h3>{state.recap?.count > 0 && <Check size={16}/>}</div>
            <button className="connection-button" disabled={busy} onClick={connectGoogle}><ImagePlus size={18}/>{state.connections.google ? 'Google Photos connected' : 'Connect Google Photos'}<ArrowUpRight size={16}/></button>
            <div className="secondary-imports"><button disabled={busy} onClick={() => call('import')}><Upload size={14}/>This device</button><button disabled={busy} onClick={() => call('import', {folder:true})}><FolderOpen size={14}/>Folder</button></div>
            <div className="date-range"><span>JAN 01, 2026</span><ArrowRight size={13}/><span>{state.recap?.end ? new Date(state.recap.end).toLocaleDateString('en',{month:'short',day:'2-digit'}).toUpperCase() : 'LATEST PHOTO'}</span></div>
            <p className="filter-note">Camera photos & videos. No screenshots.</p>
            {state.assets.length > 0 && <button className="library-link" onClick={() => setTab('photos')}>{state.assets.length} added <span>{state.recap?.count || 0} eligible <ArrowRight size={13}/></span></button>}
          </section>
          <section className="setup-section"><div className="section-label"><h3>Selection</h3></div>
            <div className="mode-switch" role="group" aria-label="Editing mode"><button aria-pressed={mode === 'ai'} disabled={busy} onClick={() => setMode('ai')}>ChatGPT</button><button aria-pressed={mode === 'local'} disabled={busy} onClick={() => setMode('local')}>Local edit</button></div>
            {mode === 'ai' ? <><button className="connection-button" data-oai-siwc-button disabled={busy} onClick={() => call('chatgptConnect')}>{state.connections.chatgpt ? state.connections.chatgpt.plan ? 'ChatGPT connected' : 'Enable ChatGPT plan' : 'Continue with ChatGPT'}{state.connections.chatgpt?.plan ? <Check size={16}/> : <ArrowUpRight size={16}/>}</button><p className="privacy-note">Sends photo previews to OpenAI.</p></> : <p className="section-help">Arranged by date, on this device.</p>}
          </section>
          <section className="setup-section film-options"><div className="section-label"><h3>Recap</h3></div>
            <label className="field-label" htmlFor="film-title">Title</label><input id="film-title" aria-label="Scrapbook title" value={title} maxLength={60} disabled={busy} onChange={event => setTitle(event.target.value)}/>
            <div className="length-row"><span>Length <small>up to</small></span><div role="group" aria-label="Film length">{[30,60,90].map(value => <button key={value} disabled={busy} aria-pressed={seconds === value} onClick={() => setSeconds(value)}>{value}s</button>)}</div></div>
            {mode === 'ai' && <details className="creative-direction"><summary>Notes <Plus size={13}/></summary><label htmlFor="brief">What should we include?</label><textarea id="brief" aria-label="Optional creative direction" rows={2} value={brief} maxLength={1000} onChange={event => setBrief(event.target.value)} placeholder="Optional" disabled={busy}/></details>}
          </section>
          <div className="generate-area"><button className="generate-button" disabled={!ready || busy} onClick={() => { setTab('film'); generate(false); }}>{state.busy === 'generate' ? <LoaderCircle className="spin" size={18}/> : <Film size={18}/>}<span>{state.busy === 'generate' ? 'Creating…' : 'Create recap'}</span><ArrowRight size={18}/></button><p className="generate-note">{!state.recap?.count ? 'Add photos to begin.' : !state.ffmpegReady ? 'FFmpeg is needed to render your film.' : mode === 'ai' && !state.connections.chatgpt?.plan ? 'Connect ChatGPT or choose Local edit.' : 'MP4 export · rendered on this device'}</p></div>
        </aside>
      </section>
      {state.result && <section className="memories-section"><div className="section-heading"><div><h2>Your photos</h2></div><p>Select a scene to change its photo or caption.</p></div><div className="memory-strip">{state.result.scenes.map((item,index) => { const asset = byId.get(item.assetId); return asset && <button className="memory-card" key={`${asset.id}-${index}`} disabled={busy} onClick={() => openScene(index)}><div className="memory-image"><img src={asset.thumb} alt={asset.name}/><span>{String(index + 1).padStart(2,'0')}</span></div><span className="memory-caption">{item.caption}</span><span className="memory-date">{item.duration.toFixed(1)}s · Edit scene</span></button>; })}</div></section>}
      <footer><span>kapchagi © 2026</span></footer>
    </main>
    {settings && <div className="modal-backdrop"><section className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title"><button className="modal-close icon-button" aria-label="Close settings" onClick={closeSettings}><X size={20}/></button><h2 id="settings-title">Connections & settings</h2>
      <div className="settings-section"><h3>Google Photos</h3><p>{state.connections.google ? state.connections.google.email : 'One-time setup for the person building Kapchagi. Your users won’t need to do this.'}</p>
        {!state.googleConfigured && <ol><li>Create a Google Cloud project and enable <strong>Photos Picker API</strong>.</li><li>Configure the OAuth consent screen. While testing, add your Google account as a test user.</li><li>Add the <code>photospicker.mediaitems.readonly</code> scope.</li><li>Create an OAuth client with application type <strong>Desktop app</strong>, then paste its credentials below.</li></ol>}
        <label>Desktop app client ID<input value={googleId} autoComplete="off" onChange={event => setGoogleId(event.target.value)} placeholder="…apps.googleusercontent.com"/></label><label>Client secret, if supplied<input type="password" autoComplete="off" value={googleSecret} onChange={event => setGoogleSecret(event.target.value)} placeholder="Stored securely on this computer"/></label>
        <div className="settings-actions"><button className="export-button" disabled={busy} onClick={async () => { const next = await call('googleSetup', { clientId: googleId, clientSecret: googleSecret }); if (next) closeSettings(); }}>Save Google setup</button><button className="text-button" onClick={() => call('googleGuide')}>Setup guide ↗</button>{state.connections.google && <button className="text-button" disabled={busy} onClick={() => call('disconnect', { provider: 'google' })}>Disconnect</button>}</div>
      </div>
      <div className="settings-section"><h3>ChatGPT</h3><p>{state.connections.chatgpt?.email || 'Connect your account from the home screen. This local prototype uses the supported personal / open-source sign-in flow.'}</p><p className="fine-print">Your plan needs to allow AI requests in Kapchagi. ChatGPT conversations and memory are not imported.</p><div className="settings-actions"><button className="text-button" onClick={() => call('manageUsage')}>Manage ChatGPT usage ↗</button>{state.connections.chatgpt && <button className="text-button" disabled={busy} onClick={() => call('disconnect', { provider: 'chatgpt' })}>Disconnect</button>}</div></div>
      <div className="settings-section"><h3>Your local project</h3><p>Drafts restore when you reopen Kapchagi. Clearing the project removes cached copies and movies, never your original local files.</p><button className="text-button danger" disabled={busy} onClick={async () => { await call('clear'); closeSettings(); }}>Clear this scrapbook…</button></div>
      {(clientError || state.error) && <p className="modal-error" role="alert">{clientError || state.error}</p>}
    </section></div>}
    {editing !== null && <div className="modal-backdrop"><section className="modal edit-modal" role="dialog" aria-modal="true" aria-labelledby="edit-title"><button className="modal-close icon-button" aria-label="Close editor" onClick={() => setEditing(null)}><X size={20}/></button><h2 id="edit-title">Edit scene</h2>
      <img className="edit-preview" src={byId.get(swap)?.thumb} alt="Selected memory"/><label>Caption<input value={caption} maxLength={62} onChange={event => setCaption(event.target.value)}/></label><label>Swap this memory<select value={swap} onChange={event => { setSwap(event.target.value); setKeepAudio(false); }}>{state.assets.filter(a => a.eligible).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      {byId.get(swap)?.hasAudio && <label className="checkbox-label"><input type="checkbox" checked={keepAudio} onChange={event => setKeepAudio(event.target.checked)}/>Keep the clip’s sound (music will soften)</label>}
      <button className="export-button" disabled={busy} onClick={async () => { const next = await call('edit', { index: editing, caption, assetId: swap, originalAudio: keepAudio }); if (next) setEditing(null); }}>Save this moment</button><p className="fine-print">Then choose Render changes to update your movie.</p>
    </section></div>}
  </div>;
}

function Soundtrack({ music, busy, call }) {
  const audio = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const total = music?.duration || 0;
  return <section className="soundtrack" aria-label="Soundtrack"><div className="soundtrack-top"><span className="eyebrow">Music</span><button className="text-button" disabled={busy} onClick={() => call('music')}>Change <ArrowUpRight size={14}/></button></div><div className="track-main"><div className="track-art"><Music2 size={24}/></div><div className="track-info"><strong title={music?.name}>{music?.name || 'Choose a soundtrack'}</strong><span>{music?.builtin ? 'Included instrumental' : 'Your audio'} · {music?.confidence > 0.18 ? `${Math.round(music.bpm)} BPM` : 'Even pacing'}</span></div><button className="play-track icon-button" aria-label={playing ? 'Pause soundtrack' : 'Play soundtrack'} disabled={!music} onClick={async () => { if (playing) audio.current.pause(); else { try { await audio.current.play(); } catch { setPlaying(false); } } }}>{playing ? <Pause size={18}/> : <Play size={18}/>}</button></div>
    {/* Music preview; no speech transcription is available for the user’s audio. */}
    {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
    {music && <audio key={music.url} ref={audio} src={music.url} preload="metadata" aria-label="Preview soundtrack" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onLoadedMetadata={() => { setPlaying(false); setTime(0); }} onTimeUpdate={() => setTime(audio.current.currentTime)}/>}
    <div className="track-progress"><span>{duration(time)}</span><input aria-label="Soundtrack position" type="range" min="0" max={total || 1} step="0.1" value={time} disabled={!music} onChange={e => { audio.current.currentTime = Number(e.target.value); setTime(Number(e.target.value)); }}/><span>{duration(total)}</span></div><div className="track-footer">{music && !music.builtin && <button className="text-button" disabled={busy} onClick={() => call('defaultMusic')}>Use default song</button>}</div>
  </section>;
}

createRoot(document.getElementById('root')).render(<App/>);
