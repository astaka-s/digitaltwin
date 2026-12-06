import { useEffect, useState } from 'react';
import type { AssetDef, PackageDef, SiteDef } from '@platform/contracts';
import { BrowserAssetStore } from '@platform/runtime';
import { WORKSPACE } from '../state/studio';

/** Files of the Site & 3D library, in this browser (the Console reads the same store). */
export const assetStore = new BrowserAssetStore(WORKSPACE);

const EMPTY_SITE = (): SiteDef => ({
  crs: { datum: 'WGS 84', projection: 'UTM', zone: 50, hemisphere: 'S', origin: { easting: 0, northing: 0, elevation: 0 } },
  assets: [],
  placements: [],
  layers: {},
  geofences: [],
});

/** The site section of a definition, created when first edited. */
export const siteOf = (d: PackageDef): SiteDef => {
  d.site ??= EMPTY_SITE();
  d.site.assets ??= [];
  d.site.placements ??= [];
  d.site.layers ??= {};
  d.site.geofences ??= [];
  return d.site;
};

export const mb = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);

export const nextId = (prefix: string, taken: { id: string }[]) => {
  let n = taken.length + 1;
  let id = `${prefix}-${String(n).padStart(2, '0')}`;
  while (taken.some((t) => t.id === id)) id = `${prefix}-${String(++n).padStart(2, '0')}`;
  return id;
};

/** A stored file as an object URL (revoked when the component goes away). */
export function useAssetUrl(key: string | undefined) {
  const [url, setUrl] = useState<{ key: string; url: string | null; missing: boolean } | null>(null);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    let made: string | null = null;
    void assetStore.get(key).then((b) => {
      if (!alive) return;
      made = b ? URL.createObjectURL(b) : null;
      setUrl({ key, url: made, missing: !b });
    });
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [key]);
  return url?.key === key ? url : null;
}

/** Which library files are missing in this browser (the definitions travel; the files stay where they were uploaded). */
export function useMissingFiles(list: AssetDef[]) {
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const k = list.map((a) => a.file.key).join('|');
  useEffect(() => {
    let alive = true;
    void assetStore.keys().then((keys) => {
      const have = new Set(keys);
      alive && setMissing(new Set(list.filter((a) => !have.has(a.file.key)).map((a) => a.id)));
    });
    return () => {
      alive = false;
    };
  }, [k]);
  return missing;
}

export const FENCE_KINDS = [
  { value: 'exclusion', label: 'Exclusion zone' },
  { value: 'speed', label: 'Speed zone' },
  { value: 'area', label: 'Named area' },
] as const;

export const FENCE_COLOUR = { exclusion: '#ff453a', speed: '#ffb020', area: '#33d1ff' } as const;

/** Fleet types the twin draws as moving vehicles (a library model can replace the built-in one). */
export const FLEET_TYPES = ['haul-truck', 'coal-tipper'];
