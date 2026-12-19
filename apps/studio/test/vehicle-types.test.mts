/**
 * New vehicle types drawn with an uploaded model (Site › Vehicle models).
 * Run: node --import tsx apps/studio/test/vehicle-types.test.mts
 */
import type { PackageDef } from '@platform/contracts';
import { coalMining } from '@platform/coal-mining';
import { validate } from '../src/lib/model';
import { newVehicleBlocked, newVehicleType, VEHICLE_PRESETS } from '../src/lib/vehicleTypes';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra)}` : ''}`);
  if (!cond) failed++;
};

const def: PackageDef = structuredClone(coalMining);
def.site ??= { crs: def.site!.crs, assets: [], placements: [], geofences: [], layers: {} } as never;
def.site!.assets.push({ id: 'MDL-9', label: 'Hilux', kind: 'model', file: { key: 'k', name: 'MDL-9.glb', bytes: 1, format: 'glb' }, version: 1, addedAt: 0, model: { triangles: 1, meshes: 1, materials: 1, textures: 0, size: [2.65, 0.93, 0.91] } } as never);

const pickup = VEHICLE_PRESETS.find((p) => p.id === 'pickup')!;
const v = { label: pickup.label, spec: pickup.spec, assetId: 'MDL-9' };
ok(newVehicleBlocked(def, v) === null, 'a pickup with a model can be added');
ok(newVehicleBlocked(def, { ...v, assetId: '' }) === 'Choose or upload its 3D model.', 'not without a model');
ok(/real length/.test(newVehicleBlocked(def, { ...v, spec: { length: 0, width: 1, height: 1 } }) ?? ''), 'not without a real size');
ok(/already/.test(newVehicleBlocked(def, { ...v, label: 'Coal tipper' }) ?? ''), 'not a name already used');

const t = newVehicleType(def, v);
ok(t.id === 'double-cab-pickup' && t.plural === 'Double-cab pickups', 'id and plural from the name', [t.id, t.plural]);
ok(t.interfaces?.includes('vehicle'), 'it is a vehicle (trackers can be put in it)');
ok(t.render3d?.kind === 'model' && t.render3d.scale === 2, 'the model is scaled to the real length (2.65 m model → 5.3 m)', t.render3d);
ok(t.display?.position.from === 'property' && (t.display.position as { property: string }).property === 'position', 'it moves with its position');
const iface = def.interfaces!.find((i) => i.id === 'vehicle')!.properties;
ok(iface.every((p) => t.properties.some((x) => x.id === p)), 'it has every vehicle property', iface);
const truckPos = def.objectTypes.find((x) => x.id === 'haul-truck')!.properties.find((p) => p.id === 'position');
ok(JSON.stringify(t.properties.find((p) => p.id === 'position')) === JSON.stringify(truckPos), 'its position is defined like the trucks’');

def.objectTypes.push(t);
const errs = validate(def, { functionIds: [] }).filter((i) => i.level === 'error' && !/function|provides/i.test(i.message));
ok(errs.length === 0, 'the model with it passes the checks', errs.map((e) => e.message));
ok(/already/.test(newVehicleBlocked(def, v) ?? ''), 'a second one with the same name is refused');

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
