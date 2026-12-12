import type { AnalysisDescriptor } from "./types";
const SUPPORTED_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".mp4", ".mov", ".m4v"];
export async function readMediaDescriptor(file: File, id: string): Promise<AnalysisDescriptor> {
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

  return {
    id,
    name: file.name,
    mimeType: file.type || mimeFromName(file.name),
    size: file.size,
    captureTime,
    // The thumbnail pass supplies dimensions and clip length after filtering.
    width: 0, height: 0, durationMs: 0,
    locationLabel,
    camera,
  };
}

export function isSupported(file: File) {
  return file.type.startsWith("image/") || file.type.startsWith("video/") || SUPPORTED_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(extension));
}

function mimeFromName(name: string) {
  if (/\.(mov|mp4|m4v)$/i.test(name)) return "video/mp4";
  if (/\.(heic|heif)$/i.test(name)) return "image/heic";
  return "image/jpeg";
}

