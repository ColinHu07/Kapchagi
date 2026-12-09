import type { AnalysisDescriptor } from "./types";
const SUPPORTED_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".mp4", ".mov", ".m4v"];
export async function readMediaDescriptor(file: File, id: string, previewUrl: string): Promise<AnalysisDescriptor> {
  let width = 0;
  let height = 0;
  let durationMs = 0;
  let captureTime = new Date(file.lastModified || Date.now()).toISOString();
  let locationLabel: string | undefined;
  let camera: string | undefined;

  try {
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

  try {
    if (file.type.startsWith("video/") || /\.(mov|mp4|m4v)$/i.test(file.name)) {
      const metadata = await readVideoMetadata(previewUrl);
      width = metadata.width;
      height = metadata.height;
      durationMs = metadata.durationMs;
    } else {
      const metadata = await readImageMetadata(file, previewUrl);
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

async function readImageMetadata(file: File, url: string) {
  try {
    const bitmap = await createImageBitmap(file);
    try { return { width: bitmap.width, height: bitmap.height }; }
    finally { bitmap.close(); }
  } catch { /* Some HEIC implementations require the image element. */ }
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image();
    const cleanup = () => { clearTimeout(timer); image.onload = null; image.onerror = null; image.removeAttribute('src'); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('Photo could not be opened.')); }, 20000);
    image.onload = () => { const result = { width: image.naturalWidth, height: image.naturalHeight }; cleanup(); resolve(result); };
    image.onerror = () => { cleanup(); reject(new Error('Photo format is not supported.')); };
    image.src = url;
  });
}

function readVideoMetadata(url: string) {
  return new Promise<{ width: number; height: number; durationMs: number }>((resolve, reject) => {
    const video = document.createElement("video");
    const cleanup = () => { clearTimeout(timer); video.onloadedmetadata = null; video.onerror = null; video.pause(); video.removeAttribute('src'); video.load(); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('Clip could not be opened.')); }, 20000);
    video.preload = "metadata";
    video.onloadedmetadata = () => { const result = {
      width: video.videoWidth,
      height: video.videoHeight,
      durationMs: Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0,
    }; cleanup(); resolve(result); };
    video.onerror = () => { cleanup(); reject(new Error('Video format is not supported.')); };
    video.src = url;
  });
}

export function isSupported(file: File) {
  return file.type.startsWith("image/") || file.type.startsWith("video/") || SUPPORTED_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(extension));
}

function mimeFromName(name: string) {
  if (/\.(mov|mp4|m4v)$/i.test(name)) return "video/mp4";
  if (/\.(heic|heif)$/i.test(name)) return "image/heic";
  return "image/jpeg";
}

