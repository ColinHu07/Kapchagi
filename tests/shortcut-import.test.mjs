import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js';

registerHooks({resolve(specifier, context, next) {
  return next(specifier === './browser-import' ? specifier + '.ts' : specifier, context);
}});
const { openShortcutArchive } = await import('../app/lib/shortcut-import.ts');
const { readMediaDescriptor, movieDate } = await import('../app/lib/browser-import.ts');
const { emptyImportReport, importCountText } = await import('../app/lib/import-report.ts');

function movie(version = 0) {
  const mvhd = Buffer.alloc(24);
  mvhd.writeUInt32BE(24);
  mvhd.write('mvhd', 4);
  mvhd[8] = version;
  mvhd.writeUInt32BE(2082844800 + Date.parse('2026-08-05T15:27:00Z') / 1000, version ? 16 : 12);
  const mdat = Buffer.alloc(1024 * 1024);
  mdat.writeUInt32BE(mdat.length);
  mdat.write('mdat', 4);
  return new Blob([mdat, new Uint8Array([0,0,0,32]), 'moov', mvhd]);
}
async function makeZip(entries) {
  const writer = new ZipWriter(new BlobWriter(), { useWebWorkers: false, zip64: true });
  for (const [name, file] of entries) {
    await writer.add(name, new BlobReader(file), { lastModDate: new Date('2026-12-15T12:00:00Z') });
  }
  return writer.close();
}

test('Shortcut ZIP64 lists media lazily, ignores sidecars and preserves clip recording date', async () => {
  const still = new Blob(['test-photo']);
  const zip = await makeZip([['Photos/IMG_1234.HEIC', still], ['__MACOSX/._test.JPG', still],
    ['Photos/.thumb.jpg', still], ['edit.AAE', still], ['IMG_1235.MOV', movie(1)]]);
  const controller = new AbortController();
  const archive = await openShortcutArchive(zip, controller.signal);
  try {
    assert.deepEqual(archive.items.map(x => x.name), ['IMG_1234.HEIC', 'IMG_1235.MOV']);
    assert.equal((await archive.items[0].read()).type, 'image/heic');
    const clip = await archive.items[1].read();
    assert.equal(clip.type, 'video/quicktime');
    assert.equal((await readMediaDescriptor(clip, 'v')).captureTime, '2026-08-05T15:27:00.000Z');
    controller.abort();
    await assert.rejects(archive.items[0].read(), { name: 'AbortError' });
  } finally { await archive.close(); }
});
test('QuickTime skips video payload and rejects truncated boxes', async () => {
  const file = movie();
  const reads = [];
  file.slice = (start, end) => { reads.push(end - start); return Blob.prototype.slice.call(file, start, end); };
  assert.equal(await movieDate(file), '2026-08-05T15:27:00.000Z');
  assert.ok(reads.reduce((a,b) => a+b) <= 96);
  assert.equal(await movieDate(file.slice(0,file.size-1)), undefined);
});
test('invalid, empty and cancelled archives stop without starting a media import', async () => {
  const controller = new AbortController();
  await assert.rejects(openShortcutArchive(new Blob(['bad']), controller.signal));
  const empty = await makeZip([['readme.txt', new Blob(['hello'])]]);
  await assert.rejects(openShortcutArchive(empty, controller.signal), /No supported/);
  controller.abort();
  await assert.rejects(openShortcutArchive(empty, controller.signal), {name:'AbortError'});
});
test('a retry distinguishes previously saved originals from new ones', () => {
  assert.equal(importCountText({...emptyImportReport('local'), selected:3, imported:1, alreadySaved:2}),
    '3 selected · 1 imported · 2 already saved · 0 filtered · 0 failed');
});
