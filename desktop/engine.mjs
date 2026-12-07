import { spawn } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, stat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import exifr from 'exifr';
import { analyzePcm, timeScenes } from './music.mjs';

export const mediaPattern = /\.(jpe?g|png|webp|heic|heif|avif|mp4|mov|m4v|webm)$/i;
export const videoPattern = /\.(mp4|mov|m4v|webm)$/i;
export function binary(name) {
  const candidates = [process.env[`YEARLOOM_${name.toUpperCase()}`], `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`];
  return candidates.find(value => value && existsSync(value)) || name;
}
export function run(name, args, { signal, onProgress, limit = 64 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary(name), args, { stdio: ['ignore', 'pipe', 'pipe'], signal });
    const chunks = []; let size = 0, errors = '', overflow = false;
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { overflow = true; child.kill(); return; }
      chunks.push(chunk);
      if (onProgress) for (const match of chunk.toString().matchAll(/out_time_us=(\d+)/g)) onProgress(Number(match[1]) / 1e6);
    });
    child.stderr.on('data', chunk => { errors = (errors + chunk.toString()).slice(-4000); });
    child.on('error', reject);
    child.on('close', code => code === 0 && !overflow ? resolve(Buffer.concat(chunks)) : reject(new Error(signal?.aborted ? 'Cancelled' : overflow ? 'Media analysis exceeded its size limit.' : `${name} failed: ${errors.slice(-1200)}`)));
  });
}
export async function probe(file) {
  return JSON.parse((await run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file])).toString());
}
export async function expandFiles(paths, limit = Infinity) {
  const files = [];
  async function visit(candidate) {
    if (files.length >= limit) return;
    const info = await stat(candidate);
    if (info.isDirectory()) {
      for (const entry of await readdir(candidate, { withFileTypes: true })) {
        if (!entry.name.startsWith('.') && !entry.isSymbolicLink()) await visit(path.join(candidate, entry.name));
        if (files.length >= limit) break;
      }
    } else if (mediaPattern.test(candidate)) files.push(candidate);
  }
  for (const file of paths) await visit(file);
  return files;
}
async function fingerprint(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export function classifyPhoto(name, metadata = {}) {
  if (/screen[\s_-]*(shot|capture|recording)/i.test(`${name} ${metadata.Software || ''}`)) return 'screenshot';
  const camera = [metadata.Make, metadata.Model, metadata.cameraMake, metadata.cameraModel].some(value => typeof value === 'string' && value.trim());
  const optics = [metadata.ExposureTime, metadata.FNumber, metadata.FocalLength, metadata.ISO, metadata.photoMetadata?.focalLength, metadata.photoMetadata?.apertureFNumber, metadata.photoMetadata?.isoEquivalent].some(value => Number(value) > 0);
  return camera || optics ? 'camera' : 'unknown';
}
export async function photoClassification(file, name, metadata = {}) {
  let exif = {};
  try { exif = await exifr.parse(file, ['Make', 'Model', 'Software', 'ExposureTime', 'FNumber', 'FocalLength', 'ISO']) || {}; } catch { /* Missing metadata stays unknown. */ }
  return classifyPhoto(name, { ...exif, ...metadata });
}
export async function importAsset(file, cacheDir, override = {}) {
  const id = await fingerprint(file);
  await mkdir(cacheDir, { recursive: true });
  const thumb = path.join(cacheDir, `${id}.jpg`);
  const kind = videoPattern.test(file) ? 'video' : 'image';
  let width, height, duration = 0, hasAudio = false, captureTime;
  let renderPath = file;
  if (kind === 'video') {
    const info = await probe(file), video = info.streams.find(s => s.codec_type === 'video');
    if (!video) throw new Error('No readable video track');
    width = video.width; height = video.height; duration = Number(info.format.duration);
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Video has no readable duration');
    hasAudio = info.streams.some(s => s.codec_type === 'audio');
    captureTime = video.tags?.creation_time || info.format.tags?.creation_time;
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.min(1, duration / 3)), '-i', file, '-frames:v', '1', '-vf', 'scale=640:640:force_original_aspect_ratio=decrease', '-y', thumb]);
  } else {
    const normalized = path.join(cacheDir, `${id}-source.jpg`);
    try {
      await sharp(file).rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 94 }).toFile(normalized);
    } catch (error) {
      // macOS can decode HEIC when the installed libvips cannot.
      if (process.platform !== 'darwin' || !/\.hei[cf]$/i.test(file)) throw error;
      await run('/usr/bin/sips', ['-s', 'format', 'jpeg', file, '--out', normalized]);
    }
    const meta = await sharp(normalized).metadata(); width = meta.width; height = meta.height;
    renderPath = normalized;
    await sharp(normalized).resize({ width: 640, height: 640, fit: 'inside' }).jpeg({ quality: 85 }).toFile(thumb);
    try { const exif = await exifr.parse(file, ['DateTimeOriginal', 'CreateDate']); captureTime = exif?.DateTimeOriginal || exif?.CreateDate; } catch { /* File time fallback below. */ }
  }
  for (const suffix of ['.supplemental-metadata.json', '.json']) {
    try {
      const sidecar = JSON.parse(await readFile(`${file}${suffix}`, 'utf8'));
      if (sidecar.photoTakenTime?.timestamp) captureTime = new Date(Number(sidecar.photoTakenTime.timestamp) * 1000);
    } catch { /* Takeout metadata is optional. */ }
  }
  const date = new Date(override.captureTime || captureTime || (await stat(file)).mtime);
  const photoOrigin = kind === 'image' ? await photoClassification(file, override.name || path.basename(file), override.mediaMetadata) : null;
  return { id, photoOrigin, name: override.name || path.basename(file), kind, width, height, duration, hasAudio, captureTime: Number.isNaN(+date) ? new Date().toISOString() : date.toISOString(), path: file, renderPath, thumb, source: override.source || 'local' };
}
export async function analyzeMusic(file, signal) {
  const info = await probe(file);
  const duration = Number(info.format.duration);
  if (!info.streams.some(s => s.codec_type === 'audio') || !Number.isFinite(duration) || duration < 5) throw new Error('Choose a song with at least five seconds of audio.');
  const bytes = await run('ffmpeg', ['-v', 'error', '-i', file, '-t', '120', '-f', 'f32le', '-ac', '1', '-ar', '22050', 'pipe:1'], { signal });
  const pcm = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  return { ...analyzePcm(pcm), duration, name: path.basename(file), path: file, builtin: false };
}
export function recapAssets(assets) {
  // Capture dates are interpreted in the desktop's local timezone.
  const start = new Date(2026, 0, 1).getTime();
  return assets.filter(asset => (asset.kind === 'video' || asset.photoOrigin === 'camera') && Number.isFinite(Date.parse(asset.captureTime)) && Date.parse(asset.captureTime) >= start)
    .sort((a, b) => a.captureTime.localeCompare(b.captureTime));
}
export function localSelections(assets, seconds = 60) {
  const sorted = [...assets].sort((a, b) => a.captureTime.localeCompare(b.captureTime));
  const count = Math.min(sorted.length, Math.max(1, Math.round(seconds / 4.5)));
  return Array.from({ length: count }, (_, i) => {
    const asset = sorted[Math.min(sorted.length - 1, Math.floor(i * sorted.length / count))];
    return { assetId: asset.id, caption: new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric' }).format(new Date(asset.captureTime)), trimStart: 0, originalAudio: false };
  });
}
const escapeXml = text => String(text).replace(/[<>&"']/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[ch]);
export function frameSvg({ title, caption, index, count, year }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720">
  <defs><pattern id="grain" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="1" cy="2" r=".6" fill="#fff" opacity=".05"/><circle cx="6" cy="6" r=".7" fill="#000" opacity=".06"/></pattern><pattern id="lines" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(40)"><path d="M0 0V10" stroke="#f1dfc1" stroke-opacity=".12" stroke-width="2"/></pattern></defs>
  <rect width="1280" height="720" fill="#263e39"/><path d="M0 0H230L120 720H0Z" fill="#61736a"/><path d="M1090 0H1280V720H1155Z" fill="#af8770"/><path d="M1090 0H1280V720H1155Z" fill="url(#lines)"/><rect width="1280" height="720" fill="url(#grain)"/>
  <text x="52" y="48" font-family="Georgia,serif" font-size="19" fill="#efe4cf">${escapeXml(title.slice(0, 50))}</text><text x="1228" y="48" text-anchor="end" font-family="sans-serif" letter-spacing="4" font-size="13" fill="#efe4cf">${escapeXml(year)} · A LITTLE LIFE, KEPT</text>
  <rect x="147" y="92" width="996" height="578" fill="#102722" opacity=".3" transform="rotate(.7 640 360)"/><path d="M137 79 L1137 83 L1142 655 L138 660 Z" fill="#f6edda"/>
  <rect x="159" y="102" width="960" height="490" fill="#e0d6c2"/>
  <path d="M110 82L274 66L279 97L115 112Z" fill="#c5a77e" opacity=".92"/><path d="M1021 634L1172 620L1176 651L1024 664Z" fill="#96aca0" opacity=".9"/>
  <text x="179" y="632" font-family="Chalkboard,Comic Sans MS,cursive" font-size="29" fill="#263e39">${escapeXml(caption.slice(0, 62))}</text>
  <text x="1091" y="632" text-anchor="end" font-family="Georgia,serif" font-size="16" fill="#746f60">${String(index + 1).padStart(2, '0')}</text>
  <path d="M65 200l5 15 16 0-13 10 5 16-13-10-13 10 5-16-13-10 16 0Z" fill="none" stroke="#e4c58a" stroke-width="2"/><path d="M1209 479a16 16 0 1 1-14-24a13 13 0 0 0 14 24" fill="#e4c58a"/>
  <text x="52" y="690" font-family="Georgia,serif" font-style="italic" font-size="15" fill="#e7dbc4">the days we'll come back to</text><text x="1228" y="690" text-anchor="end" font-family="sans-serif" font-size="12" letter-spacing="3" fill="#e7dbc4">${index + 1} / ${count}</text></svg>`;
}
export async function renderScrapbook({ assets, selections, music, title, seconds = 60, workDir, signal, progress = () => {}, timedScenes }) {
  const scenes = timedScenes || timeScenes(selections, assets, music, seconds);
  if (!scenes.length) throw new Error('Add at least one readable photo or video.');
  const byId = new Map(assets.map(a => [a.id, a]));
  const jobId = randomUUID(), dir = path.join(workDir, jobId);
  await mkdir(dir, { recursive: true });
  const output = path.join(dir, 'scrapbook.mp4');
  const total = scenes.reduce((sum, scene) => sum + scene.duration, 0);
  try {
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i], asset = byId.get(scene.assetId);
      if (!asset) throw new Error('A scene references missing media.');
      const background = path.join(dir, `frame-${i}.png`);
      await sharp(Buffer.from(frameSvg({ title, caption: scene.caption, index: i, count: scenes.length, year: new Date(asset.captureTime).getFullYear() }))).png().toFile(background);
      const input = asset.kind === 'image' ? ['-loop', '1', '-framerate', '30', '-i', asset.renderPath] : ['-ss', String(scene.trimStart || 0), '-i', asset.renderPath];
      const d = scene.duration.toFixed(4), fadeOut = Math.max(0, scene.duration - 0.28).toFixed(4);
      // All frames have identical timestamps and codecs, making the final concat deterministic.
      const filters = `[1:v]scale=960:490:force_original_aspect_ratio=decrease,pad=960:490:(ow-iw)/2:(oh-ih)/2:color=0xe0d6c2,setsar=1,fps=30,trim=duration=${d},setpts=PTS-STARTPTS,fade=t=in:st=0:d=0.22:color=0xe0d6c2,fade=t=out:st=${fadeOut}:d=0.28:color=0xe0d6c2[photo];[0:v][photo]overlay=159:102:shortest=1,format=yuv420p[v];`;
      const original = scene.originalAudio && asset.kind === 'video' && asset.hasAudio;
      const audio = original ? `[1:a]atrim=duration=${d},asetpts=PTS-STARTPTS,apad,afade=t=in:d=0.15,afade=t=out:st=${fadeOut}:d=0.28[a]` : `[2:a]atrim=duration=${d},asetpts=PTS-STARTPTS[a]`;
      const args = ['-hide_banner', '-loglevel', 'error', '-loop', '1', '-framerate', '30', '-i', background, ...input,
        '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-filter_complex_threads', '1', '-filter_complex', filters + audio,
        '-map', '[v]', '-map', '[a]', '-t', d, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-threads', '2', '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-r', '30', '-progress', 'pipe:1', '-y', path.join(dir, `scene-${i}.mp4`)];
      await run('ffmpeg', args, { signal, onProgress: time => progress(8 + 83 * (i + Math.min(1, time / scene.duration)) / scenes.length, `Placing memory ${i + 1} of ${scenes.length}`) });
    }
    progress(93, 'Adding the soundtrack');
    const list = path.join(dir, 'scenes.txt');
    await writeFile(list, scenes.map((_, i) => `file 'scene-${i}.mp4'`).join('\n'));
    // Duck music only in scenes where original audio was explicitly kept.
    const duck = scenes.filter(s => s.originalAudio && byId.get(s.assetId)?.hasAudio).map(s => `between(t,${s.start.toFixed(3)},${(s.start + s.duration).toFixed(3)})`).join('+');
    const volume = duck ? `if(gt(${duck},0),0.16,0.7)` : '0.7';
    const mix = `[1:a]atrim=duration=${total.toFixed(4)},asetpts=PTS-STARTPTS,volume='${volume}':eval=frame,afade=t=in:d=0.8,afade=t=out:st=${Math.max(0, total - 1.8).toFixed(3)}:d=1.8[m];[0:a][m]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]`;
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-i', music.path, '-filter_complex', mix, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', String(total), '-movflags', '+faststart', '-y', output], { signal });
    const verified = await probe(output);
    if (!verified.streams.some(s => s.codec_type === 'video') || !verified.streams.some(s => s.codec_type === 'audio')) throw new Error('The movie could not be verified.');
    await writeFile(path.join(dir, 'storyboard.json'), JSON.stringify({ title, scenes, music: music.name, duration: total }, null, 2));
    // Keep only the deliverable and editable timeline, not duplicate render intermediates.
    for (const name of await readdir(dir)) if (/^(frame-|scene-|scenes\.txt)/.test(name)) await rm(path.join(dir, name));
    progress(100, 'Your scrapbook is ready');
    return { id: jobId, path: output, scenes, duration: Number(verified.format.duration), title };
  } catch (error) { await rm(dir, { recursive: true, force: true }); throw error; }
}
