import type { ConnectorEnv } from './connectors';

/**
 * Where a runtime keeps secrets and uploaded files. Definitions only hold
 * references to them, so publishing, exporting or sharing definitions never
 * leaks a password. On a server these are a vault and object storage; in the
 * browser demo they stay in this browser's storage and never leave it.
 */
export interface SecretStore {
  get(name: string): string | undefined;
  set(name: string, value: string): void;
  remove(name: string): void;
  names(): string[];
}

export interface FileStore {
  get(id: string): string | undefined;
  put(id: string, content: string, meta: FileMeta): void;
  meta(id: string): FileMeta | undefined;
  remove(id: string): void;
}

export interface FileMeta {
  name: string;
  size: number;
  uploadedAt: number;
}

class LocalMap {
  constructor(private key: string) {}
  read(): Record<string, unknown> {
    try {
      return JSON.parse(localStorage.getItem(this.key) ?? '{}') as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  write(v: Record<string, unknown>) {
    localStorage.setItem(this.key, JSON.stringify(v));
  }
}

export class BrowserSecretStore implements SecretStore {
  private m: LocalMap;
  constructor(workspace: string) {
    this.m = new LocalMap(`platform.secrets.${workspace}`);
  }
  get(name: string) {
    const v = this.m.read()[name];
    return typeof v === 'string' ? v : undefined;
  }
  set(name: string, value: string) {
    this.m.write({ ...this.m.read(), [name]: value });
  }
  remove(name: string) {
    const all = this.m.read();
    delete all[name];
    this.m.write(all);
  }
  names() {
    return Object.keys(this.m.read());
  }
}

/** Files in the browser demo: kept small (a few MB), one localStorage entry each. */
export class BrowserFileStore implements FileStore {
  constructor(private workspace: string) {}
  private key = (id: string) => `platform.files.${this.workspace}.${id}`;
  get(id: string) {
    return localStorage.getItem(this.key(id)) ?? undefined;
  }
  put(id: string, content: string, meta: FileMeta) {
    localStorage.setItem(this.key(id), content);
    localStorage.setItem(`${this.key(id)}.meta`, JSON.stringify(meta));
  }
  meta(id: string) {
    try {
      const raw = localStorage.getItem(`${this.key(id)}.meta`);
      return raw ? (JSON.parse(raw) as FileMeta) : undefined;
    } catch {
      return undefined;
    }
  }
  remove(id: string) {
    localStorage.removeItem(this.key(id));
    localStorage.removeItem(`${this.key(id)}.meta`);
  }
}

export const envFrom = (secrets: SecretStore, files: FileStore): ConnectorEnv => ({
  secret: (n) => secrets.get(n),
  file: (id) => files.get(id),
});
