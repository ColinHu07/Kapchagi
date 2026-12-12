import type { LocalAssetManifest, PersistedLocalProject, StoryProject } from "./types";

const DB_NAME = "yearloom-local-v1";
const STORE_NAME = "projects";

export async function saveLocalProject(
  project: StoryProject,
  assets: LocalAssetManifest[],
) {
  const db = await openDb();
  const payload: PersistedLocalProject = {
    project,
    assets: assets.map((asset) => {
      const saved = { ...asset };
      delete saved.previewUrl;
      return saved;
    }),
    savedAt: new Date().toISOString(),
  };

  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(payload, project.id);
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = transaction.onabort = () => { db.close(); reject(transaction.error); };
  });
}

export async function loadLatestLocalProject(): Promise<PersistedLocalProject | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    // Older drafts can each carry hundreds of visual embeddings. Reading all
    // of them into a single array can exhaust the tab before the editor opens.
    let latest: PersistedLocalProject | null = null;
    const request = db.transaction(STORE_NAME).objectStore(STORE_NAME).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { db.close(); resolve(latest); return; }
      const value: PersistedLocalProject = cursor.value;
      if (!latest || value.savedAt > latest.savedAt) latest = value;
      cursor.continue();
    };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

export async function deleteLocalProject(projectId: string) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, "readwrite").objectStore(STORE_NAME).delete(projectId);
    request.onsuccess = () => { db.close(); resolve(); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

