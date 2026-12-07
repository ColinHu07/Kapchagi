import { app, BrowserWindow, Menu, ipcMain, dialog, shell, safeStorage } from 'electron';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile, writeFile, mkdir, rename, stat, copyFile, rm } from 'node:fs/promises';
import { makeDefaultMusic } from './music.mjs';
import { photoClassification, recapAssets, expandFiles, importAsset, analyzeMusic, localSelections, renderScrapbook, run } from './engine.mjs';
import { authorize, refresh, revoke, aiSelections, GOOGLE_SCOPE } from './auth.mjs';
import { pickGooglePhotos } from './google-photos.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
// macOS safeStorage derives its keychain identity from this name. Keep the
// existing identity; the window, menus and About panel use the new brand.
app.setName('Yearloom');
// Preserve existing encrypted connections, media and drafts after the rename.
app.setPath('userData', path.join(app.getPath('appData'), 'Yearloom'));
if (process.env.YEARLOOM_TEST_DATA) app.setPath('userData', process.env.YEARLOOM_TEST_DATA);
const dataDir = app.getPath('userData');
const projectFile = path.join(dataDir, 'project.json');
const secretFile = path.join(dataDir, 'connections.bin');
let window, server, origin, busy = null, aborter = null, persistQueue = Promise.resolve();
let secrets = { hostId: `urn:uuid:${randomUUID()}`, chatgpt: null, google: null, googleConfig: {} };
let project = { assets: [], music: null, title: 'Our little year', result: null, dirty: false };
let progress = { percent: 0, label: '' }, error = null, notice = null, ffmpegReady = false;
const mediaKey = randomBytes(32).toString('hex');
const media = new Map();
function mediaUrl(key, file) {
  if (!file) return null;
  media.set(key, file); return `${origin}/media/${encodeURIComponent(key)}?key=${mediaKey}`;
}
function view() {
  const eligible = recapAssets(project.assets);
  return {
    recap: { start: "2026-01-01", end: eligible.at(-1)?.captureTime || null, count: eligible.length, excludedImages: project.assets.filter(a => a.kind === 'image' && a.photoOrigin !== 'camera').length },
    assets: project.assets.map(a => ({ id: a.id, eligible: eligible.some(item => item.id === a.id), photoOrigin: a.photoOrigin, name: a.name, kind: a.kind, duration: a.duration, hasAudio: a.hasAudio, captureTime: a.captureTime, source: a.source, thumb: mediaUrl(`thumb-${a.id}`, a.thumb) })),
    music: project.music && { name: project.music.name, bpm: project.music.bpm, confidence: project.music.confidence, builtin: project.music.builtin, duration: project.music.duration, url: mediaUrl(`music-${createHash('sha256').update(project.music.path).digest('hex')}`, project.music.path) },
    title: project.title, dirty: project.dirty,
    result: project.result && { id: project.result.id, url: mediaUrl(`film-${project.result.id}`, project.result.path), duration: project.result.duration, scenes: project.result.scenes, title: project.result.title, mode: project.result.mode },
    connections: { google: secrets.google?.access_token ? { email: secrets.google.email } : null,
      chatgpt: secrets.chatgpt?.access_token ? { email: secrets.chatgpt.email, plan: secrets.chatgpt.scopes?.includes('chatgpt.tokens.use.direct') } : null },
    googleConfigured: Boolean(secrets.googleConfig.clientId), googleClientId: secrets.googleConfig.clientId || '',
    ffmpegReady, busy, progress, error, notice,
  };
}
function emit() { if (window && !window.isDestroyed()) window.webContents.send('yearloom:state', view()); }
function update(percent, label) { progress = { percent: Math.round(percent), label }; emit(); }
async function persist() {
  const publicSnapshot = JSON.stringify(project);
  const secretSnapshot = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(JSON.stringify(secrets)) : null;
  persistQueue = persistQueue.catch(() => {}).then(async () => {
    await writeFile(`${projectFile}.tmp`, publicSnapshot, { mode: 0o600 }); await rename(`${projectFile}.tmp`, projectFile);
    if (secretSnapshot) { await writeFile(`${secretFile}.tmp`, secretSnapshot, { mode: 0o600 }); await rename(`${secretFile}.tmp`, secretFile); }
  });
  await persistQueue;
}
async function task(kind, work) {
  if (busy) throw new Error('Finish or cancel the current task first.');
  busy = kind; error = null; notice = null; aborter = new AbortController(); emit();
  try { await work(aborter.signal); await persist(); }
  catch (failure) { error = aborter.signal.aborted ? null : failure.message; if (aborter.signal.aborted) notice = 'Cancelled. Your existing memories are safe.'; await persist(); }
  finally { busy = null; aborter = null; emit(); }
  return view();
}
async function account(provider) {
  const saved = secrets[provider];
  if (!saved?.access_token) throw new Error(`Connect ${provider === 'google' ? 'Google Photos' : 'ChatGPT'} first.`);
  secrets[provider] = await refresh(provider, saved, secrets.googleConfig); await persist();
  return secrets[provider];
}
async function addAsset(file, override) {
  const asset = await importAsset(file, path.join(dataDir, 'cache'), override);
  if (!project.assets.some(a => a.id === asset.id)) { project.assets.push(asset); project.dirty = true; }
}
async function importPaths(paths, signal) {
  const files = await expandFiles(paths);
  if (!files.length) throw new Error('No supported photos or videos were found in that selection.');
  const failed = []; let before = project.assets.length;
  for (let i = 0; i < files.length; i++) {
    if (signal.aborted) throw new Error('Cancelled');
    update((i / files.length) * 100, `Reading memory ${i + 1} of ${files.length}`);
    try { await addAsset(files[i]); } catch { failed.push(path.basename(files[i])); }
  }
  const added = project.assets.length - before;
  notice = `${added} memories added. Exact duplicates are skipped.${failed.length ? ` ${failed.length} files could not be read: ${failed.slice(0, 3).join(', ')}.` : ''}`;
  if (!project.assets.length) throw new Error(notice);
}

const operations = {
  state: async () => view(),
  import: async payload => {
    if (busy) throw new Error('Finish the current task first.');
    const selection = await dialog.showOpenDialog(window, { title: payload?.folder ? 'Choose your photo folder' : 'Choose your memories', properties: payload?.folder ? ['openDirectory'] : ['openFile', 'multiSelections'], filters: [{ name: 'Photos and videos', extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'avif', 'mp4', 'mov', 'm4v', 'webm'] }] });
    if (!selection.canceled) return task('import', signal => importPaths(selection.filePaths, signal));
    return view();
  },
  music: async () => {
    if (busy) throw new Error('Finish the current task first.');
    const selection = await dialog.showOpenDialog(window, { title: 'Choose a soundtrack', properties: ['openFile'], filters: [{ name: 'Music', extensions: ['mp3', 'm4a', 'wav', 'flac', 'aac', 'ogg'] }] });
    if (!selection.canceled) return task('music', async signal => {
      update(15, 'Listening for the pulse of your song');
      project.music = await analyzeMusic(selection.filePaths[0], signal); project.dirty = true;
      notice = project.music.confidence > 0.18 ? 'Soundtrack ready. The next edit will follow its musical pulse.' : 'A steady beat was hard to detect. This song will use gentle, even pacing.';
    });
    return view();
  },
  defaultMusic: async () => { project.music = await makeDefaultMusic(path.join(dataDir, 'little-keepsakes.wav')); project.dirty = true; await persist(); emit(); return view(); },
  cancel: async () => { aborter?.abort(); return view(); },
  generate: async payload => task('generate', async signal => {
    if (!ffmpegReady) throw new Error('Install FFmpeg to render a scrapbook, then restart Kapchagi.');
    const eligible = recapAssets(project.assets);
    if (!eligible.length) throw new Error('Add camera photos with capture metadata or videos dated on or after January 1, 2026.');
    const seconds = [30, 60, 90].includes(payload?.seconds) ? payload.seconds : 60;
    const title = String(payload?.title || project.title).slice(0, 60);
    update(2, payload?.mode === 'ai' ? 'ChatGPT is finding the story in your memories' : 'Arranging your memories by date');
    let selections;
    if (payload?.reuse && project.result?.scenes.length) { selections = project.result.scenes.filter(scene => eligible.some(asset => asset.id === scene.assetId)); project.title = title; }
    else if (payload?.mode === 'ai') {
      const result = await aiSelections({ account: await account('chatgpt'), assets: eligible, seconds, brief: payload?.brief || title, signal, readThumbnail: async a => (await readFile(a.thumb)).toString('base64') });
      selections = result.selections; project.title = title || result.title;
    } else { selections = localSelections(eligible, seconds); project.title = title; }
    const result = await renderScrapbook({ assets: eligible, selections, music: project.music, title: project.title, seconds, workDir: path.join(dataDir, 'renders'), signal, progress: update });
    project.result = { ...result, mode: payload?.reuse ? project.result.mode : payload?.mode === 'ai' ? 'ChatGPT edit' : 'Local edit' };
    project.dirty = false;
  }),
  edit: async payload => {
    if (!project.result || !Number.isInteger(payload?.index)) throw new Error('Choose a scene to edit.');
    const scene = project.result.scenes[payload.index];
    if (!scene) throw new Error('Scene not found.');
    if (typeof payload.caption === 'string') scene.caption = payload.caption.slice(0, 62);
    if (payload.assetId && payload.assetId !== scene.assetId && project.assets.some(a => a.id === payload.assetId)) { scene.assetId = payload.assetId; scene.trimStart = 0; scene.originalAudio = false; }
    if (typeof payload.originalAudio === 'boolean') scene.originalAudio = payload.originalAudio;
    if (Number.isFinite(payload.trimStart)) {
      const asset = project.assets.find(a => a.id === scene.assetId);
      scene.trimStart = Math.max(0, Math.min(payload.trimStart, Math.max(0, asset.duration - scene.duration)));
    }
    project.dirty = true; await persist(); emit(); return view();
  },
  export: async () => {
    if (!project.result || project.dirty) throw new Error('Generate the latest version before exporting.');
    const choice = await dialog.showSaveDialog(window, { title: 'Save your scrapbook', defaultPath: `${project.title.replace(/[^a-zA-Z0-9 -]/g, '') || 'Kapchagi scrapbook'}.mp4`, filters: [{ name: 'MP4 movie', extensions: ['mp4'] }] });
    if (!choice.canceled && choice.filePath) { await copyFile(project.result.path, choice.filePath); notice = 'Your scrapbook has been saved.'; shell.showItemInFolder(choice.filePath); emit(); }
    return view();
  },
  googleSetup: async payload => {
    const clientId = String(payload?.clientId || '').trim();
    if (!/^[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error('Enter a Google Desktop app client ID ending in .apps.googleusercontent.com.');
    const clientSecret = String(payload?.clientSecret || '').trim() || (clientId === secrets.googleConfig.clientId ? secrets.googleConfig.clientSecret : '') || '';
    secrets.googleConfig = { clientId, clientSecret };
    secrets.google = null; await persist(); emit(); return view();
  },
  googleConnect: async () => task('google', async signal => {
    if (!secrets.googleConfig.clientId) throw new Error('Google Photos needs one-time app setup. Open Settings to add the OAuth client.');
    if (!secrets.google?.access_token) {
      update(0, 'Sign in to Google in your browser');
      secrets.google = await authorize({ provider: 'google', config: secrets.googleConfig, hostId: secrets.hostId, openExternal: shell.openExternal, signal });
      await persist();
    }
    const active = await account('google');
    if (!active.scopes.includes(GOOGLE_SCOPE)) throw new Error('Google Photos permission was not granted. Disconnect Google in Settings and reconnect.');
    const count = await pickGooglePhotos({ account: active, openExternal: shell.openExternal, directory: path.join(dataDir, 'google-media'), signal, progress: update, onFile: addAsset });
    notice = `${count} selected Google memories imported.`;
  }),
  chatgptConnect: async () => task('chatgpt', async signal => {
    update(0, 'Continue with ChatGPT in your browser');
    secrets.chatgpt = await authorize({ provider: 'chatgpt', existing: secrets.chatgpt, hostId: secrets.hostId, openExternal: shell.openExternal, signal });
    notice = secrets.chatgpt.scopes.includes('chatgpt.tokens.use.direct') ? 'ChatGPT is connected. Your plan will be used when you choose ChatGPT edit.' : 'Signed in, but ChatGPT plan usage was not granted. Reconnect to enable it, or use Local edit.';
  }),
  disconnect: async payload => {
    const provider = payload?.provider;
    if (!['google', 'chatgpt'].includes(provider)) throw new Error('Unknown connection.');
    const confirmed = await revoke(provider, secrets[provider]);
    // Retain OpenAI registration mapping and stable host ID, but no tokens.
    secrets[provider] = provider === 'chatgpt' && secrets.chatgpt ? { client_id: secrets.chatgpt.client_id, subject: secrets.chatgpt.subject, email: secrets.chatgpt.email } : null;
    notice = confirmed ? 'Disconnected.' : 'Signed out locally. Remote revocation was not confirmed; disconnect in your account settings too.';
    await persist(); emit(); return view();
  },
  manageUsage: async () => { await shell.openExternal('https://chatgpt.com/settings/usage'); return view(); },
  googleGuide: async () => { await shell.openExternal('https://developers.google.com/photos/picker/guides/get-started-picker'); return view(); },
  clear: async () => {
    const choice = await dialog.showMessageBox(window, { type: 'question', buttons: ['Keep memories', 'Clear project'], defaultId: 0, cancelId: 0, message: 'Clear this scrapbook?', detail: 'Local source files stay untouched. Imported Google copies, previews, and rendered drafts will be removed from Kapchagi.' });
    if (choice.response === 1) {
      media.clear(); project.assets = []; project.result = null; project.dirty = false;
      for (const folder of ['cache', 'google-media', 'renders']) await rm(path.join(dataDir, folder), { recursive: true, force: true });
      await persist(); emit();
    }
    return view();
  },
};

async function serve() {
  server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, origin || 'http://127.0.0.1');
      if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405).end(); return; }
      let file, type;
      if (url.pathname.startsWith('/media/')) {
        if (url.searchParams.get('key') !== mediaKey) { response.writeHead(403).end(); return; }
        file = media.get(decodeURIComponent(url.pathname.slice(7)));
        if (!file) { response.writeHead(404).end(); return; }
        type = /\.mp4$/i.test(file) ? 'video/mp4' : /\.wav$/i.test(file) ? 'audio/wav' : /\.mp3$/i.test(file) ? 'audio/mpeg' : /\.m4a$/i.test(file) ? 'audio/mp4' : /\.flac$/i.test(file) ? 'audio/flac' : /\.ogg$/i.test(file) ? 'audio/ogg' : /\.aac$/i.test(file) ? 'audio/aac' : 'image/jpeg';
      } else {
        const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
        file = path.resolve(root, 'dist', relative);
        if (!file.startsWith(path.join(root, 'dist') + path.sep)) { response.writeHead(403).end(); return; }
        type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream';
      }
      const { size } = await stat(file);
      const headers = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; object-src 'none'; frame-src 'none'" };
      const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      const start = range ? Number(range[1]) : 0, end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) { response.writeHead(416, { 'content-range': `bytes */${size}` }).end(); return; }
      headers['content-length'] = end - start + 1;
      if (range) headers['content-range'] = `bytes ${start}-${end}/${size}`;
      response.writeHead(range ? 206 : 200, headers);
      if (request.method === 'HEAD') response.end();
      else { const stream = createReadStream(file, { start, end }); stream.on('error', () => response.destroy()); response.on('close', () => stream.destroy()); stream.pipe(response); }
    } catch { if (!response.headersSent) response.writeHead(404); response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
}
async function createWindow() {
  window = new BrowserWindow({ width: 1320, height: 900, minWidth: 960, minHeight: 700, title: 'Kapchagi', backgroundColor: '#f5f3ee',
    webPreferences: { preload: path.join(root, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => { if (url !== `${origin}/`) event.preventDefault(); });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  await window.loadURL(origin);
}
async function start() {
await app.whenReady();
app.setAboutPanelOptions({ applicationName: 'Kapchagi', applicationVersion: app.getVersion() });
Menu.setApplicationMenu(Menu.buildFromTemplate([
  ...(process.platform === 'darwin' ? [{ label: 'Kapchagi', submenu: [
    { role: 'about', label: 'About Kapchagi' }, { type: 'separator' },
    { role: 'hide', label: 'Hide Kapchagi' }, { role: 'hideOthers' }, { role: 'unhide' },
    { type: 'separator' }, { role: 'quit', label: 'Quit Kapchagi' },
  ] }] : []),
  { role: 'fileMenu' }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
]));
await mkdir(dataDir, { recursive: true, mode: 0o700 });
try { project = { ...project, ...JSON.parse(await readFile(projectFile, 'utf8')) }; } catch { /* First launch. */ }
try { if (safeStorage.isEncryptionAvailable() && existsSync(secretFile)) secrets = { ...secrets, ...JSON.parse(safeStorage.decryptString(await readFile(secretFile))) }; } catch { notice = 'Connections could not be restored. Please sign in again.'; }
for (const asset of project.assets) {
  if (asset.kind === 'image' && !asset.photoOrigin) asset.photoOrigin = await photoClassification(asset.path, asset.name);
}
if (project.result?.scenes.some(scene => !recapAssets(project.assets).some(asset => asset.id === scene.assetId))) project.result = null;
// Recover cached assets only if their render source is still available.
const missing = project.assets.filter(a => !existsSync(a.renderPath) || !existsSync(a.thumb));
if (missing.length) { project.assets = project.assets.filter(a => !missing.includes(a)); project.result = null; notice = `${missing.length} memories moved or were removed. Import them again to restore them.`; }
if (project.result && !existsSync(project.result.path)) project.result = null;
if (!project.music?.path || !existsSync(project.music.path)) project.music = await makeDefaultMusic(path.join(dataDir, 'little-keepsakes.wav'));
try { await run('ffmpeg', ['-version']); await run('ffprobe', ['-version']); ffmpegReady = true; } catch { error = 'FFmpeg is missing. Install it, then restart Kapchagi.'; }
if (!safeStorage.isEncryptionAvailable()) notice = 'Secure storage is unavailable. Account connections will last only for this session.';
await persist(); await serve();
ipcMain.handle('yearloom:action', async (event, action, payload) => {
  if (event.sender !== window?.webContents || event.senderFrame?.url !== `${origin}/`) throw new Error('Untrusted window');
  if (!Object.hasOwn(operations, action)) throw new Error('Unsupported action');
  if (busy && !['state', 'cancel', 'manageUsage', 'googleGuide'].includes(action)) throw new Error('Finish or cancel the current task first.');
  return operations[action](payload);
});
await createWindow();
console.log('Kapchagi desktop is ready.');
// A test harness can supply fixture media without automating an OS file dialog.
if (process.env.YEARLOOM_TEST_IMPORT) await task('import', signal => importPaths(JSON.parse(process.env.YEARLOOM_TEST_IMPORT), signal));
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { aborter?.abort(); server?.close(); });
}
start().catch(failure => { console.error('Kapchagi could not start:', failure.message); app.quit(); });
