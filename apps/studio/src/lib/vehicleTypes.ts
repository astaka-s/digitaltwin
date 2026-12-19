import type { ObjectTypeDef, PackageDef, PropertyDef, SpecDims } from '@platform/contracts';
import { VEHICLE_INTERFACE } from './industry';

/** Common vehicles and machines with typical sizes (length × width × height, m): a start, changed to the real one. */
export const VEHICLE_PRESETS: { id: string; label: string; spec: SpecDims }[] = [
  { id: 'pickup', label: 'Double-cab pickup', spec: { length: 5.3, width: 1.86, height: 1.82 } },
  { id: 'light-vehicle', label: 'Light vehicle', spec: { length: 4.8, width: 1.9, height: 1.85 } },
  { id: 'crew-bus', label: 'Crew bus', spec: { length: 9, width: 2.4, height: 3.2 } },
  { id: 'water-truck', label: 'Water truck', spec: { length: 9.5, width: 2.5, height: 3.4 } },
  { id: 'fuel-truck', label: 'Fuel truck', spec: { length: 8.5, width: 2.5, height: 3.3 } },
  { id: 'service-truck', label: 'Service truck', spec: { length: 8, width: 2.5, height: 3.2 } },
  { id: 'dump-truck', label: 'Dump truck', spec: { length: 8.6, width: 2.5, height: 3.4 } },
  { id: 'grader', label: 'Grader', spec: { length: 10.9, width: 3.1, height: 3.6 } },
  { id: 'dozer', label: 'Dozer', spec: { length: 8.5, width: 4.9, height: 4.5 } },
  { id: 'wheel-loader', label: 'Wheel loader', spec: { length: 11.6, width: 4.2, height: 4.9 } },
  { id: 'excavator', label: 'Excavator', spec: { length: 12, width: 3.5, height: 4.5 } },
  { id: 'crane', label: 'Mobile crane', spec: { length: 13, width: 2.8, height: 3.9 } },
];

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** What a vehicle's position and movement look like when no type in the model has them yet. */
const FALLBACK: Record<string, PropertyDef> = {
  position: { id: 'position', label: 'Position', type: 'vec3', systemOfRecord: 'sensor', description: 'Site coordinates (m): east, up, south' },
  speedKmh: { id: 'speedKmh', label: 'Speed', type: 'number', unit: 'km/h', systemOfRecord: 'sensor', decimals: 1 },
  heading: { id: 'heading', label: 'Heading', type: 'number', unit: '°', systemOfRecord: 'sensor' },
  lat: { id: 'lat', label: 'Latitude', type: 'number', systemOfRecord: 'sensor', decimals: 6 },
  lon: { id: 'lon', label: 'Longitude', type: 'number', systemOfRecord: 'sensor', decimals: 6 },
};

/** The vehicle interface's properties, as the model's vehicle types already define them. */
function vehicleProperties(def: PackageDef): PropertyDef[] {
  const ids = def.interfaces?.find((i) => i.id === VEHICLE_INTERFACE)?.properties ?? Object.keys(FALLBACK);
  const vehicles = def.objectTypes.filter((t) => t.interfaces?.includes(VEHICLE_INTERFACE));
  return ids.map((id) => {
    for (const t of vehicles) {
      const p = t.properties.find((x) => x.id === id);
      if (p) return structuredClone(p);
    }
    return structuredClone(FALLBACK[id] ?? { id, label: id, type: 'string', systemOfRecord: 'sensor' });
  });
}

export interface NewVehicle {
  label: string;
  spec: SpecDims;
  /** A model in the site library. */
  assetId: string;
}

/** Why a new vehicle type cannot be added yet, or null. */
export function newVehicleBlocked(def: PackageDef, v: NewVehicle): string | null {
  const name = v.label.trim();
  if (!name) return 'Give the type a name.';
  if (!slug(name)) return 'Use letters or digits in the name.';
  const id = slug(name);
  if (def.objectTypes.some((t) => t.id === id || t.label.toLowerCase() === name.toLowerCase())) return `There is already a type “${name}”.`;
  if (!(v.spec.length > 0 && v.spec.width > 0 && v.spec.height > 0)) return 'Give its real length, width and height.';
  if (!v.assetId) return 'Choose or upload its 3D model.';
  return null;
}

/**
 * A vehicle type drawn with a library model, sized to its real length, that
 * moves with its position (a GPS tracker or any source that maps one).
 */
export function newVehicleType(def: PackageDef, v: NewVehicle): ObjectTypeDef {
  const name = v.label.trim();
  const asset = def.site?.assets.find((a) => a.id === v.assetId);
  const along = asset?.model?.size[0];
  const scale = along ? Math.round((v.spec.length / along) * 1000) / 1000 : 1;
  const own = vehicleProperties(def);
  return {
    id: slug(name),
    label: name,
    plural: /s$/i.test(name) ? name : `${name}s`,
    icon: 'truck',
    category: 'Vehicles',
    interfaces: [VEHICLE_INTERFACE],
    titleTemplate: `${name} {id}`,
    zoneProperty: 'zone',
    render3d: { kind: 'model', assetId: v.assetId, spec: { ...v.spec }, scale },
    display: { position: { from: 'property', property: 'position' }, layer: 'Vehicles' },
    properties: [
      { id: 'name', label: 'Name', type: 'string', systemOfRecord: 'erp' },
      { id: 'zone', label: 'Area', type: 'string', systemOfRecord: 'platform' },
      ...own.filter((p) => p.id !== 'name' && p.id !== 'zone'),
    ],
  };
}
