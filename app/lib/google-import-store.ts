import type { GoogleImportJob } from './google-import-queue';
export async function importJob(action: 'read' | 'write' | 'clear', job?: GoogleImportJob): Promise<GoogleImportJob | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('kapchagi-import-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('job');
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error('Allow website storage to resume imports.'));
  });
  try { return await new Promise((resolve, reject) => {
    const transaction = db.transaction('job', action === 'read' ? 'readonly' : 'readwrite');
    const store = transaction.objectStore('job');
    // Resume always requests fresh signed URLs. Never persist (or repeatedly
    // clone) the entire selection of URLs at each progress checkpoint.
    const request = action === 'read' ? store.get('current')
      : action === 'write' ? store.put({ ...job, items: [] }, 'current') : store.delete('current');
    transaction.oncomplete = () => resolve(action === 'read' ? request.result : undefined);
    transaction.onerror = transaction.onabort = () => reject(new Error('Could not save import progress in website storage.'));
  }); } finally { db.close(); }
}
