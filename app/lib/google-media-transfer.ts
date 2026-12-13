// Share the per-file limit. Keep the browser on its native response.blob()
// path, rather than bouncing every network chunk through the main JS thread.
export const GOOGLE_MEDIA_LIMIT = 64 * 1024 * 1024;
export const GOOGLE_MEDIA_SIZE_ERROR = 'This file exceeds the 64 MB web import limit. Use a shorter clip.';
export const GOOGLE_MEDIA_SIZE_HEADER = 'x-kapchagi-media-bytes';

// If Google sends no usable length, bound the stream at the Worker. Pull only
// as fast as the client reads, and fail the stream instead of truncating it.
export function limitMediaStream(body: ReadableStream<Uint8Array>, limit = GOOGLE_MEDIA_LIMIT) {
  const reader = body.getReader();
  let size = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const result = await reader.read();
      if (result.done) { controller.close(); return; }
      size += result.value.byteLength;
      if (size > limit) {
        controller.error(new Error(GOOGLE_MEDIA_SIZE_ERROR));
        await reader.cancel();
        return;
      }
      controller.enqueue(result.value);
    },
    cancel: reason => reader.cancel(reason),
  });
}

export async function readMediaResponse(response: Response): Promise<Blob> {
  const length = Number(response.headers.get(GOOGLE_MEDIA_SIZE_HEADER) || response.headers.get('content-length'));
  if (length > GOOGLE_MEDIA_LIMIT) {
    await response.body?.cancel();
    throw new Error(GOOGLE_MEDIA_SIZE_ERROR);
  }
  const blob = await response.blob();
  if (blob.size > GOOGLE_MEDIA_LIMIT) throw new Error(GOOGLE_MEDIA_SIZE_ERROR);
  if (!blob.size || (length > 0 && blob.size !== length) || !/^(?:image|video)\//.test(blob.type)) {
    throw new Error('Incomplete photo or video. Please retry.');
  }
  return blob;
}
