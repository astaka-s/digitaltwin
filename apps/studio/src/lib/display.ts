import type { MarkerShape, ObjectTypeDef, PackageDef, PropertyDef } from '@platform/contracts';

/**
 * How a twin type shows in Vision (the wizard's step 6, and the Show in
 * Vision dialog): its look in 3D, where its objects are, its card, its status
 * colour and its layer. Pure: no React, no state.
 */

export type Look = 'none' | 'marker' | 'model';
export type PositionFrom = 'fixed' | 'property' | 'gps';

export interface DisplayDraft {
  look: Look;
  shape: MarkerShape;
  color: string;
  /** Marker height, metres. */
  size: number;
  assetId?: string;
  scale: number;
  position: PositionFrom;
  /** For 'property': a position property ([x, y, z] site metres). */
  positionProperty?: string;
  /** For 'gps': the properties holding latitude and longitude. */
  lat?: string;
  lon?: string;
  /** For 'fixed': where each object stands. */
  pins: Record<string, { x: number; z: number }>;
  tagProperty?: string;
  /** Values on the card, in order (the first gets the trend line). */
  card: string[];
  statusProperty?: string;
  layer: string;
}

export const SHAPES: { id: MarkerShape; label: string; about: string }[] = [
  { id: 'pin', label: 'Pin', about: 'A sensor or a point' },
  { id: 'cabinet', label: 'Cabinet', about: 'A PLC, panel or switch' },
  { id: 'mast', label: 'Mast', about: 'A radio, camera or weather mast' },
  { id: 'pole', label: 'Pole', about: 'A light or signal' },
  { id: 'tank', label: 'Tank', about: 'A tank or silo' },
  { id: 'pump', label: 'Pump', about: 'A pump or motor' },
  { id: 'box', label: 'Block', about: 'A building or container' },
];

/** Marker colours (identity of a layer; status shows on the light, in the status colours). */
export const COLORS = ['#33d1ff', '#ffb020', '#a78bfa', '#2dd4bf', '#f472b6', '#e5e7eb'];

const LAT = /^(lat|latitude|gpslat)$/i;
const LON = /^(lon|lng|long|longitude|gpslon)$/i;

/** A property that is (or names) a position, by its type or its name. */
export const positionProps = (t: ObjectTypeDef) => t.properties.filter((p) => p.type === 'vec3');
export const latProp = (t: ObjectTypeDef) => t.properties.find((p) => LAT.test(p.id) || LAT.test(p.label.replace(/\s/g, '')));
export const lonProp = (t: ObjectTypeDef) => t.properties.find((p) => LON.test(p.id) || LON.test(p.label.replace(/\s/g, '')));
const numeric = (p: PropertyDef) => p.type === 'number' || p.type === 'integer';

/** The draft for a type: what it has, or good first choices. */
export function draftFrom(def: PackageDef, t: ObjectTypeDef, family?: string): DisplayDraft {
  const r = t.render3d;
  const shown = t.display;
  const pins: DisplayDraft['pins'] = {};
  const ids = new Set(objectsOf(def, t.id));
  for (const p of def.site?.pins ?? []) if (ids.has(p.objectId)) pins[p.objectId] = { x: p.x, z: p.z };
  const lat = latProp(t);
  const lon = lonProp(t);
  const pos = positionProps(t)[0];
  const position: PositionFrom = shown ? (shown.position.from === 'fixed' ? 'fixed' : 'property') : pos ? 'property' : lat && lon ? 'gps' : 'fixed';
  const card = t.properties.filter((p) => p.cardOrder !== undefined).sort((a, b) => a.cardOrder! - b.cardOrder!).map((p) => p.id);
  const firstNum = t.properties.find((p) => numeric(p) && p.id !== 'lat' && p.id !== 'lon');
  return {
    look: r?.kind === 'model' ? 'model' : r?.kind === 'marker' || !shown ? 'marker' : 'none',
    shape: (r?.kind === 'marker' && r.shape) || defaultShape(family, t),
    color: (r?.kind === 'marker' && r.color) || COLORS[0],
    size: (r?.kind === 'marker' && r.size) || 8,
    assetId: r?.kind === 'model' ? r.assetId : undefined,
    scale: r?.kind === 'model' ? (r.scale ?? 1) : 1,
    position,
    positionProperty: shown?.position.from === 'property' ? shown.position.property : pos?.id,
    lat: lat?.id,
    lon: lon?.id,
    pins,
    tagProperty: shown ? shown.tagProperty : firstNum?.id,
    card: card.length ? card : t.properties.filter((p) => p.type !== 'vec3' && p.type !== 'json').slice(0, 6).map((p) => p.id),
    statusProperty: t.statusProperty,
    layer: shown?.layer ?? t.category ?? t.plural,
  };
}

function defaultShape(family: string | undefined, t: ObjectTypeDef): MarkerShape {
  const n = `${t.label} ${t.id}`.toLowerCase();
  if (/pump|motor/.test(n)) return 'pump';
  if (/tank|silo|sump/.test(n)) return 'tank';
  if (/plc|panel|switch|router|cabinet|meter/.test(n)) return 'cabinet';
  if (/weather|radio|mast|antenna|camera/.test(n)) return 'mast';
  if (/light|signal|pole/.test(n)) return 'pole';
  return family === 'network' ? 'cabinet' : 'pin';
}

/** Object ids of a type the definition knows of (pins and fixed mapping keys). */
export function objectsOf(def: PackageDef, typeId: string): string[] {
  const out = new Set<string>();
  for (const m of def.mappings) {
    if (m.objectType !== typeId) continue;
    if (m.key.from === 'fixed' && m.key.id) out.add(m.key.id);
    const s = def.sources.find((x) => x.id === m.source);
    if (m.key.from === 'subject' && typeof s?.settings.subject === 'string' && s.settings.subject) out.add(s.settings.subject);
  }
  return [...out];
}

/** What blocks saving the draft, if anything. */
export function displayProblem(t: ObjectTypeDef, d: DisplayDraft, _objects: string[] = []): string | null {
  if (d.look === 'none') return null;
  if (d.look === 'model' && !d.assetId) return 'Pick a model from the library.';
  if (d.position === 'property' && !t.properties.some((p) => p.id === d.positionProperty)) return 'Pick the position value.';
  if (d.position === 'gps' && (!d.lat || !d.lon)) return 'Pick the latitude and longitude values.';
  return null;
}

/** A note, not a block: what still has to be done for it to show. */
export function displayNote(d: DisplayDraft, objects: string[]): string | null {
  if (d.look === 'none' || d.position !== 'fixed') return null;
  const left = objects.filter((o) => !d.pins[o]).length;
  if (!objects.length) return 'Its objects can be placed once their data arrives (Show in Vision).';
  return left ? `${left} of ${objects.length} not placed yet: they show on the site once placed (now, or later from Show in Vision).` : null;
}

export const SITE_POS = '_sitePos';

/** Write the draft into the definition (in place). Returns what changed, in words. */
export function applyDisplay(def: PackageDef, typeId: string, d: DisplayDraft): string[] {
  const t = def.objectTypes.find((x) => x.id === typeId);
  if (!t) return [];
  const out: string[] = [];
  // Card: the chosen values in order; the rest stay readable but off the card.
  t.properties.forEach((p) => {
    const i = d.card.indexOf(p.id);
    if (i >= 0) p.cardOrder = i + 1;
    else delete p.cardOrder;
  });
  out.push(`Card: ${d.card.length} value${d.card.length === 1 ? '' : 's'}`);
  if (d.statusProperty && t.properties.some((p) => p.id === d.statusProperty)) t.statusProperty = d.statusProperty;
  else delete t.statusProperty;

  if (d.look === 'none') {
    t.render3d = { kind: 'none' };
    delete t.display;
    out.push('Not drawn in 3D');
    return out;
  }
  t.render3d = d.look === 'model' ? { kind: 'model', assetId: d.assetId!, scale: d.scale } : { kind: 'marker', shape: d.shape, color: d.color, size: d.size };

  let property = d.positionProperty ?? '';
  if (d.position === 'gps' && d.lat && d.lon) {
    // GPS to site metres in each pipeline that brings both values.
    if (!t.properties.some((p) => p.id === 'position')) t.properties.push({ id: 'position', label: 'Position on the site', type: 'vec3', systemOfRecord: 'sensor', description: 'From latitude and longitude (site metres).' });
    property = 'position';
    let n = 0;
    for (const m of def.mappings) {
      if (m.objectType !== typeId) continue;
      const la = m.fields.find((f) => f.property === d.lat)?.path;
      const lo = m.fields.find((f) => f.property === d.lon)?.path;
      if (!la || !lo) continue;
      m.computed = [...(m.computed ?? []).filter((c) => c.path !== SITE_POS), { path: SITE_POS, expr: `site(${la}, ${lo})`, description: 'GPS to site metres' }];
      m.fields = [...m.fields.filter((f) => f.property !== 'position'), { property: 'position', path: SITE_POS }];
      n++;
    }
    out.push(n ? `Position from latitude and longitude (${n} pipeline${n === 1 ? '' : 's'})` : 'Position from latitude and longitude: no pipeline brings both yet');
  }
  t.display = {
    position: d.position === 'fixed' ? { from: 'fixed' } : { from: 'property', property },
    ...(d.tagProperty ? { tagProperty: d.tagProperty } : {}),
    ...(d.layer.trim() ? { layer: d.layer.trim() } : {}),
  };
  if (d.position === 'fixed' && def.site) {
    const ids = Object.keys(d.pins);
    def.site.pins = [...(def.site.pins ?? []).filter((p) => !ids.includes(p.objectId)), ...ids.map((id) => ({ objectId: id, type: typeId, x: Math.round(d.pins[id].x * 10) / 10, z: Math.round(d.pins[id].z * 10) / 10 }))];
    out.push(`${ids.length} object${ids.length === 1 ? '' : 's'} placed`);
  }
  out.push(d.look === 'model' ? 'Drawn with a library model' : `Drawn as a ${d.shape}`);
  return out;
}
