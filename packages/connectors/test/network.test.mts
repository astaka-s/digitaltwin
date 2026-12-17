/**
 * Site network: the demo network management system reports routers, switches,
 * radios and links; devices say which radio or switch they are on. Over one
 * 10-minute cycle: a rain fade on the port microwave (weak signal, then down,
 * cutting off the port), a fibre cut at the pit office (the pit goes dark),
 * and a hot plant switch with a congested link. Also: the data browser files
 * it all under Network, and a definition published before the network existed
 * gets it added.
 * Run: node --import tsx packages/connectors/test/network.test.mts
 */
import type { Connector } from '@platform/runtime';
import { MemoryRegistryStorage, Platform, withNewSections } from '@platform/runtime';
import { simulatorManifest } from '@platform/connectors';
import { coalMining, functions, NetworkSim, NET_CAMERAS } from '@platform/coal-mining';
import type { PackageDef } from '@platform/contracts';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 500)}` : ''}`);
  if (!cond) failed++;
};
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;

// A truck in the pit, one at the port, a crusher and the cameras, plus the network.
const net = new NetworkSim();
const fake: Connector = {
  manifest: simulatorManifest,
  start(ctx) {
    // One demo source per site system: each sends only its own streams, and the network source moves the network.
    const mine = new Set(ctx.source.streams.map((s) => s.id));
    const send = (type: string, subject: string, data: Record<string, unknown>) => mine.has(type) && ctx.emit({ source: ctx.source.id, type, subject, time: Date.now(), data });
    const tick = () => {
      send('haul-truck-state', 'HT-03', { model: '91 t', zone: 'Open Pit', position: [-500, 0, 0], ...net.attach('HT-03', [-500, 0, 0]) });
      send('tipper-state', 'DT-07', { model: '30 t', zone: 'Bunati Port', position: [2250, 0, 13300], ...net.attach('DT-07', [2250, 0, 13300]) });
      send('crusher', 'CR-01', { name: 'Crusher', zone: 'CPP', state: 'Running', health: 90, ...net.attach('CR-01') });
      for (const r of net.report()) send(`net-${r.type}`, r.id, r.data);
      for (const id of NET_CAMERAS) send('camera-net', id, net.attach(id));
    };
    tick();
    return {
      tick(dt) {
        if (mine.has('net-radio')) net.step(dt);
        tick();
      },
    };
  },
};
const def: PackageDef = { ...coalMining, sources: coalMining.sources.filter((s) => s.id !== 'edge-ai') };
const p = new Platform({ seed: def, storage: new MemoryRegistryStorage(), connectors: [fake], functions, actor: 'test' });

const at = (sec: number) => {
  while (net.t < sec) {
    skew += 1000;
    p.tick(1);
  }
};
const st = (id: string) => p.get(id)?.props.status;
const openAlerts = () => p.list('alert').filter((a) => a.props.status === 'open').map((a) => String(a.props.kind));
const everAlerts = () => new Set(p.list('alert').map((a) => String(a.props.kind)));

at(20);
ok(p.list('router').length === 1 && p.list('switch').length === 3 && p.list('radio').length === 4 && p.list('radio-link').length === 3 && p.list('fiber-link').length === 4, 'the network is in the twin: 1 router, 3 switches, 4 radios, 7 links', NetworkSim.nodes.length);
ok(['R-CORE-01', 'SW-PIT-01', 'RL-03', 'FO-02'].every((id) => st(id) === 'up'), 'all up at the start', ['R-CORE-01', 'SW-PIT-01', 'RL-03', 'FO-02'].map(st));
const ht = p.get('HT-03')!;
ok(ht.props.uplink === 'RD-PIT-01' && ht.props.netOnline === true && Number(ht.props.netRssi) < -40, 'a pit truck is on the pit LTE tower, online, with a signal', ht.props);
ok(p.get('DT-07')?.props.uplink === 'RD-PORT-01', 'a truck at the port is on the port access point', p.get('DT-07')?.props.uplink);
ok(p.get('CR-01')?.props.uplink === 'SW-PLANT-01', 'the crusher is wired to the plant switch');
ok(p.tree.hopsOf('HT-03').join(' → ') === 'HT-03 → RD-PIT-01 → RL-01 → SW-PIT-01 → FO-02 → R-CORE-01', 'path from the truck to the core', p.tree.hopsOf('HT-03'));
ok(p.tree.hopsOf('DT-07').join(' → ') === 'DT-07 → RD-PORT-01 → FO-04 → SW-PORT-01 → RL-03 → RD-CHR-01 → RL-02 → R-CORE-01', 'path from the port, over two microwave hops', p.tree.hopsOf('DT-07'));
ok(Number(p.get('FO-02')?.props.behind) >= 4, 'the pit fibre carries the pit (devices behind it)', p.get('FO-02')?.props.behind);

// Browser
const cats = p.tree.children('').map((n) => n.label);
ok(cats.includes('Network'), 'Network is a top folder', cats);
const types = p.tree.children('network').map((n) => n.label);
ok(['Routers', 'Network switches', 'Radios', 'Radio links', 'Fibre links'].every((x) => types.includes(x)), 'its types', types);
const rl = p.tree.children('network/radio-link/RL-03').map((n) => n.label);
ok(['Traffic', 'Radio', 'Topology'].every((x) => rl.includes(x)), 'a radio link has Traffic, Radio and Topology folders', rl);
const truckFolders = p.tree.children(p.tree.pathOf('HT-03')!).map((n) => n.label);
ok(truckFolders.includes('Network'), 'a truck has a Network folder', truckFolders);
const info = p.tree.info(p.tree.pathOf('HT-03')!)!;
ok(info.fields.some((f) => f.label === 'Path to core' && f.value.includes('FO-02')), 'Get Info shows the path to core', info.fields);

// Rain fade on RL-03 (60 s in): weak, then down, cutting off the port.
at(80);
ok(st('RL-03') === 'degraded' && Number(p.get('RL-03')?.props.rssiDbm) < -60, 'rain fade: the port microwave weakens', [st('RL-03'), p.get('RL-03')?.props.rssiDbm]);
at(115);
ok(st('RL-03') === 'down', 'then drops', st('RL-03'));
ok(st('SW-PORT-01') === 'unreachable' && st('RD-PORT-01') === 'unreachable', 'the port switch and access point are cut off', [st('SW-PORT-01'), st('RD-PORT-01')]);
ok(p.get('DT-07')?.props.netOnline === false, 'the truck at the port is offline', p.get('DT-07')?.props.netOnline);
ok(p.get('HT-03')?.props.netOnline === true, 'the pit is not affected');
ok(String(p.get('RL-03')?.props.impact).includes('SW-PORT-01'), 'impact names what is cut off', p.get('RL-03')?.props.impact);
ok(openAlerts().includes('rule:net-down'), 'a "down" alert is open', openAlerts());
ok(everAlerts().has('rule:net-rain-fade'), 'the weak signal raised an alert first', [...everAlerts()]);
at(200);
ok(st('RL-03') === 'up' && st('SW-PORT-01') === 'up' && p.get('DT-07')?.props.netOnline === true, 'after the rain the port is back', [st('RL-03'), st('SW-PORT-01')]);
ok(!openAlerts().includes('rule:net-down'), 'the down alert cleared itself', openAlerts());

// Fibre cut at the pit office (250 s): the pit goes dark.
at(262);
ok(st('FO-02') === 'down' && st('SW-PIT-01') === 'unreachable' && st('RD-PIT-01') === 'unreachable' && st('RL-01') === 'unreachable', 'fibre cut: the pit office, its microwave and the pit tower are cut off', ['FO-02', 'SW-PIT-01', 'RL-01', 'RD-PIT-01'].map(st));
ok(p.get('HT-03')?.props.netOnline === false && p.get('CAM-01')?.props.netOnline === false, 'pit trucks and pit cameras are offline', [p.get('HT-03')?.props.netOnline, p.get('CAM-01')?.props.netOnline]);
ok(p.get('CR-01')?.props.netOnline === true, 'the plant is not affected');
const roam = net.attach('HT-99', [900, 0, 300]);
ok(roam.uplink === 'RD-HAUL-01' && roam.netOnline, 'a truck near the pit exit roams to the haul road radio', roam);
const pinfo = p.tree.info(p.tree.pathOf('HT-03')!)!.fields.find((f) => f.label === 'Path to core');
ok(pinfo?.level === 'alarm' && pinfo.value.includes('FO-02 (down)'), 'Get Info marks the broken hop', pinfo);
ok(typeof p.get('SW-PIT-01')?.props.tempC === 'number', 'an unreachable switch keeps its last readings', p.get('SW-PIT-01')?.props.tempC);
at(330);
ok(st('FO-02') === 'up' && p.get('HT-03')?.props.netOnline === true, 'fibre repaired, the pit is back');

// Hot plant switch and a congested link (400 s).
at(440);
ok(st('SW-PLANT-01') === 'degraded' && Number(p.get('RL-02')?.props.utilPct) > 90, 'plant switch degraded, link to Simpang Telkom congested', [st('SW-PLANT-01'), p.get('RL-02')?.props.utilPct]);
at(470);
ok(everAlerts().has('rule:net-hot') && everAlerts().has('rule:net-congested'), 'alerts: switch hot, link congested', [...everAlerts()]);
const hot = p.list('alert').find((a) => a.props.kind === 'rule:net-hot');
ok(String(hot?.props.title ?? '') + String(hot?.props.detail ?? '') !== '', 'the alert has a message', hot?.props);
ok(!everAlerts().has('rule:net-low-light'), 'no false fibre alert');

// A definition published before the network existed gets it added.
const old: PackageDef = JSON.parse(JSON.stringify(coalMining));
old.objectTypes = old.objectTypes.filter((t) => t.category !== 'Network').map((t) => ({ ...t, properties: t.properties.filter((x) => !['uplink', 'netOnline', 'netRssi'].includes(x.id)) }));
old.sources = old.sources.map((s) => ({ ...s, streams: s.streams.filter((x) => !x.id.startsWith('net-') && x.id !== 'camera-net').map((x) => ({ ...x, fields: x.fields.filter((f) => !['uplink', 'netOnline', 'netRssi'].includes(f.path)) })) }));
old.mappings = old.mappings.filter((m) => !m.stream.startsWith('net-') && m.stream !== 'camera-net').map((m) => ({ ...m, fields: m.fields.filter((f) => !['uplink', 'netOnline', 'netRssi'].includes(f.property)) }));
old.rules = [];
old.dataPackages = old.dataPackages!.filter((d) => d.id === 'gps' || d.id === 'engine' || d.id === 'payload' || d.id === 'fatigue');
old.linkTypes = old.linkTypes.slice(0, 4);
old.interfaces = old.interfaces!.slice(0, 2);
const up = withNewSections(old, coalMining);
ok(up.objectTypes.filter((t) => t.category === 'Network').length === 5, 'migration adds the network types', up.objectTypes.length);
ok(up.objectTypes.find((t) => t.id === 'haul-truck')!.properties.some((x) => x.id === 'netRssi'), 'and the network values on trucks');
ok(up.mappings.some((m) => m.stream === 'net-radio-link') && up.mappings.find((m) => m.id === 'crusher-to-crusher')!.fields.some((f) => f.property === 'uplink'), 'and the mappings', up.mappings.length);
ok(up.sources.find((s) => s.id === 'demo-network')!.streams.some((s) => s.id === 'camera-net') && up.mappings.some((m) => m.stream === 'camera-net'), 'and the camera stream');
ok(up.rules.length === 5 && up.dataPackages!.some((d) => d.id === 'network'), 'and the rules and folders', [up.rules.length, up.dataPackages!.map((d) => d.id)]);
ok(withNewSections(up, coalMining) === up, 'migrating again changes nothing');

// A definition saved when the demo was one "Site simulator" source: it is split into one source per site system.
{
  const sims = coalMining.sources.filter((s) => s.connector === 'simulator');
  const one: PackageDef = JSON.parse(JSON.stringify(coalMining));
  one.sources = [{ ...sims[0], id: 'demo-simulator', label: 'Site simulator (demo)', streams: sims.flatMap((s) => s.streams) }, ...one.sources.filter((s) => s.connector !== 'simulator')];
  one.mappings = one.mappings.map((m) => (sims.some((s) => s.id === m.source) ? { ...m, source: 'demo-simulator' } : m));
  // A client edit on the old source: a renamed stream and a paused simulator.
  one.sources[0].streams.find((s) => s.id === 'crusher')!.label = 'Crusher PLC (renamed)';
  one.sources[0].enabled = false;
  const split = withNewSections(one, coalMining);
  const ids = split.sources.filter((s) => s.connector === 'simulator').map((s) => s.id);
  ok(JSON.stringify(ids) === JSON.stringify(sims.map((s) => s.id)), 'one demo simulator becomes one source per site system, in the package order', ids);
  ok(split.sources.find((s) => s.id === 'demo-cpp')!.streams.find((s) => s.id === 'crusher')!.label === 'Crusher PLC (renamed)', 'the client edits travel with their stream');
  ok(split.sources.filter((s) => s.connector === 'simulator').every((s) => !s.enabled), 'and so does paused');
  const cpp = split.mappings.find((m) => m.id === 'crusher-to-crusher')!;
  ok(cpp.source === 'demo-cpp' && split.mappings.length === one.mappings.length, 'pipelines move with their streams, none lost or added', [cpp.source, split.mappings.length, one.mappings.length]);
  ok(split.sources.find((s) => s.id === 'demo-simulator')!.label === 'Site KPIs and alerts (demo)' && split.sources.find((s) => s.id === 'demo-simulator')!.streams.every((s) => ['site-kpi', 'alert', 'alert-cleared'].includes(s.id)), 'the old source keeps only its own streams, under its new name');
  ok(split.mappings.every((m) => split.sources.find((s) => s.id === m.source)?.streams.some((x) => x.id === m.stream)), 'every pipeline reads a stream of its source');
  ok(withNewSections(split, coalMining) === split, 'splitting again changes nothing');
  const ex = split.objectTypes.find((t) => t.id === 'excavator')!;
  ok(['heading', 'speedKmh', 'lat', 'lon'].every((p) => ex.properties.some((x) => x.id === p)) && split.mappings.some((m) => m.stream === 'excavator-gnss' && m.source === 'demo-loading'), 'and gets the GNSS readings the package added since, with their pipelines');
}

// A definition saved before the excavators, wheel loader, tug and barges reported GNSS (only the trucks were vehicles).
{
  const GNSS = ['excavator-gnss', 'wheel-loader-gnss', 'tug-gnss', 'barge-gnss'];
  const MOVERS = ['excavator', 'wheel-loader', 'tug', 'barge'];
  const old: PackageDef = JSON.parse(JSON.stringify(coalMining));
  old.sources = old.sources.map((s) => ({ ...s, streams: s.streams.filter((x) => !GNSS.includes(x.id)) }));
  old.mappings = old.mappings.filter((m) => !GNSS.includes(m.stream));
  old.objectTypes = old.objectTypes.map((t) =>
    t.id === 'excavator'
      ? { ...t, interfaces: ['equipment'], properties: t.properties.filter((p) => !['heading', 'speedKmh', 'lat', 'lon'].includes(p.id)) }
      : MOVERS.includes(t.id)
        ? { ...t, interfaces: ['equipment'], properties: t.properties.filter((p) => !['position', 'heading', 'speedKmh', 'lat', 'lon'].includes(p.id)) }
        : t,
  );
  const vehicle = old.interfaces.find((i) => i.id === 'vehicle')!;
  vehicle.properties = ['position', 'direction', 'speedKmh', 'lat', 'lon', 'heading'];
  delete vehicle.formerly;
  old.sources.find((s) => s.id === 'demo-loading')!.label = 'Loading fleet (renamed)';
  const up = withNewSections(old, coalMining);
  const types = MOVERS.map((id) => up.objectTypes.find((t) => t.id === id)!);
  ok(types.every((t) => ['position', 'heading', 'speedKmh', 'lat', 'lon'].every((p) => t.properties.some((x) => x.id === p))), 'new package streams bring the properties they fill', types.map((t) => t.properties.map((p) => p.id).filter((p) => ['position', 'heading', 'speedKmh', 'lat', 'lon'].includes(p))));
  const src = up.sources.find((s) => s.id === 'demo-loading')!;
  ok(GNSS.every((g) => up.sources.some((s) => s.streams.some((x) => x.id === g)) && up.mappings.some((m) => m.stream === g)) && src.label === 'Loading fleet (renamed)', 'with their streams and pipelines, the client edits kept');
  ok(up.interfaces.find((i) => i.id === 'vehicle')!.properties.join() === 'position,speedKmh,heading,lat,lon', 'the Vehicle interface becomes the GNSS set', up.interfaces.find((i) => i.id === 'vehicle')!.properties);
  ok(types.every((t) => t.interfaces?.includes('vehicle')) && up.objectTypes.filter((t) => t.interfaces?.includes('vehicle')).length === 6, 'and the machines and vessels become vehicles', types.map((t) => t.interfaces));
  ok(withNewSections(up, coalMining) === up, 'adding again changes nothing');
  // A pipeline the client removed stays removed (its stream is still there).
  const gone: PackageDef = { ...up, mappings: up.mappings.filter((m) => m.stream !== 'excavator-gnss') };
  ok(!withNewSections(gone, coalMining).mappings.some((m) => m.stream === 'excavator-gnss'), 'a pipeline the client removed is not brought back');
  // A Vehicle interface the client edited is left alone, and no type is made a vehicle.
  const edited: PackageDef = JSON.parse(JSON.stringify(old));
  edited.interfaces.find((i) => i.id === 'vehicle')!.properties = ['position', 'speedKmh'];
  const e2 = withNewSections(edited, coalMining);
  ok(e2.interfaces.find((i) => i.id === 'vehicle')!.properties.join() === 'position,speedKmh' && !e2.objectTypes.find((t) => t.id === 'tug')!.interfaces?.includes('vehicle'), 'an interface the client edited is left alone');
}

console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
