/**
 * Edits people make to objects: a name, an area, coordinates or any other
 * property set by hand. An edit is pinned: it wins over what sources send for
 * that property until someone reverts it, so a simulator or a gateway that
 * resends the old value every second does not undo it. Areas can be renamed
 * everywhere at once (every object in the area, and labels that mention it).
 *
 * Kept per workspace (in the browser demo: localStorage, shared by every tab
 * and the Studio) and audited by the platform.
 */

export interface ObjectEdit {
  value: unknown;
  by: string;
  at: number;
}

export interface AreaRename {
  name: string;
  by: string;
  at: number;
}

export interface EditsState {
  /** Object id → property → pinned value. `displayId` is the id people see. */
  objects: Record<string, Record<string, ObjectEdit>>;
  /** Old area name → new name. */
  areas: Record<string, AreaRename>;
}

export interface EditsStorage {
  load(): EditsState | null;
  save(s: EditsState): void;
  subscribe?(fn: () => void): () => void;
}

export class MemoryEditsStorage implements EditsStorage {
  private s: EditsState | null = null;
  load() {
    return this.s && (JSON.parse(JSON.stringify(this.s)) as EditsState);
  }
  save(s: EditsState) {
    this.s = JSON.parse(JSON.stringify(s));
  }
}

export class BrowserEditsStorage implements EditsStorage {
  constructor(private workspace: string) {}
  private get key() {
    return `platform.edits.${this.workspace}`;
  }
  load(): EditsState | null {
    try {
      return JSON.parse(localStorage.getItem(this.key) ?? 'null') as EditsState | null;
    } catch {
      return null;
    }
  }
  save(s: EditsState) {
    localStorage.setItem(this.key, JSON.stringify(s));
  }
  subscribe(fn: () => void) {
    const on = (e: StorageEvent) => e.key === this.key && fn();
    addEventListener('storage', on);
    return () => removeEventListener('storage', on);
  }
}

const empty = (): EditsState => ({ objects: {}, areas: {} });

export class ObjectEdits {
  private state: EditsState;
  private listeners = new Set<() => void>();
  /** What sources last sent for an edited property (shown next to the pinned value). */
  readonly sourceValues = new Map<string, unknown>();

  constructor(private store: EditsStorage) {
    this.state = store.load() ?? empty();
    store.subscribe?.(() => {
      this.state = store.load() ?? empty();
      this.emit();
    });
  }

  get snapshot(): EditsState {
    return this.state;
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private emit() {
    for (const l of this.listeners) l();
  }

  private write(fn: (s: EditsState) => void) {
    // Read first: another tab may have edited something else meanwhile.
    const s = this.store.load() ?? empty();
    fn(s);
    this.store.save(s);
    this.state = s;
    this.emit();
  }

  of(id: string): Record<string, ObjectEdit> {
    return this.state.objects[id] ?? {};
  }

  set(id: string, changes: Record<string, unknown>, by: string) {
    this.write((s) => {
      const o = (s.objects[id] ??= {});
      for (const [k, v] of Object.entries(changes)) {
        if (v === undefined) delete o[k];
        else o[k] = { value: v, by, at: Date.now() };
      }
      if (!Object.keys(o).length) delete s.objects[id];
    });
  }

  renameArea(from: string, to: string, by: string) {
    this.write((s) => {
      // Renaming back to an earlier name, or renaming a renamed area, keeps one entry per original name.
      const original = Object.entries(s.areas).find(([, r]) => r.name === from)?.[0] ?? from;
      if (to.trim() === '' || to === original) delete s.areas[original];
      else s.areas[original] = { name: to, by, at: Date.now() };
    });
  }

  /** The current name of an area (original names map to their new name). */
  area(name: string): string {
    return this.state.areas[name]?.name ?? name;
  }

  /** Text with every renamed area replaced (3D labels, presets). */
  rename(text: string): string {
    let out = text;
    for (const [from, r] of Object.entries(this.state.areas)) if (out.includes(from)) out = out.split(from).join(r.name);
    return out;
  }

  /**
   * Applied to every record before it is written: pinned values win, and an
   * area written under its old name is written under the new one.
   */
  overlay(id: string, props: Record<string, unknown>, zoneProperty = 'zone') {
    const z = props[zoneProperty];
    if (typeof z === 'string' && this.state.areas[z]) props[zoneProperty] = this.state.areas[z].name;
    const o = this.state.objects[id];
    if (!o) return;
    for (const [k, e] of Object.entries(o)) {
      if (k in props) this.sourceValues.set(`${id}.${k}`, props[k]);
      props[k] = e.value;
    }
  }
}
