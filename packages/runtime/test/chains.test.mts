/**
 * What follows an alert, and the historian: a rule's next steps run on each
 * alert it opens (audited as automation), webhooks tied to rules send only
 * their alerts, and the historian keeps twins' numbers, trims them and
 * survives a restart.
 * Run: node --import tsx packages/runtime/test/chains.test.mts
 */
import type { PackageDef, PlatformEvent, WebhookDef } from '@platform/contracts';
import { eventMatches, MemoryRegistryStorage, Platform, type HistorianSnapshot, type HistorianStorage } from '@platform/runtime';
import { coalMining, functions } from '@platform/coal-mining';

let failed = 0;
const ok = (cond: unknown, what: string, extra?: unknown) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${!cond && extra !== undefined ? ` :: ${JSON.stringify(extra).slice(0, 400)}` : ''}`);
  if (!cond) failed++;
};
const later = () => new Promise((r) => setTimeout(r, 0));

const def: PackageDef = structuredClone(coalMining);
def.actionTypes.push({
  id: 'note-alert',
  label: 'Note on alert',
  objectType: 'alert',
  params: [
    { id: 'target', label: 'Alert', type: 'object', objectType: 'alert', required: true },
    { id: 'text', label: 'Text', type: 'string', required: true },
    { id: 'priority', label: 'Priority', type: 'string', required: true },
  ],
  effects: [{ set: { note: { param: 'text' }, priority: { param: 'priority' } } }],
});
def.rules.push(
  { id: 'low-fuel-test', label: 'Low fuel', objectType: 'haul-truck', when: 'fuel < 10', forSeconds: 0, severity: 'warning', autoClear: true, enabled: true, message: '{id}: fuel {fuel} %', then: [{ action: 'note-alert', params: { text: '{title}: {detail}', priority: '3' } }] },
  { id: 'hot-test', label: 'Hot engine', objectType: 'haul-truck', when: 'engineTemp > 110', forSeconds: 0, severity: 'critical', autoClear: true, enabled: true, message: '{id} hot', then: [{ action: 'no-such-action' }] },
);
def.historian = { enabled: true, objectTypes: ['haul-truck'], everySeconds: 1, keepHours: 1 };

class MemHistory implements HistorianStorage {
  snap: HistorianSnapshot | null = null;
  async load() {
    return this.snap && structuredClone(this.snap);
  }
  async save(s: HistorianSnapshot) {
    this.snap = structuredClone(s);
  }
}
const history = new MemHistory();
const p = new Platform({ seed: def, storage: new MemoryRegistryStorage(), connectors: [], functions, actor: 'test', history });

// ── A rule's next step runs on the alert it opens ──
p.objects.upsert('haul-truck', 'HT-01', { name: 'HT-01', fuel: 40, engineTemp: 90, zone: 'Pit' });
p.objects.flush();
p.objects.patch('HT-01', { fuel: 6 });
p.objects.flush();
await later();
const alert = p.objects.list('alert').find((a) => a.props.kind === 'rule:low-fuel-test');
ok(alert, 'the rule opens an alert');
ok(alert?.props.note === 'Low fuel · HT-01: HT-01: fuel 6 %' && alert?.props.priority === '3', 'its next step ran with values from the alert', alert?.props);
const audit = p.audit.find((a) => a.action === 'note-alert');
ok(audit?.ok && audit.actor === 'automation · Low fuel', 'the step is audited as automation', audit);
ok(p.rules.stats.get('low-fuel-test')?.steps?.ran === 1, 'the rule counts the step', p.rules.stats.get('low-fuel-test'));

// ── A failing step is counted, not thrown ──
p.objects.patch('HT-01', { engineTemp: 120 });
p.objects.flush();
await later();
const st = p.rules.stats.get('hot-test')?.steps;
ok(st?.failed === 1 && /Unknown action/.test(st.lastError ?? ''), 'an unknown action is counted as failed with the reason', st);

// ── Webhooks tied to rules ──
const hook: WebhookDef = { id: 'h', label: 'h', url: 'https://x', events: ['alert.opened', 'level.changed'], objectTypes: ['haul-truck'], rules: ['low-fuel-test'], enabled: true };
const ev = (type: PlatformEvent['type'], data: Record<string, unknown>, objectType: string): PlatformEvent => ({ specversion: '1.0', id: '1', type, source: 's', time: '', objectType, data });
ok(eventMatches(hook, ev('alert.opened', { kind: 'rule:low-fuel-test' }, 'alert')), 'a webhook tied to a rule sends its alerts');
ok(!eventMatches(hook, ev('alert.opened', { kind: 'rule:hot-test' }, 'alert')), '… and not other rules’ alerts');
ok(eventMatches(hook, ev('level.changed', {}, 'haul-truck')), '… and still its twin types’ changes');
ok(eventMatches({ ...hook, rules: undefined, objectTypes: undefined }, ev('alert.opened', { kind: 'rule:hot-test' }, 'alert')), 'a webhook without rules sends every alert');

// ── Historian ──
const s0 = p.historian.series('HT-01', 'fuel');
ok(s0.v.length >= 1 && s0.v[0] === 40, 'the historian keeps a kept type’s numbers', s0);
ok(p.historian.keeps('haul-truck', 'fuel') && !p.historian.keeps('haul-truck', 'name') && !p.historian.keeps('excavator', 'fuel'), 'only numbers of kept types');
p.objects.patch('HT-01', { fuel: 5 });
p.objects.flush();
ok(p.historian.series('HT-01', 'fuel').v.length === s0.v.length, 'at most one value per second per property');
await new Promise((r) => setTimeout(r, 1100));
p.objects.patch('HT-01', { fuel: 4 });
p.objects.flush();
const s1 = p.historian.series('HT-01', 'fuel');
ok(s1.v[s1.v.length - 1] === 4 && s1.v.length === s0.v.length + 1, 'a second later the next value is kept', s1);
ok(p.historian.series('HT-01', 'fuel', Date.now() + 1000).v.length === 0, 'since filters by time');
const stats = p.historian.stats();
ok(stats.enabled && stats.objects === 1 && stats.points > 2, 'stats count what is kept', stats);

// API
const api = await import('@platform/runtime');
ok(typeof api.openApi === 'function' && JSON.stringify(api.openApi(def)).includes('/v1/objects/haul-truck/{id}/history/{property}'), 'the API describes the history route');

// Survives a restart
await p.historian.save();
ok(history.snap && Object.keys(history.snap.series).includes('HT-01|fuel'), 'history is saved');
const p2 = new Platform({ seed: def, storage: new MemoryRegistryStorage(), connectors: [], functions, actor: 'test', history });
await later();
await later();
ok(p2.historian.series('HT-01', 'fuel').v.join() === s1.v.join(), 'a new runtime starts with the saved history', p2.historian.series('HT-01', 'fuel'));

// Taking a type out of the historian drops its history
const d2 = structuredClone(def);
d2.historian = { ...d2.historian!, objectTypes: ['excavator'] };
p2.objects.upsert('haul-truck', 'HT-01', { name: 'HT-01', fuel: 3 });
p2.objects.flush();
p2.historian.load(d2);
ok(p2.historian.series('HT-01', 'fuel').v.length === 0, 'a type taken out loses its history');

p.historian.stop();
p2.historian.stop();
console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
