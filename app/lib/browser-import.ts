import type { AnalysisDescriptor } from "./types";
const mediaTypes = new Map(Object.entries({
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v',
}));

export function mimeFromName(name: string) {
  return mediaTypes.get(/\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '');
}

// QuickTime movie creation dates use the 1904 epoch. Seek over the video
// payload rather than buffering it to find a trailing movie header.
export async function movieDate(file: Blob) {
  let offset = 0, end = file.size, inMovie = false;
  for (let i = 0; i < 64 && offset + 8 <= end; i++) {
    const view = new DataView(await file.slice(offset, Math.min(end, offset + 32)).arrayBuffer());
    const type = String.fromCharCode(...new Uint8Array(view.buffer, 4, 4));
    const small = view.getUint32(0), header = small === 1 ? 16 : 8;
    if (view.byteLength < header) return;
    const size = small === 1 ? Number(view.getBigUint64(8)) : small || end - offset;
    if (size < header || size > end - offset) return;
    if (type === 'moov' && !inMovie) {
      end = offset + size;
      offset += header;
      inMovie = true;
    } else if (inMovie && type === 'mvhd' && size >= header + 8) {
      const version = view.getUint8(header);
      if (version > 1 || (version && size < header + 12)) return;
      const seconds = version ? Number(view.getBigUint64(header + 4)) : view.getUint32(header + 4);
      const date = new Date((seconds - 2082844800) * 1000);
      return seconds && Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
    } else offset += size;
  }
}

export async function readMediaDescriptor(file: File, id: string): Promise<AnalysisDescriptor> {
  let captureTime = new Date(file.lastModified || Date.now()).toISOString();
  let locationLabel: string | undefined;
  let camera: string | undefined;

  const mimeType = file.type && file.type !== 'application/octet-stream' ? file.type : mimeFromName(file.name) || 'image/jpeg';
  if (mimeType.startsWith('video/')) {
    captureTime = await movieDate(file).catch(() => undefined) ?? captureTime;
  } else try {
    const exifr = await import("exifr");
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

  return {
    id,
    name: file.name,
    mimeType,
    size: file.size,
    captureTime,
    // The thumbnail pass supplies dimensions and clip length after filtering.
    width: 0, height: 0, durationMs: 0,
    locationLabel,
    camera,
  };
}

export function isSupported(file: File) {
  return file.type.startsWith("image/") || file.type.startsWith("video/") || !!mimeFromName(file.name);
}
