/**
 * Binary files of the site's asset library (models, imagery, elevation),
 * stored apart from the definitions, which only name them by key. In the demo
 * they live in this browser's IndexedDB, shared by the Studio and the Console
 * on the same origin; a server runtime keeps them in object storage. Keys are
 * never reused: a new version of an asset gets a new key.
 */
export class BrowserAssetStore {
  private db: Promise<IDBDatabase> | null = null;
  private cache = new Map<string, Promise<Blob | undefined>>();
  constructor(private workspace: string) {}

  private open() {
    return (this.db ??= new Promise((resolve, reject) => {
      const r = indexedDB.open(`platform.assets.${this.workspace}`, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }));
  }

  private async tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction('files', mode);
      const req = fn(t.objectStore('files'));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error('Storage refused the file (quota?)'));
    });
  }

  async put(key: string, data: Blob) {
    await this.tx('readwrite', (s) => s.put(data, key));
    this.cache.set(key, Promise.resolve(data));
  }

  get(key: string): Promise<Blob | undefined> {
    let p = this.cache.get(key);
    if (!p) {
      p = this.tx('readonly', (s) => s.get(key) as IDBRequest<Blob | undefined>).catch(() => undefined);
      this.cache.set(key, p);
      // Misses are not cached: another tab may be writing the file right now.
      void p.then((b) => b || this.cache.delete(key));
    }
    return p;
  }

  async remove(key: string) {
    this.cache.delete(key);
    await this.tx('readwrite', (s) => s.delete(key));
  }

  keys() {
    return this.tx('readonly', (s) => s.getAllKeys() as IDBRequest<string[]>);
  }

  /** Bytes used by this origin and the browser's allowance, when it says. */
  async usage() {
    const e = await navigator.storage?.estimate?.();
    return { used: e?.usage ?? 0, quota: e?.quota ?? 0 };
  }
}

/** A key for a new file: never reused, so apps can cache by key forever. */
export const newAssetKey = (assetId: string, version: number, suffix: string) => `${assetId}@${version}.${Date.now().toString(36)}.${suffix}`;
