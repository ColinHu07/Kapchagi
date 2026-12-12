import type { LocalAssetManifest } from './types';
import type { ImportReport } from './import-report';
export type GoogleItem = { id: string; name: string; type: 'PHOTO' | 'VIDEO'; captureTime: string; width: number; height: number; camera: string; contentUrl: string };
export type GoogleImportJob = { sessionId: string; expiresAt: string; items: GoogleItem[]; completed: string[]; report: ImportReport };

export async function runImportQueue(job: GoogleImportJob, options: {
  signal: AbortSignal;
  concurrency?: number;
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
  // Interleave months so a slow batch still covers the year. Serialize saves,
  // but allow several photo transfers and at most one large video in flight.
  const months = new Map<string, GoogleItem[]>();
  for (const item of remaining) {
    const key = item.captureTime?.slice(0, 7) ?? '';
    if (!months.has(key)) months.set(key, []);
    months.get(key)!.push(item);
  }
  const queue: GoogleItem[] = [];
  while (queue.length < remaining.length) for (const group of months.values()) {
    const item = group.shift();
    if (item) queue.push(item);
  }
  let saving = Promise.resolve(), videoBusy = false, stopped = false;
  async function consume() {
    while (!stopped && queue.length) {
      options.signal.throwIfAborted();
      const index = queue.findIndex(item => !videoBusy || item.type !== 'VIDEO');
      if (index < 0) return;
      const [item] = queue.splice(index, 1);
      if (item.type === 'VIDEO') videoBusy = true;
      let asset: LocalAssetManifest | undefined, reason = '';
      try { asset = await options.load(item); }
      catch (error) {
        options.signal.throwIfAborted();
        if (error instanceof Error && /website storage/.test(error.message)) throw error;
        reason = error instanceof Error ? error.message : 'Download failed.';
      } finally { if (item.type === 'VIDEO') videoBusy = false; }
      saving = saving.then(async () => {
        if (stopped) return;
        if (asset) { completed.add(item.id); job.completed.push(item.id); }
        else job.report.failed.push({ id: item.id, name: item.name, reason });
        job.report.imported = completed.size;
        job.report.pending--;
        const done = job.items.length - job.report.pending;
        options.progress(`${job.report.selected} selected · ${completed.size} saved · ${job.report.selected - job.items.length} filtered · ${job.report.failed.length} failed · ${job.report.pending} left`, Math.round(done / job.items.length * 100));
        await options.checkpoint(job, asset);
      });
      await saving;
    }
  }
  const workers = Array.from({ length: options.concurrency ?? 1 }, () => consume().catch(error => { stopped = true; throw error; }));
  const results = await Promise.allSettled(workers);
  const failed = results.find(result => result.status === 'rejected');
  if (failed) {
    if (options.signal.aborted) await options.checkpoint(job);
    throw failed.reason;
  }
  options.signal.throwIfAborted();
  job.report.complete = true;
  await options.checkpoint(job);
  return job.report;
}
