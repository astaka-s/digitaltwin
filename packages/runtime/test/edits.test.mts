/**
 * Object editing: pinned values win over what sources send until reverted,
 * area renames reach objects and labels, the shown id is checked, ERP-fed and
 * calculated properties are locked, and every edit is audited.
 * Run: node --import tsx packages/runtime/test/edits.test.mts
 */
import type { ConnectorManifest } from '@platform/contracts';
import { MemoryEditsStorage, MemoryRegistryStorage, ObjectEdits, Platform, type Connector } from '@platform/runtime';
import { coalMining, DEMO_SOURCE, functions } from '@platform/coal-mining';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};

// A stand-in for the site simulator: sends the jetty and the tug every tick, as the demo does.
let tide = 1.0;
const sim: Connector = {
  manifest: { id: 'simulator', label: 'Test simulator', kind: 'simulator', settings: [], streams: [] } as unknown as ConnectorManifest,
  start(ctx) {
    const send = () => {
      tide += 0.1;
      const base = { model: 'Pile trestle', zone: 'Bunati Port', state: 'Operational', health: 95 };
      ctx.emit({ source: ctx.source.id, type: 'jetty', subject: 'JT-01', time: Date.now(), data: { ...base, name: 'Bunati Barge Jetty', length: 1200, berthDepth: 8.5, tide: tide.toFixed(1) } });
      ctx.emit({ source: ctx.source.id, type: 'tug', subject: 'TB-01', time: Date.now(), data: { ...base, name: 'Tug TB Sungai Kutai', state: 'Standby' } });
    };
    send();
    return { tick: send, stop() {} };
  },
};

const edits = new MemoryEditsStorage();
const make = () => new Platform({ seed: coalMining, storage: new MemoryRegistryStorage(), connectors: [sim], functions, actor: 'test', edits });
let p = make();
const run = () => {
  p.tick(0.1);
  p.objects.flush();
};
run();
ok(p.get('JT-01')?.props.name === 'Bunati Barge Jetty', 'the jetty arrives from the source', p.get('JT-01')?.props);

// ── Pinned name survives the source ──
let r = p.editObject('JT-01', { name: 'Port XXX Barge Jetty' }, 'Ana');
ok(r.ok, 'name edited', r.message);
run();
run();
ok(p.get('JT-01')!.props.name === 'Port XXX Barge Jetty', 'the edited name stays while the source keeps sending the old one', p.get('JT-01')!.props.name);
ok(p.describe('JT-01')?.title === 'Port XXX Barge Jetty', 'the card title follows the edit');
let info = p.editInfo('JT-01')!;
const nameRow = info.properties.find((x) => x.id === 'name')!;
ok(nameRow.pinned?.by === 'Ana' && nameRow.sourceValue === 'Bunati Barge Jetty', 'the editor shows who edited it and what the source sends', nameRow);
ok(p.audit.some((a) => a.action === 'object.edit' && a.actor === 'Ana' && a.ok), 'the edit is audited');

// ── Shown id ──
r = p.editObject('JT-01', { displayId: 'TB-01' }, 'Ana');
ok(!r.ok && /already the id/.test(r.message ?? ''), 'a shown id that is another object’s id is refused', r.message);
r = p.editObject('JT-01', { displayId: 'JTY-BNT-01' }, 'Ana');
run();
ok(r.ok && p.describe('JT-01')?.id === 'JTY-BNT-01' && p.get('JT-01'), 'the shown id changes; the key stays JT-01', p.describe('JT-01')?.id);

// ── Numbers and checks ──
r = p.editObject('JT-01', { berthDepth: 'deep' }, 'Ana');
ok(!r.ok && /number/.test(r.message ?? ''), 'a number property refuses text', r.message);
p.objects.upsert('haul-truck', 'HT-01', { name: 'HT-01', position: [0, 0, 0] });
p.objects.flush();
r = p.editObject('HT-01', { position: ['10', '2', '-30'] }, 'Ana');
ok(r.ok && JSON.stringify(p.get('HT-01')!.props.position) === '[10,2,-30]', 'position (site metres) edited', [r.message, p.get('HT-01')!.props.position]);
r = p.editObject('HT-01', { position: [1, 2] }, 'Ana');
ok(!r.ok && /three numbers/.test(r.message ?? ''), 'a position needs three numbers', r.message);
r = p.editObject('JT-01', { nope: 1 }, 'Ana');
ok(!r.ok, 'an unknown property is refused');

// ── Revert goes back to the source ──
r = p.editObject('JT-01', { name: undefined }, 'Ana');
ok(r.ok && p.get('JT-01')!.props.name === 'Bunati Barge Jetty', 'revert restores the source value at once', p.get('JT-01')!.props.name);
run();
ok(p.get('JT-01')!.props.name === 'Bunati Barge Jetty' && !p.editInfo('JT-01')!.properties.find((x) => x.id === 'name')!.pinned, 'and the source drives it again');

// ── Area rename ──
r = p.renameArea('Bunati Port', 'Port XXX', 'Ana');
ok(r.ok && p.get('JT-01')!.props.zone === 'Port XXX' && p.get('TB-01')!.props.zone === 'Port XXX', 'renaming the area moves every object in it', [p.get('JT-01')!.props.zone, p.get('TB-01')!.props.zone]);
run();
ok(p.get('TB-01')!.props.zone === 'Port XXX', 'the source’s old area name is written as the new one');
ok(p.edits.rename('Bunati Port · Barge Jetty') === 'Port XXX · Barge Jetty' && p.edits.rename('Bunati Port & Jetty') === 'Port XXX & Jetty', 'labels and views that mention the area are renamed');
r = p.renameArea('Port XXX', 'Port YYY', 'Ana');
run();
ok(Object.keys(p.edits.snapshot.areas).join() === 'Bunati Port' && p.get('TB-01')!.props.zone === 'Port YYY', 'renaming again keeps one rename per original name', p.edits.snapshot.areas);

// ── Edits persist (storage) and apply to a new runtime ──
p = make();
run();
ok(p.get('JT-01')!.props.zone === 'Port YYY' && p.describe('JT-01')?.id === 'JTY-BNT-01' && p.edits.of('HT-01').position, 'a new runtime (a reload) gets the edits back', p.get('JT-01')!.props);
r = p.renameArea('Port YYY', 'Bunati Port', 'Ana');
run();
ok(!Object.keys(p.edits.snapshot.areas).length && p.get('TB-01')!.props.zone === 'Bunati Port', 'renaming back to the original removes the rename');

// ── Locks ──
info = p.editInfo('JT-01')!;
ok(!info.properties.find((x) => x.id === 'name')!.locked, 'the name is editable while no ERP sends it');
const def = structuredClone(p.definition);
def.sources.push({ id: 'erp-eq', label: 'SAP equipment', connector: 'erp', system: 'erp', settings: {}, runsOn: 'platform', enabled: false } as never);
def.mappings.push({ id: 'erp-eq-jetty', source: 'erp-eq', stream: 'equipment', objectType: 'jetty', key: 'id', fields: [{ property: 'name', from: 'Description' }] } as never);
p.registry.publish(def, 'ERP feeds the name', 'test');
info = p.editInfo('JT-01')!;
const lockedName = info.properties.find((x) => x.id === 'name')!;
ok(lockedName.locked && /ERP owns/.test(lockedName.locked), 'the name is locked once the ERP sends it', lockedName);
r = p.editObject('JT-01', { name: 'Other' }, 'Ana');
ok(!r.ok && p.audit.some((a) => a.action === 'object.edit' && !a.ok), 'an edit to a locked property is refused and audited', r.message);
const haulInfo = (() => {
  p.objects.upsert('haul-truck', 'HT-02', { name: 'HT-02', position: [0, 0, 0] });
  p.objects.flush();
  return p.editInfo('HT-02')!;
})();
const derived = haulInfo.properties.find((x) => x.owner === 'derived');
ok(derived && /Calculated/.test(derived.locked ?? ''), 'calculated properties are locked', derived);

// ── Two tabs share edits ──
{
  const store = new MemoryEditsStorage();
  const a = new ObjectEdits(store);
  a.set('X', { name: 'A' }, 'x');
  const b = new ObjectEdits(store);
  ok(b.of('X').name?.value === 'A', 'edits are read back from storage');
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
