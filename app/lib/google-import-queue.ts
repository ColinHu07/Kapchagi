import type { LocalAssetManifest } from './types';
import type { ImportReport } from './import-report';
export type GoogleItem = { id: string; name: string; type: 'PHOTO' | 'VIDEO'; captureTime: string; width: number; height: number; camera: string; contentUrl: string };
export type GoogleImportJob = { sessionId: string; expiresAt: string; items: GoogleItem[]; completed: string[]; report: ImportReport };

export async function runImportQueue(job: GoogleImportJob, options: {
  signal: AbortSignal;
  load: (item: GoogleItem) => Promise<LocalAssetManifest>;
  checkpoint: (job: GoogleImportJob, asset?: LocalAssetManifest) => Promise<void>;
  progress: (message: string, percent: number) => void;
}) {
  const completed = new Set(job.completed);
  const remaining = job.items.filter(item => !completed.has(item.id));
  job.report.failed = [];
  job.report.pending = remaining.length;
  job.report.complete = false;
  await options.checkpoint(job);
  for (let index = 0; index < remaining.length; index++) {
    options.signal.throwIfAborted();
    const item = remaining[index];
    options.progress(`Importing ${job.items.length - remaining.length + index + 1} of ${job.items.length}`, Math.round(index / Math.max(1, remaining.length) * 100));
    let asset: LocalAssetManifest | undefined;
    try { asset = await options.load(item); }
    catch (error) {
      options.signal.throwIfAborted();
      if (error instanceof Error && /website storage/.test(error.message)) throw error;
      job.report.failed.push({ id: item.id, name: item.name, reason: error instanceof Error ? error.message : 'Download failed.' });
    }
    if (asset) { completed.add(item.id); job.completed = [...completed]; }
    job.report.imported = completed.size;
    job.report.pending = remaining.length - index - 1;
    await options.checkpoint(job, asset);
  }
  job.report.complete = true;
  await options.checkpoint(job);
  return job.report;
}
