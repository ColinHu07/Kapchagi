// Keep large jobs from competing for the same disk, worker and decoder in
// multiple tabs. Never queue a second export after a user has moved on.
export async function runRecapWork<T>(run: () => Promise<T>): Promise<T> {
  if (!navigator.locks) return run();
  return navigator.locks.request('kapchagi-media-work', { ifAvailable: true }, lock => {
    if (!lock) throw new Error('Another tab is working on a recap. Finish or pause it there first.');
    return run();
  });
}

// Model checkpoints save data for recovery. Ranking and rendering the strip
// wait until the scan finishes, is paused, or the draft is reopened.
export function checkpointDue(count: number, elapsedMs: number) {
  return count >= 48 || (count > 0 && elapsedMs >= 15000);
}

// Google's confirmation tab can still be visible when a small transfer
// finishes. Wait for the editor before starting its foreground-only scan.
export async function waitForEditor(signal: AbortSignal, page: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'> = document) {
  signal.throwIfAborted();
  if (!page.hidden) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      page.removeEventListener('visibilitychange', check);
      signal.removeEventListener('abort', cancel);
    };
    const check = () => {
      if (!page.hidden) { cleanup(); resolve(); }
    };
    const cancel = () => { cleanup(); reject(signal.reason); };
    page.addEventListener('visibilitychange', check);
    signal.addEventListener('abort', cancel);
  });
}
