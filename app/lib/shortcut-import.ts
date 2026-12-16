import { BlobReader, BlobWriter, ZipReader } from '@zip.js/zip.js';
import { mimeFromName } from './browser-import';

const MiB = 1024 * 1024;
const maxEntries = 10000;
const maxBatch = 32 * 1024 * MiB;

export interface LocalItem {
  name: string;
  read: () => Promise<File>;
}

// Read the directory once. The import loop asks for just one original at a
// time and persists it before the next read, even for ZIP64 archives.
export async function openShortcutArchive(file: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  const zip = new ZipReader(new BlobReader(file), {
    useWebWorkers: false, checkCrc32: true, checkOverlappingEntry: true,
  });
  const items: LocalItem[] = [];
  let bytes = 0, count = 0;
  try {
    for await (const entry of zip.getEntriesGenerator()) {
      signal.throwIfAborted();
      if (++count > maxEntries) throw new RangeError('Too many files. Run Kapchagi for a single month.');
      if (entry.directory) continue;
      const path = entry.filename.split(/[\\/]/);
      if (path.some(part => !part || part.startsWith('.') || part === '__MACOSX')) continue;
      const name = path[path.length - 1];
      const type = mimeFromName(name);
      if (!type) continue; // Exclude AppleDouble sidecars, edits and unrelated files.
      if (entry.encrypted) throw new Error('Choose the original, unencrypted ZIP from Shortcuts.');
      bytes += entry.uncompressedSize;
      if (!Number.isSafeInteger(bytes) || bytes > maxBatch) {
        throw new RangeError('This ZIP is too large. Run Kapchagi for one month at a time.');
      }
      items.push({ name, async read() {
        signal.throwIfAborted();
        const limit = (type.startsWith('video/') ? 256 : 48) * MiB;
        if (entry.uncompressedSize > limit) throw new Error('Large file. Add it separately with This device.');
        const blob = await entry.getData(new BlobWriter(type), { signal });
        if (!blob.size || blob.size !== entry.uncompressedSize) throw new Error('Incomplete file in ZIP.');
        return new File([blob], name, { type, lastModified: entry.lastModDate.getTime() });
      } });
    }
    if (!items.length) throw new Error('No supported photos or videos in this ZIP. Check Photos access and the selected month.');
    return { items, bytes, close: () => zip.close() };
  } catch (error) {
    await zip.close();
    throw error;
  }
}
