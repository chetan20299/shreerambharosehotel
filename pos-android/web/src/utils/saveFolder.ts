import { download } from '../exports';

/**
 * Fixed folder for saved reports (File System Access API).
 * The person picks a folder once; the browser remembers the folder handle (kept in IndexedDB, it cannot live in
 * localStorage) and every report is written there under the same name pattern. Browsers without this API
 * (many Android phones) save to the Downloads folder instead.
 */
type Perm = 'granted' | 'denied' | 'prompt';
type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (o: { mode: 'readwrite' }) => Promise<Perm>;
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<Perm>;
};
const DB = 'srbh-files', STORE = 'handles', KEY = 'reportDir';

export const folderSupported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((ok, bad) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => bad(open.error);
    open.onsuccess = () => {
      const req = fn(open.result.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => { ok(req.result); open.result.close(); };
      req.onerror = () => { bad(req.error); open.result.close(); };
    };
  });
}
const getHandle = () => idb<DirHandle | undefined>('readonly', (s) => s.get(KEY) as IDBRequest<DirHandle | undefined>).catch(() => undefined);

export async function folderName() { return (await getHandle())?.name ?? null; }

/** Opens the folder picker (needs a tap). Returns the folder name. */
export async function pickFolder() {
  const h = await (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker({ id: 'srbh-reports', mode: 'readwrite', startIn: 'documents' });
  await idb('readwrite', (s) => s.put(h, KEY));
  return h.name;
}
export const forgetFolder = () => idb('readwrite', (s) => s.delete(KEY)).catch(() => undefined);

/** Writes into the chosen folder (asks permission again if the browser forgot it); otherwise downloads. */
export async function saveReport(blob: Blob, name: string): Promise<'saved' | 'downloaded'> {
  const h = await getHandle();
  if (h) {
    try {
      let perm: Perm = (await h.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
      if (perm !== 'granted') perm = (await h.requestPermission?.({ mode: 'readwrite' })) ?? 'denied';
      if (perm === 'granted') {
        const w = await (await h.getFileHandle(name, { create: true })).createWritable();
        await w.write(blob); await w.close();
        return 'saved';
      }
    } catch { /* folder moved / permission refused → fall back to Downloads */ }
  }
  download(blob, name);
  return 'downloaded';
}
