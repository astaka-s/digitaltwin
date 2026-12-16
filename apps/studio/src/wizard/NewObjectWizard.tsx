import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ConnectionTest, Discovery, Envelope, MappingDef, StreamDef } from '@platform/contracts';
import { getPath, norm, toLabel } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Chip, sampleText } from '../components/common';
import { SchemaForm } from '../components/SchemaForm';
import { consoleUrl } from '../components/Journey';
import { check } from '../lib/check';
import { diff } from '../lib/model';
import { canTest, defaults, discoverSource, manifestOf, missingSettings, testSource } from '../lib/sources';
import { applyMapping, keyDef, NEW_TYPE, suggestTargets, type KeyChoice, type Targets } from '../lib/mapping';
import { applyHints, bulkProblems, expectedStreams, HEALTH_STREAM, offlineRule, FAMILIES, familyOf, fillId, ONE_OBJECT_PER_SOURCE, OPTIONS, parseBulk, sourcesFor, suggest, uniqueId, WAITS_LABEL, type BulkRow, type FamilyId, type Option } from '../lib/families';
import { DiscoveryView } from '../tabs/sources/DiscoveryView';
import { DisplayEditor } from './DisplayEditor';
import { applyDisplay, displayNote, displayProblem, draftFrom, type DisplayDraft } from '../lib/display';
import { RunsOnPicker, defaultPlace, type Place } from '../tabs/sources/RunsOnPicker';
import { isLive, useStudio, useWorking } from '../state/studio';
import { kitsFor, putObject, registerWithKit } from '../lib/register';
import { emptyKit, kitParts, LiveTables, ObjectSheet, sheetProblems, type KitChoice } from './ObjectSheet';

/**
 * Add a new object, the way people think about it: say what it is, pick its
 * kind, say how to reach it, check that data comes, and decide what it becomes
 * in the Atlas. Everything goes into the draft at the end (or is published
 * right away); nothing changes before that.
 */

const STEPS = [
  { id: 'object', label: 'What it is' },
  { id: 'kind', label: 'Kind' },
  { id: 'access', label: 'How to reach it' },
  { id: 'check', label: 'Connection and data' },
  { id: 'atlas', label: 'Into the Atlas' },
  { id: 'show', label: 'How it shows in Vision' },
] as const;
type StepId = (typeof STEPS)[number]['id'] | 'done';

const LATER = [
  { label: 'Intelligence', sub: 'alerts now; analytics later' },
];

interface Saved {
  sources: string[];
  typeId: string;
  typeLabel: string;
  mappings: number;
  objects: string[];
  mappingIds: string[];
  /** The object put in the register, when one. */
  registered?: string;
  /** The device picked out of a shared feed, when there was a choice. */
  device?: string;
  version?: number;
  at: number;
}

/** Names a record can carry for the device it comes from. */
const ID_FIELD = /^(id|sensor_?id|device_?id|device|serial|serial_?no|unit|unit_?id|asset|asset_?id|imei|dev_?eui|tag|name)$/i;

/**
 * Which devices the sample records come from: the record's own id (topic
 * level, id field of the source), else a field that looks like an id.
 */
export function devicesIn(samples: Envelope[]): { by: string; ids: string[] } | null {
  const subj = [...new Set(samples.map((e) => e.subject).filter((x): x is string => !!x))];
  if (subj.length) return { by: 'subject', ids: subj.sort() };
  const keys = new Set<string>();
  for (const e of samples) if (e.data && typeof e.data === 'object') for (const k of Object.keys(e.data)) keys.add(k);
  for (const k of keys) {
    if (!ID_FIELD.test(k)) continue;
    const ids = [...new Set(samples.map((e) => getPath(e.data, k)).filter((v) => typeof v === 'string' || typeof v === 'number').map(String))];
    if (ids.length) return { by: k, ids: ids.sort() };
  }
  return null;
}

const onlyDevice = (by: string, id: string) => `${by} == '${id.replace(/['\\]/g, '')}'`;

export function NewObjectWizard({ onClose }: { onClose: () => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const publish = useStudio((s) => s.publish);
  const notify = useStudio((s) => s.notify);
  const openDialog = useStudio((s) => s.openDialog);
  const setTab = useStudio((s) => s.setTab);
  const setDiscovery = useStudio((s) => s.setDiscovery);

  const [step, setStep] = useState<StepId>('object');
  // Opened from search ("integrate a pump"): start with its name and, when known, its kind.
  const seed = useRef(useStudio.getState().seed);
  // 1 · what it is
  const [name, setName] = useState(seed.current?.name ?? '');
  const [many, setMany] = useState(false);
  const [objectId, setObjectId] = useState('');
  // 2 · kind
  const [option, setOption] = useState<Option | null>(null);
  const [planned, setPlanned] = useState<Option | null>(null);
  // 3 · access
  const [label, setLabel] = useState('');
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [place, setPlace] = useState<Place>({ runsOn: 'browser' });
  const [rowsText, setRowsText] = useState('');
  // 4 · check
  const [test, setTest] = useState<ConnectionTest | null>(null);
  const [found, setFound] = useState<Discovery | null>(null);
  const [busy, setBusy] = useState<'test' | 'discover' | 'all' | null>(null);
  const [err, setErr] = useState('');
  const [rowTests, setRowTests] = useState<Record<string, ConnectionTest>>({});
  // One object out of a feed that carries several devices: which one it is.
  const [device, setDevice] = useState('');
  // 5 · atlas
  const [streamId, setStreamId] = useState('');
  const [typeId, setTypeId] = useState(NEW_TYPE);
  const [newType, setNewType] = useState('');
  const [key, setKey] = useState<KeyChoice>('__subject');
  const [fixedId, setFixedId] = useState('');
  const [mode, setMode] = useState<MappingDef['mode']>('upsert');
  const [targets, setTargets] = useState<Targets>({});
  // The object in the register: its attributes, and a kit of parts.
  const [attrs, setAttrs] = useState<Record<string, string>>({});
  const [kitChoice, setKitChoice] = useState<KitChoice>(emptyKit);
  const [saved, setSaved] = useState<Saved | null>(null);
  // 6 · how it shows in Vision
  const [display, setDisplay] = useState<DisplayDraft | null>(null);
  const displayFor = useRef('');
  // PLC health: keep it on the same twin as the values, and alert when the device stops answering.
  const [alsoHealth, setAlsoHealth] = useState(true);
  const [offlineAlert, setOfflineAlert] = useState(true);

  const m = option?.route.kind === 'connect' ? manifestOf(option.route.connector) : undefined;
  const connector = m?.id ?? '';
  const perObject = option?.route.kind === 'connect' ? (option.route.perObject ?? []) : [];
  const oneEach = ONE_OBJECT_PER_SOURCE.has(connector);
  const agentId = place.runsOn === 'agent' ? place.agentId : undefined;
  const testable = m ? canTest(m.id, place.runsOn, agentId) : false;
  const base = useMemo(() => uniqueId(label || name || m?.label || 'source', def.sources), [label, name, m, def.sources]);
  const rows: BulkRow[] = useMemo(() => (many ? parseBulk(rowsText, perObject) : objectId.trim() ? [{ id: objectId.trim(), name: name.trim() || undefined, values: {} }] : []), [many, rowsText, perObject, objectId, name]);
  // Settings as the first object will use them (its own values and {id} filled in).
  const firstSettings = useMemo(() => (oneEach && rows[0] ? fillId({ ...settings, ...rows[0].values, subject: rows[0].id }, rows[0].id) : settings), [settings, rows, oneEach]);
  // Settings each object has its own (and the object id itself) are not asked in the shared form.
  const hidden = oneEach ? ['subject', ...(many ? perObject : [])] : [];
  const formManifest = m && hidden.length ? { ...m, settingsSchema: { ...m.settingsSchema, required: ((m.settingsSchema.required as string[]) ?? []).filter((k) => !hidden.includes(k)), properties: Object.fromEntries(Object.entries(m.settingsSchema.properties as object).filter(([k]) => !hidden.includes(k))) } } : m;
  const missing = m ? missingSettings(m, firstSettings).filter((f) => !(many && oneEach && perObject.some((p) => (m.settingsSchema.properties as Record<string, { title?: string }>)[p]?.title === f))) : [];
  const problems = many && oneEach ? [...(rows.length ? [] : ['Add at least one object']), ...bulkProblems(rows, perObject, (m?.settingsSchema.required as string[]) ?? [])] : [];

  const streams: StreamDef[] = found?.streams.length ? found.streams : expectedStreams(connector, firstSettings);
  const expected = !found?.streams.length && streams.length > 0;
  const stream = streams.find((s) => s.id === streamId) ?? streams[0];
  const samples: Envelope[] = useMemo(() => (found?.samples ?? []).filter((e) => e.type === stream?.id).slice(0, 3), [found, stream]);
  const type = def.objectTypes.find((t) => t.id === typeId);
  const idField = typeof settings.subjectField === 'string' ? settings.subjectField : '';
  // Devices the data names (not for connections made one per object).
  const devices = useMemo(() => (oneEach ? null : devicesIn(found?.samples ?? [])), [found, oneEach]);
  const choose = !many && !!devices && devices.ids.length > 1;
  useEffect(() => setDevice(devices?.ids.length === 1 ? devices.ids[0] : ''), [devices]);

  // ── step changes
  const pick = (o: Option) => {
    if (o.route.kind === 'guide') {
      onClose();
      openDialog(o.route.dialog);
      return;
    }
    if (o.route.kind === 'page') {
      onClose();
      setTab(o.route.tab);
      notify('Cameras are added on this page: place the camera on the site and set its stream.');
      return;
    }
    if (o.route.kind === 'planned') return setPlanned(o);
    const mf = manifestOf(o.route.connector);
    if (!mf) return;
    setOption(o);
    setPlanned(null);
    setSettings({ ...defaults(mf), ...(o.route.preset ?? {}) });
    setPlace(defaultPlace(mf, def.agents ?? []));
    setLabel('');
    setTest(null);
    setFound(null);
    setRowTests({});
    setStep('access');
  };

  useEffect(() => {
    const s = seed.current;
    useStudio.setState({ seed: null });
    const o = s?.option ? OPTIONS.find((x) => x.id === s.option) : undefined;
    if (o) pick(o);
  }, []);

  // Entering the check: test and look for data right away when it can be done here.
  const ran = useRef('');
  useEffect(() => {
    if (step !== 'check' || !m || !testable || missing.length) return;
    const sig = JSON.stringify([connector, firstSettings, agentId]);
    if (ran.current === sig) return;
    ran.current = sig;
    void runCheck();
  }, [step]);

  const runCheck = async () => {
    setBusy('test');
    setErr('');
    setFound(null);
    const t = await testSource(connector, firstSettings, agentId);
    setTest(t);
    if (t.ok && m?.capabilities.includes('discover')) {
      setBusy('discover');
      try {
        setFound(await discoverSource(connector, firstSettings, agentId));
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e));
      }
    }
    setBusy(null);
  };

  const testAll = async () => {
    setBusy('all');
    const out: Record<string, ConnectionTest> = {};
    for (const r of rows) {
      out[r.id] = await testSource(connector, fillId({ ...settings, ...r.values, subject: r.id }, r.id), agentId);
      setRowTests({ ...out });
    }
    setBusy(null);
  };

  // Entering the Atlas: best guesses for the twin type, the object id and the fields.
  const prepareAtlas = () => {
    const st = (option?.id.startsWith('plc-') ? streams.find((x) => x.id === HEALTH_STREAM) : streams.find((x) => x.id !== HEALTH_STREAM)) ?? streams[0];
    setStreamId(st?.id ?? '');
    const match = def.objectTypes.find((t) => norm(t.label) === norm(name) || norm(t.plural) === norm(name));
    setTypeId(match?.id ?? NEW_TYPE);
    setNewType(name.trim() || m?.label || 'New object');
    setMode(match ? 'patch' : 'upsert');
    const sample = (found?.samples ?? []).find((e) => e.type === st?.id);
    // One object: its readings are always kept under the id given, whatever the data calls it.
    const k: KeyChoice = oneEach ? '__subject' : !many ? '__fixed' : devices ? (devices.by === 'subject' ? '__subject' : devices.by) : sample?.subject ? '__subject' : (st?.fields.find((f) => /(^|\.)(id|device|deviceid|unit|unitid|name|asset)$/i.test(f.path))?.path ?? '__subject');
    setKey(k);
    setFixedId(objectId.trim());
    setAttrs((a) => ({ ...a, name: a.name ?? name.trim() }));
    setTargets(st ? suggestTargets(st.fields, match, undefined, k, idField, true) : {});
    setStep('atlas');
  };

  const changeStream = (id: string) => {
    setStreamId(id);
    const st = streams.find((s) => s.id === id);
    setTargets(st ? suggestTargets(st.fields, type, undefined, key, idField, true) : {});
  };
  const changeType = (id: string) => {
    setTypeId(id);
    const t = def.objectTypes.find((x) => x.id === id);
    setMode(t ? 'patch' : 'upsert');
    setTargets(stream ? suggestTargets(stream.fields, t, undefined, key, idField, true) : {});
  };

  const mapped = Object.values(targets).filter((t) => t && t !== '__skip').length;
  // One object: it goes into the register under this id.
  const regId = !many ? (key === '__fixed' ? fixedId.trim() : objectId.trim()) : '';
  const healthStream = streams.find((x) => x.id === HEALTH_STREAM);
  const withHealth = !!healthStream && stream?.id !== HEALTH_STREAM && alsoHealth;
  const monitors = !!healthStream && (stream?.id === HEALTH_STREAM || withHealth);
  const family = option ? familyOf(option.family) : undefined;

  // ── save
  const plan = (d: typeof def) => {
    const srcs = sourcesFor({ base, label: label.trim() || name.trim() || m!.label, connector, settings, streams, runsOn: place.runsOn, agentId, rows: oneEach ? rows : [], taken: d.sources });
    d.sources.push(...srcs);
    let tid = typeId;
    let typeLabel = type?.label ?? newType;
    let mappings = 0;
    const mappingIds: string[] = [];
    if (stream && mapped) {
      const k = keyDef(key, fixedId);
      const first = applyMapping(d, { source: srcs[0].id, stream: stream.id, fields: stream.fields, typeId, newType, icon: option?.icon, category: family?.category, key: k, mode, targets });
      tid = first.typeId;
      const fm = d.mappings.find((x) => x.id === first.mappingId)!;
      const only = choose && device && key === '__fixed' ? onlyDevice(devices!.by, device) : undefined;
      if (only) fm.filter = only;
      mappingIds.push(fm.id);
      for (const s of srcs.slice(1)) d.mappings.push({ ...structuredClone(fm), id: `${s.id}.${stream.id}.${tid}`, source: s.id });
      mappings = srcs.length;
      // The PLC's health, on the same twin: every health value kept, under its own name.
      if (withHealth && healthStream) {
        const t = d.objectTypes.find((x) => x.id === tid);
        const ht = suggestTargets(healthStream.fields, t, undefined, key, idField, true);
        for (const f of healthStream.fields) if (t?.properties.some((p) => p.id === f.path)) ht[f.path] = f.path;
        const h = applyMapping(d, { source: srcs[0].id, stream: HEALTH_STREAM, fields: healthStream.fields, typeId: tid, key: k, mode, targets: ht });
        const hm = d.mappings.find((x) => x.id === h.mappingId)!;
        if (only) hm.filter = only;
        mappingIds.push(hm.id);
        for (const s of srcs.slice(1)) d.mappings.push({ ...structuredClone(hm), id: `${s.id}.${HEALTH_STREAM}.${tid}`, source: s.id });
        mappings += srcs.length;
      }
      // A ready-made twin (e.g. Linux server): units, card values, colour limits and its alerts.
      if (option?.props || option?.alerts) applyHints(d, tid, option, (f) => fm.fields.find((x) => x.path === f)?.property, typeId === NEW_TYPE);
      if (monitors && offlineAlert) {
        const hm = d.mappings.find((x) => x.source === srcs[0].id && x.stream === HEALTH_STREAM && x.objectType === tid);
        const online = hm?.fields.find((f) => f.path === 'online')?.property;
        const err = hm?.fields.find((f) => f.path === 'lastError')?.property;
        const label = d.objectTypes.find((x) => x.id === tid)?.label ?? newType;
        if (online && !d.rules.some((r) => r.id === `${tid}-offline`)) d.rules.push(offlineRule(tid, label, online, err));
      }
    } else if (typeId === NEW_TYPE) {
      // No fields known yet: the twin type is made now; its mapping once data is seen.
      const r = applyMapping(d, { source: srcs[0].id, stream: 'none', fields: [], typeId, newType, icon: option?.icon, category: family?.category, key: { from: 'subject' }, mode, targets: {} });
      tid = r.typeId;
      d.mappings = d.mappings.filter((x) => x.id !== r.mappingId);
    }
    typeLabel = d.objectTypes.find((t) => t.id === tid)?.label ?? typeLabel;
    const tt = d.objectTypes.find((t) => t.id === tid);
    if (regId && tt) {
      // A twin type made here gets a name, so its objects can be told apart.
      if (typeId === NEW_TYPE && !tt.properties.some((p) => p.id === 'name')) tt.properties.unshift({ id: 'name', label: 'Name', type: 'string', kind: 'attribute', systemOfRecord: 'static' });
      const attributes: Record<string, unknown> = {};
      for (const p of tt.properties) {
        const v = attrs[p.id]?.trim();
        if (!v || p.id === 'name') continue;
        attributes[p.id] = (p.type === 'number' || p.type === 'integer') && Number.isFinite(Number(v)) ? Number(v) : p.type === 'boolean' ? v === 'true' : v;
      }
      const host = { id: regId, type: tid, name: attrs.name?.trim() || name.trim() || undefined, ...(Object.keys(attributes).length ? { attributes } : {}) };
      const kit = kitChoice.on ? kitsFor(d, tid)[0] : undefined;
      if (kit) registerWithKit(d, kit, host, Object.fromEntries(kitParts(d, kit, regId, kitChoice).map((x) => [x.part.slot, { id: x.id, ...(x.ident && x.value ? { attributes: { [x.ident.id]: x.value } } : {}) }])));
      else putObject(d, host);
    }
    const objects = key === '__fixed' ? [fixedId.trim()] : rows.length ? rows.map((r) => r.id) : (devices?.ids ?? []);
    return { sources: srcs.map((s) => s.id), typeId: tid, typeLabel, mappings, objects, mappingIds, device: choose ? device : undefined, registered: regId && tt ? regId : undefined };
  };

  const preview = useMemo(() => {
    if ((step !== 'atlas' && step !== 'show') || !m) return null;
    const d = structuredClone(def);
    try {
      const r = plan(d);
      const base = structuredClone(d);
      if (step === 'show' && display) applyDisplay(d, r.typeId, display);
      return { r, d: base, errors: check(d).filter((x) => x.level === 'error') };
    } catch {
      return null;
    }
  }, [step, def, m, base, label, settings, streams, place, rows, typeId, newType, key, fixedId, mode, targets, stream, alsoHealth, offlineAlert, display, devices, device, choose, attrs, kitChoice, regId]);

  const shownType = preview?.d.objectTypes.find((t) => t.id === preview.r.typeId);
  // Sample values per property, for the card preview: each sample record through the mappings into the type.
  const cardValues = useMemo(() => {
    const out: Record<string, unknown> = {};
    if (!preview || !found) return out;
    for (const mp of preview.d.mappings) {
      if (mp.source !== preview.r.sources[0] || mp.objectType !== preview.r.typeId) continue;
      // The chosen device's record, when the feed carries several.
      const e = (choose && device ? found.samples.find((x) => x.type === mp.stream && (x.subject === device || (devices && devices.by !== 'subject' && String(getPath(x.data, devices.by)) === device))) : undefined) ?? found.samples.find((x) => x.type === mp.stream);
      if (e) for (const f of mp.fields) if (f.path) out[f.property] = getPath(e.data, f.path);
    }
    return out;
  }, [preview, found, choose, device, devices]);

  const prepareShow = () => {
    if (!preview || !shownType) return;
    // Kept when coming back to this step for the same twin type; fresh for another.
    if (!display || displayFor.current !== shownType.id) {
      const draft = draftFrom(preview.d, shownType, option?.family);
      // A ready-made twin says which value goes on its tag and where its pin starts.
      const fm = preview.d.mappings.find((x) => x.source === preview.r.sources[0] && x.objectType === shownType.id && x.stream !== HEALTH_STREAM);
      const tag = option?.show?.tag && fm?.fields.find((f) => f.path === option.show!.tag)?.property;
      if (tag) draft.tagProperty = tag;
      const near = option?.show?.pinNear;
      if (near && draft.position === 'fixed')
        preview.r.objects.forEach((o, i) => {
          if (o && !draft.pins[o]) draft.pins[o] = { x: near.x + (i % 4) * 25, z: near.z + Math.floor(i / 4) * 25 };
        });
      setDisplay(draft);
    }
    displayFor.current = shownType.id;
    setStep('show');
  };

  const save = (andPublish: boolean) => {
    let r: Saved | null = null;
    edit((d) => {
      r = { ...plan(d), at: 0 };
      if (display) applyDisplay(d, (r as unknown as Saved).typeId, display);
    });
    const res = { ...(r as unknown as Saved), at: Date.now() };
    if (found) for (const id of res.sources) setDiscovery(id, found);
    if (andPublish) {
      const v = publish(`New object: ${res.typeLabel}${res.objects.length ? ` (${res.objects.slice(0, 3).join(', ')}${res.objects.length > 3 ? '…' : ''})` : ''}`);
      res.version = v.version;
      notify(`Version ${v.version} is published.`);
    } else notify(`${res.typeLabel} added to the draft. Publish to start it in Vision.`);
    setSaved(res);
    setStep('done');
  };

  const reset = () => {
    setStep('object');
    setName('');
    setObjectId('');
    setMany(false);
    setOption(null);
    setPlanned(null);
    setRowsText('');
    setTest(null);
    setFound(null);
    setDevice('');
    setSaved(null);
    setDisplay(null);
    setAttrs({});
    setKitChoice(emptyKit());
    ran.current = '';
  };

  // ── what blocks "Next"
  const sheetType = preview?.d.objectTypes.find((t) => t.id === preview.r.typeId);
  const sheetKit = preview && regId ? kitsFor(preview.d, preview.r.typeId)[0] : undefined;
  const sheetIssue = step === 'atlas' && regId && sheetType ? (sheetProblems({ ...preview!.d, objects: def.objects }, sheetType, attrs, sheetKit, kitChoice, regId)[0] ?? null) : null;
  const fedHere = useMemo(() => new Set((preview?.d.mappings ?? []).filter((x) => preview!.r.sources.includes(x.source) && x.objectType === preview!.r.typeId).flatMap((x) => x.fields.map((f) => f.property))), [preview]);
  const blocker: Partial<Record<StepId, string | null>> = {
    object: !name.trim() ? 'Say what you are adding.' : !many && !objectId.trim() ? 'Give it an id, e.g. PMP-01.' : null,
    kind: option ? null : 'Pick the kind.',
    access: missing.length ? `Fill in: ${missing.join(', ')}` : problems[0] ?? null,
    check: choose && !device ? `Pick which device is ${objectId.trim()}, or add them all.` : null,
    show: display && shownType ? displayProblem(shownType, display, preview?.r.objects ?? []) : null,
    atlas: sheetIssue ? sheetIssue : stream && !mapped && typeId !== NEW_TYPE ? `Keep at least one value in ${type?.label ?? 'the twin type'}.` : !stream || !mapped ? null : typeId === NEW_TYPE && !newType.trim() ? 'Name the twin type.' : key === '__fixed' && !fixedId.trim() ? 'Give the object id.' : null,
  };
  const idx = STEPS.findIndex((s) => s.id === step);
  const draftNow = useStudio((s) => s.draft);
  const publishedNow = useStudio((s) => s.published);
  const otherChanges = useMemo(() => (draftNow ? diff(publishedNow.definition, draftNow).length : 0), [draftNow, publishedNow]);
  const next = () => {
    if (step === 'object') setStep(option ? 'access' : 'kind');
    else if (step === 'kind') setStep('access');
    else if (step === 'access') setStep('check');
    else if (step === 'check') prepareAtlas();
    else if (step === 'atlas') prepareShow();
  };
  const back = () => {
    if (step === 'kind') setStep('object');
    else if (step === 'access') setStep('kind');
    else if (step === 'check') setStep('access');
    else if (step === 'atlas') setStep('check');
    else if (step === 'show') setStep('atlas');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink-950/70 pt-[4vh] backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-label="Add a new object" className="panel flex h-[90vh] w-[1080px] max-w-[96vw] flex-col rounded-xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
          <span className="grid h-7 w-7 place-items-center rounded-md bg-amber/15 text-amber">
            <Icon name="plus" className="h-4 w-4" />
          </span>
          <h2 className="text-[14px] font-semibold">Add a new object</h2>
          {name.trim() && step !== 'object' && (
            <span className="text-[12px] text-ink-400">
              {name.trim()}
              {!many && objectId.trim() ? ` · ${objectId.trim()}` : many ? ` · ${rows.length || 'several'}` : ''}
              {option ? ` · ${option.label}` : ''}
            </span>
          )}
          <button onClick={onClose} className="ml-auto text-ink-400 hover:text-ink-100" aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        <div className="grid min-h-0 flex-1 grid-cols-[210px_minmax(0,1fr)]">
          <ol className="border-r border-ink-800 p-3" aria-label="Steps">
            {STEPS.map((s, n) => {
              const done = step === 'done' || n < idx;
              const on = s.id === step;
              return (
                <li key={s.id} className={`flex items-center gap-2.5 rounded-md px-2 py-2 text-[12.5px] ${on ? 'bg-ink-800 text-ink-100' : done ? 'text-ink-200' : 'text-ink-400'}`} aria-current={on ? 'step' : undefined}>
                  <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10.5px] font-semibold ${on ? 'bg-amber text-ink-950' : done ? 'bg-ok/20 text-ok' : 'bg-ink-700 text-ink-300'}`}>{done ? <Icon name="check" className="h-3 w-3" /> : n + 1}</span>
                  {s.label}
                </li>
              );
            })}
            <li className="mx-2 my-2 border-t border-ink-800" aria-hidden />
            {LATER.map((s, n) => (
              <li key={s.label} className="flex items-start gap-2.5 px-2 py-1.5 text-[12px] text-ink-500">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-dashed border-ink-600 text-[10.5px]">{STEPS.length + n + 1}</span>
                <span>
                  {s.label}
                  <span className="block text-[10.5px]">{s.sub}</span>
                </span>
              </li>
            ))}
          </ol>

          <div className="flex min-h-0 min-w-0 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto p-5 scroll-thin">
              {step === 'object' && <ObjectStep {...{ name, setName, many, setMany, objectId, setObjectId, onPick: pick }} />}
              {step === 'kind' && <KindStep name={name} current={option} planned={planned} onPick={pick} onBack={() => setPlanned(null)} />}
              {step === 'access' && m && option && (
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-5">
                  <div>
                    <StepTitle title={`How to reach ${many ? 'them' : (objectId.trim() || 'it')}`} sub={`${option.label} · ${option.protocol}. ${m.description}`} />
                    <label className="mb-3 block">
                      <span className="mb-1 block text-[11.5px] text-ink-200">Connection name</span>
                      <input className="field" value={label} placeholder={name.trim() || m.label} onChange={(e) => setLabel(e.target.value)} />
                      <span className="mt-1 block font-mono text-[10.5px] text-ink-500">id: {oneEach && rows.length ? `${base}-${rows[0].id.toLowerCase()}${rows.length > 1 ? ' …' : ''}` : base}</span>
                    </label>
                    <CopyFrom connector={connector} onCopy={(s) => setSettings((x) => ({ ...x, ...s }))} />
                    <RunsOnPicker manifest={m} value={place} agents={def.agents ?? []} onChange={(p) => (setPlace(p), setTest(null), setFound(null))} />
                    <SchemaForm manifest={formManifest!} value={settings} onChange={(v) => (setSettings(v), setTest(null), setFound(null))} secretPrefix={base} onAgent={place.runsOn === 'agent'} />
                  </div>
                  <div>
                    {many && oneEach ? (
                      <BulkEditor columns={perObject} titles={m.settingsSchema.properties as Record<string, { title?: string }>} text={rowsText} setText={setRowsText} rows={rows} problems={problems} hasIdTemplate={Object.values(settings).some((v) => typeof v === 'string' && v.includes('{id}'))} />
                    ) : (
                      <Explain many={many} oneEach={oneEach} objectId={objectId.trim()} connector={connector} />
                    )}
                    {connector === 'ssh' && <ServerSetup user={String(settings.username || 'twinmon')} />}
                    <p className="mt-4 text-[11px] leading-relaxed text-ink-400">
                      <Icon name="eye" className="mr-1 inline h-3 w-3" />
                      Passwords, tokens and keys are kept apart from the definitions: publishing or exporting never includes them.
                    </p>
                  </div>
                </div>
              )}
              {step === 'check' && m && (
                <div>
                  <StepTitle title="Connection and data" sub={testable ? 'We connect with the settings you gave and look at what the object sends.' : place.runsOn === 'agent' ? (agentId ? 'Tested through the on-site agent.' : 'This runs on an on-site agent: choose one to test from here.') : 'This connection runs on the server runtime and is checked there once it runs.'} />
                  <div className="mb-4 flex items-center gap-2">
                    {testable && (
                      <Button kind="outline" icon="bolt" disabled={!!busy || !!missing.length} onClick={runCheck}>
                        {busy === 'test' ? 'Connecting…' : busy === 'discover' ? 'Looking at the data…' : test ? 'Check again' : 'Check the connection'}
                      </Button>
                    )}
                    {testable && many && oneEach && rows.length > 1 && (
                      <Button kind="outline" icon="check" disabled={!!busy} onClick={testAll}>
                        {busy === 'all' ? `Testing ${Object.keys(rowTests).length + 1} of ${rows.length}…` : `Test all ${rows.length}`}
                      </Button>
                    )}
                  </div>
                  {test && (
                    <div className={`mb-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${test.ok ? 'border-ok/30 bg-ok/5' : 'border-alarm/35 bg-alarm/5'}`}>
                      <Icon name={test.ok ? 'check' : 'warning'} className={`mt-0.5 h-4 w-4 shrink-0 ${test.ok ? 'text-ok' : 'text-alarm'}`} />
                      <span className="text-ink-100">
                        <b className="font-semibold">{test.ok ? 'Connected. ' : 'Not connected. '}</b>
                        {test.message}
                        {test.latencyMs !== undefined && <span className="text-ink-400"> · {test.latencyMs} ms</span>}
                      </span>
                    </div>
                  )}
                  {err && <div className="mb-3 rounded-lg border border-alarm/35 bg-alarm/5 px-3 py-2 text-[12px] text-ink-100">{err}</div>}
                  {Object.keys(rowTests).length > 0 && (
                    <table className="mb-4 w-full text-[12px]">
                      <tbody>
                        {rows.map((r) => {
                          const t = rowTests[r.id];
                          return (
                            <tr key={r.id} className="border-b border-ink-800">
                              <td className="py-1 font-mono">{r.id}</td>
                              <td className="px-2 text-ink-400">{Object.values(r.values).join(' · ')}</td>
                              <td className={t ? (t.ok ? 'text-ok' : 'text-alarm') : 'text-ink-500'}>{t ? (t.ok ? 'connected' : t.message) : 'waiting'}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                  {found && devices && (
                    <DevicePanel many={many} objectId={objectId.trim()} ids={devices.ids} device={device} setDevice={setDevice} onAll={() => (setMany(true), setDevice(''))} onOne={() => setMany(false)} />
                  )}
                  {found ? (
                    <>
                      <h4 className="mb-2 text-[11px] uppercase tracking-[0.12em] text-ink-400">Data found</h4>
                      <DiscoveryView d={found} />
                    </>
                  ) : expected ? (
                    <>
                      <h4 className="mb-2 text-[11px] uppercase tracking-[0.12em] text-ink-400">Data expected from the settings</h4>
                      <p className="mb-2 text-[12px] text-ink-300">{testable ? 'Check the connection to see real values.' : 'The agent reads these once it runs; you can map them now.'}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {streams[0].fields.map((f) => (
                          <Chip key={f.path}>
                            {f.path} · {f.type}
                          </Chip>
                        ))}
                      </div>
                    </>
                  ) : (
                    !busy && (
                      <p className="rounded-lg border border-dashed border-ink-700 px-4 py-6 text-center text-[12px] leading-relaxed text-ink-400">
                        {testable ? (test && !test.ok ? 'Fix the settings and check again, or go on and fix it later.' : 'No data seen yet.') : 'No data can be seen from here yet. You can still add it: the twin type is made now, and its fields are mapped once data arrives (Atlas › Mappings).'}
                      </p>
                    )
                  )}
                </div>
              )}
              {step === 'atlas' && (
                <div>
                  <StepTitle title="Into the Atlas" sub="What this data becomes: which twin type, which object, and which values it keeps." />
                  <div className="mb-4 grid grid-cols-3 gap-4">
                    <label className="block">
                      <span className="mb-1 block text-[11.5px] text-ink-200">Twin type</span>
                      <select className="field" value={typeId} onChange={(e) => changeType(e.target.value)} aria-label="Twin type">
                        <option value={NEW_TYPE}>New: {newType || 'a new kind of object'}</option>
                        {def.objectTypes.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                      {typeId === NEW_TYPE && <input className="field mt-1.5" value={newType} onChange={(e) => setNewType(e.target.value)} aria-label="New twin type name" />}
                      {typeId === NEW_TYPE && family && <span className="mt-1 block text-[11px] text-ink-400">In the {family.category} group of the Atlas.</span>}
                    </label>
                    {stream && (
                      <div className="col-span-2 self-end rounded-lg border border-ink-700 bg-ink-850 px-3 py-2 text-[12px] leading-relaxed text-ink-200">
                        <Icon name="cube" className="mr-1.5 inline h-3.5 w-3.5 text-amber" />
                        {key === '__fixed' ? (
                          <>
                            Readings are kept as <b className="font-mono">{fixedId.trim() || '…'}</b>
                            {choose && device ? <> (only those from <span className="font-mono">{device}</span>)</> : ''}.
                          </>
                        ) : oneEach ? (
                          <>Each device you listed is its own object.</>
                        ) : (
                          <>
                            Each device becomes its own object, named as its data names it
                            {devices ? <>: <span className="font-mono">{devices.ids.slice(0, 4).join(', ')}{devices.ids.length > 4 ? '…' : ''}</span></> : ''}.
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  {stream && (
                    <details className="mb-4 text-[12px]">
                      <summary className="cursor-pointer text-[11.5px] text-ink-400 hover:text-ink-200">More options (for engineers)</summary>
                      <div className="mt-2 grid grid-cols-3 gap-4">
                    {stream && (
                      <label className="block">
                        <span className="mb-1 block text-[11.5px] text-ink-200">Which object a record is about</span>
                        <select className="field" value={key} onChange={(e) => setKey(e.target.value)} aria-label="Object id from">
                          <option value="__subject">{oneEach ? 'The object id set per device' : `The object id of the record${samples[0]?.subject ? ` (e.g. ${samples[0].subject})` : ''}`}</option>
                          <option value="__fixed">Always one object</option>
                          {stream.fields.map((f) => (
                            <option key={f.path} value={f.path}>
                              Field {f.path}
                              {samples[0] ? ` (e.g. ${sampleText(getPath(samples[0].data, f.path))})` : ''}
                            </option>
                          ))}
                        </select>
                        {key === '__fixed' && <input className="field mt-1.5" value={fixedId} onChange={(e) => setFixedId(e.target.value)} placeholder="e.g. WX-01" aria-label="Object id" />}
                        {key === '__subject' && !oneEach && samples.length > 0 && !samples[0].subject && <span className="mt-1 block text-[11px] text-warn">The records carry no object id: pick a field, or “Always one object”.</span>}
                      </label>
                    )}
                    {stream && (
                      <label className="block">
                        <span className="mb-1 block text-[11.5px] text-ink-200">When an object is new</span>
                        <select className="field" value={mode} onChange={(e) => setMode(e.target.value as MappingDef['mode'])} aria-label="Mode">
                          <option value="upsert">Create it</option>
                          <option value="patch">Only update existing objects</option>
                        </select>
                      </label>
                    )}
                  
                      </div>
                    </details>
                  )}
                  {streams.length > 1 && (
                    <div className="mb-3 flex flex-wrap items-center gap-1">
                      <span className="mr-1 text-[11.5px] text-ink-400">Stream:</span>
                      {streams.map((s) => (
                        <button key={s.id} onClick={() => changeStream(s.id)} className={`rounded-md px-2 py-0.5 text-[11.5px] ${s.id === stream?.id ? 'bg-ink-700 text-ink-100' : 'text-ink-300 hover:bg-ink-800'}`}>
                          {s.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {stream ? (
                    <table className="w-full text-[12px]">
                      <thead>
                        <tr className="border-b border-ink-700 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400">
                          <th className="py-2 font-medium">Value sent</th>
                          <th className="px-2 text-right font-medium">Sample</th>
                          <th className="px-2" />
                          <th className="font-medium">Kept as</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stream.fields.map((f) => {
                          const tg = targets[f.path] ?? '__skip';
                          return (
                            <tr key={f.path} className={`border-b border-ink-800 ${tg === '__skip' ? 'opacity-60' : ''}`}>
                              <td className="py-1.5">
                                <span className="font-mono">{f.path}</span>
                                <span className="ml-2 text-[10.5px] text-ink-500">
                                  {f.type}
                                  {f.unit ? ` · ${f.unit}` : ''}
                                </span>
                              </td>
                              <td className="tabular px-2 text-right font-mono text-[11px] text-ink-300">{samples[0] ? sampleText(getPath(samples[0].data, f.path)) : '—'}</td>
                              <td className="px-2 text-ink-500">
                                <Icon name="arrow" className="h-3.5 w-3.5" />
                              </td>
                              <td className="py-1">
                                <select aria-label={`Keep ${f.path} as`} className="field field-sm" value={tg} onChange={(e) => setTargets((x) => ({ ...x, [f.path]: e.target.value }))}>
                                  <option value="__skip">Don't keep</option>
                                  <option value="__new">New property “{toLabel(f.path)}”</option>
                                  {(type?.properties ?? []).map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.label} ({p.id})
                                    </option>
                                  ))}
                                </select>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <p className="rounded-lg border border-dashed border-ink-700 px-4 py-6 text-center text-[12px] text-ink-400">No values are known yet. The twin type is made now; map the values once data arrives (Atlas › Mappings).</p>
                  )}
                  {healthStream && stream && (
                    <div className="mt-4 space-y-1.5 rounded-lg border border-ink-700 px-4 py-3 text-[12px]">
                      <div className="text-[11px] uppercase tracking-[0.12em] text-ink-400">PLC monitoring</div>
                      {stream.id !== HEALTH_STREAM && (
                        <label className="flex items-center gap-2">
                          <input type="checkbox" className="accent-amber" checked={alsoHealth} onChange={(e) => setAlsoHealth(e.target.checked)} />
                          Also keep its health on the same twin (online, response time, errors{connector === 'opcua' ? ', server state, clock' : ''})
                        </label>
                      )}
                      <label className={`flex items-center gap-2 ${monitors ? '' : 'opacity-50'}`}>
                        <input type="checkbox" className="accent-amber" disabled={!monitors} checked={monitors && offlineAlert} onChange={(e) => setOfflineAlert(e.target.checked)} />
                        Raise a critical alert when it does not answer for 30 s (clears itself when it is back)
                      </label>
                    </div>
                  )}
                  {preview && (
                    <div className="mt-4 rounded-lg border border-ink-700 bg-ink-850 px-4 py-3 text-[12px] leading-relaxed">
                      <div className="mb-1 text-[11px] uppercase tracking-[0.12em] text-ink-400">Will be added</div>
                      <ul className="list-disc pl-4 text-ink-200">
                        <li>
                          {preview.r.sources.length === 1 ? 'A connection' : `${preview.r.sources.length} connections`}: <span className="font-mono">{preview.r.sources.slice(0, 3).join(', ')}{preview.r.sources.length > 3 ? '…' : ''}</span>
                        </li>
                        <li>
                          {typeId === NEW_TYPE ? 'A new twin type' : 'Into the twin type'} <b>{preview.r.typeLabel}</b>
                          {mapped ? `, keeping ${mapped} value${mapped === 1 ? '' : 's'}` : ''}
                        </li>
                        {withHealth && <li>Its health, on the same twin</li>}
                        {monitors && offlineAlert && <li>An alert rule: not answering for 30 s</li>}
                        {preview.r.objects.length > 0 && stream && mapped > 0 && (
                          <li>
                            Objects: <span className="font-mono">{preview.r.objects.slice(0, 6).join(', ')}{preview.r.objects.length > 6 ? ` and ${preview.r.objects.length - 6} more` : ''}</span>
                            {key !== '__fixed' && !oneEach ? ' (and any other the data names)' : ''}
                          </li>
                        )}
                      </ul>
                      {preview.errors.length > 0 && (
                        <div className="mt-2 text-[11.5px] text-alarm">
                          Can be saved as a draft, not published yet: {preview.errors.slice(0, 2).map((e) => e.message).join(' · ')}
                        </div>
                      )}
                    </div>
                  )}
                  {regId && sheetType && preview && (
                    <ObjectSheet
                      def={preview.d}
                      type={sheetType}
                      objectId={regId}
                      attrs={attrs}
                      setAttr={(id, v) => setAttrs((a) => ({ ...a, [id]: v }))}
                      fed={fedHere}
                      samples={cardValues}
                      kits={sheetKit ? [sheetKit] : []}
                      kit={kitChoice}
                      setKit={setKitChoice}
                    />
                  )}
                </div>
              )}
              {step === 'show' && display && shownType && preview && (
                <div>
                  <StepTitle title="How it shows in Vision" sub={`${shownType.label} on the 3D site and in its card. Every ${shownType.label} looks the same; each object has its own place.`} />
                  <DisplayEditor def={preview.d} type={shownType} objects={preview.r.objects} values={cardValues} value={display} onChange={setDisplay} />
                  {preview.errors.length > 0 && <div className="mt-3 text-[11.5px] text-alarm">Can be saved as a draft, not published yet: {preview.errors.slice(0, 2).map((e) => e.message).join(' · ')}</div>}
                </div>
              )}
              {step === 'done' && saved && (
                <div className="mx-auto max-w-xl py-6 text-center">
                  <span className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-ok/15 text-ok">
                    <Icon name="check" className="h-6 w-6" />
                  </span>
                  <h3 className="text-[16px] font-semibold">{saved.version ? `Live in version ${saved.version}` : 'Added to the draft'}</h3>
                  <p className="mt-1 text-[12.5px] text-ink-300">
                    {saved.typeLabel}
                    {saved.objects.length ? ` · ${saved.objects.slice(0, 4).join(', ')}${saved.objects.length > 4 ? '…' : ''}` : ''}, through {saved.sources.length === 1 ? 'one connection' : `${saved.sources.length} connections`}.
                    {saved.version ? '' : ' Vision keeps the published version until you publish.'}
                  </p>
                  {saved.version && <LiveCheck saved={saved} />}
                  {saved.version && saved.registered && <LiveTables id={saved.registered} typeId={saved.typeId} />}
                  <div className="mt-5 flex flex-wrap justify-center gap-2">
                    {!saved.version && (
                      <Button kind="primary" icon="check" onClick={() => (onClose(), openDialog('publish'))}>
                        Review and publish
                      </Button>
                    )}
                    {saved.version && saved.objects[0] && (
                      <a href={consoleUrl(saved.objects[0])} target="twin-console" className="inline-flex items-center gap-1.5 rounded-md bg-amber px-2.5 py-1 text-[12px] font-semibold text-ink-950 hover:bg-amber/90">
                        <Icon name="external" className="h-3.5 w-3.5" />
                        Open {saved.objects[0]} in Vision
                      </a>
                    )}
                    {saved.objects[0] && (
                      <Button kind="outline" icon="cube" onClick={() => (onClose(), useStudio.getState().openObject(saved.objects[0]))}>
                        Atlas › Objects
                      </Button>
                    )}
                    <Button kind="outline" icon="flow" onClick={() => (onClose(), setTab('flow'))}>
                      See it on the canvas
                    </Button>
                    <Button kind="outline" icon="plus" onClick={reset}>
                      Add another object
                    </Button>
                  </div>
                  <div className="mt-8 grid grid-cols-2 gap-3 text-left">
                    <div className="rounded-lg border border-ink-700 p-3">
                      <div className="text-[12px] font-medium text-ink-200">How it shows in Vision</div>
                      <div className="mt-0.5 text-[11.5px] text-ink-400">{!display || display.look === 'none' ? 'In its card and the data browser; not on the 3D site.' : `${display.look === 'model' ? 'A library model' : `A ${display.shape}`} on the site, ${display.position === 'fixed' ? `${Object.keys(display.pins).length} placed` : 'moving with its data'}${display.layer ? `, in the ${display.layer} layer` : ''}. Change it any time: Atlas › Twin types › Show in Vision.`}</div>
                    </div>
                    <button onClick={() => (onClose(), setTab('rules'))} className="rounded-lg border border-ink-700 p-3 text-left hover:border-ink-500">
                      <div className="text-[12px] font-medium text-ink-200">7 · Intelligence</div>
                      <div className="mt-0.5 text-[11.5px] text-ink-400">Alerts on these values now (Alert rules); analytics and reports come later.</div>
                    </button>
                  </div>
                </div>
              )}
            </div>
            {step !== 'done' && (
              <footer className="flex items-center gap-2 border-t border-ink-700 px-5 py-3">
                {idx > 0 && (
                  <Button onClick={back}>
                    ‹ Back
                  </Button>
                )}
                <span className="ml-2 text-[11.5px] text-ink-400">{blocker[step] ?? (step === 'check' && test && !test.ok ? 'The connection failed: you can still go on and fix it later.' : step === 'atlas' && !mapped && stream ? 'Keep at least one value, or go on: the twin type is made without data.' : step === 'show' && display ? (displayNote(display, preview?.r.objects ?? []) ?? '') : '')}</span>
                <span className="ml-auto" />
                {step === 'show' ? (
                  <>
                    <Button kind="outline" disabled={!!blocker.show} onClick={() => save(false)} title="Keep it in the draft; Vision does not run it until you publish.">
                      Save as draft
                    </Button>
                    <Button kind="primary" icon="check" disabled={!!blocker.show || !!preview?.errors.length} title={otherChanges ? `Your ${otherChanges} other unpublished change${otherChanges === 1 ? '' : 's'} go live too.` : 'Publish now, then watch its first data arrive.'} onClick={() => save(true)}>
                      Finish and go live{otherChanges ? ` (+${otherChanges} other change${otherChanges === 1 ? '' : 's'})` : ''}
                    </Button>
                  </>
                ) : (
                  step !== 'kind' || option ? (
                    <Button kind="primary" disabled={!!blocker[step] || !!busy} onClick={next}>
                      Next
                    </Button>
                  ) : null
                )}
              </footer>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** One object, or all of them, when the feed names several devices. */
function DevicePanel(p: { many: boolean; objectId: string; ids: string[]; device: string; setDevice: (v: string) => void; onAll: () => void; onOne: () => void }) {
  if (p.many)
    return (
      <div className="mb-4 rounded-lg border border-ink-700 bg-ink-850 px-4 py-3 text-[12.5px]">
        <div className="font-medium text-ink-100">
          {p.ids.length} device{p.ids.length === 1 ? '' : 's'} found so far; each becomes its own object
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {p.ids.map((id) => (
            <span key={id} className="rounded-md border border-ink-700 px-2 py-0.5 font-mono text-[11.5px] text-ink-200">
              {id}
            </span>
          ))}
        </div>
        <p className="mt-1.5 text-[11.5px] text-ink-400">Others are added by themselves when they first report.</p>
      </div>
    );
  if (p.ids.length === 1)
    return (
      <div className="mb-4 flex items-start gap-2 rounded-lg border border-ok/30 bg-ok/5 px-3 py-2 text-[12.5px] text-ink-100">
        <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
        <span>
          The data comes from <b className="font-mono">{p.ids[0]}</b>; it is kept as <b className="font-mono">{p.objectId}</b>.
        </span>
      </div>
    );
  return (
    <div className="mb-4 rounded-lg border border-amber/50 bg-amber/5 px-4 py-3 text-[12.5px]">
      <div className="font-medium text-ink-100">
        This connection carries {p.ids.length} devices. Which one is <span className="font-mono">{p.objectId}</span>?
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label={`Which device is ${p.objectId}`}>
        {p.ids.map((id) => (
          <button key={id} role="radio" aria-checked={p.device === id} onClick={() => p.setDevice(id)} className={`rounded-md border px-2.5 py-1 font-mono text-[12px] ${p.device === id ? 'border-amber bg-amber/15 text-ink-100' : 'border-ink-700 text-ink-300 hover:border-ink-500'}`}>
            {id}
          </button>
        ))}
      </div>
      <div className="mt-2.5 text-[12px] text-ink-300">
        Or{' '}
        <button onClick={p.onAll} className="text-amber underline decoration-dotted hover:text-ink-100">
          add all {p.ids.length} as separate objects
        </button>
        , named as the data names them.
      </div>
    </div>
  );
}

/**
 * After publishing: is the new object really getting data in Vision? Reads
 * the runtime report (when each object last changed, and what each mapping
 * did with the records) and says what to do when nothing arrives.
 */
function LiveCheck({ saved }: { saved: Saved }) {
  const report = useStudio((s) => s.report);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const ids = saved.objects.filter(Boolean);
  const first = ids[0];
  const secs = Math.round((Date.now() - saved.at) / 1000);
  const live = isLive(report);
  const running = live && report!.definitionVersion >= (saved.version ?? 0);
  const seen = report?.seen?.[saved.typeId] ?? {};
  const got = ids.filter((id) => (seen[id] ?? 0) >= saved.at - 2000);
  // Several devices: any object of the type counts.
  const anyNew = ids.length === 0 ? Object.entries(seen).filter(([, t]) => t >= saved.at - 2000).map(([id]) => id) : [];
  const ok = got.length > 0 || anyNew.length > 0;
  const stats = saved.mappingIds.map((id) => report?.pipelines?.[id]).filter((x): x is NonNullable<typeof x> => !!x);
  const sum = (k: 'in' | 'written' | 'filtered' | 'noId' | 'conflicts' | 'errors') => stats.reduce((n, x) => n + (x[k] ?? 0), 0);
  const sample = report?.samples?.[saved.typeId];
  const values = sample && (ids.includes(sample.id) || ids.length === 0) ? Object.entries(sample.props).filter(([, v]) => typeof v === 'number' || typeof v === 'string').slice(0, 6) : [];

  let tone: 'ok' | 'wait' | 'warn' = 'wait';
  let title = '';
  let body: ReactNode = null;
  if (!live) {
    tone = 'warn';
    title = 'Open Vision to start it';
    body = 'Connections run in Vision. Open it (and keep it open): this turns green when the first reading arrives.';
  } else if (!running) {
    title = `Vision is loading version ${saved.version}…`;
  } else if (ok) {
    tone = 'ok';
    const list = got.length ? got : anyNew;
    title = `${list.length === 1 ? list[0] : `${list.length} objects`} ${list.length === 1 ? 'is' : 'are'} live`;
    body = ids.length > got.length && got.length ? `Still waiting for ${ids.filter((x) => !got.includes(x)).slice(0, 4).join(', ')}.` : 'Readings are arriving in Vision.';
  } else if (secs < 20 || !stats.length) {
    title = `Waiting for ${first ?? 'the first'}’s first reading… ${secs} s`;
    body = 'Usually a few seconds; a device that reports every minute takes up to a minute.';
  } else {
    tone = 'warn';
    title = `Nothing for ${first ?? 'it'} yet`;
    body =
      sum('in') === 0
        ? 'No records have arrived from the connection. Check that the device is sending, and the address, topic or credentials (Source › Sources shows the connection’s state).'
        : sum('filtered') > 0 && sum('written') === 0
          ? `Records arrive (${sum('in')}), but none from ${saved.device ?? 'the chosen device'}. Check that it is still sending.`
          : sum('noId') > 0
            ? `Records arrive (${sum('in')}), but they do not say which object they are about.`
            : sum('conflicts') > 0
              ? `Records arrive, but the id belongs to an object of another type.`
              : sum('errors') > 0
                ? 'Records arrive, but a step of the mapping fails: open Atlas › Mappings.'
                : `Records arrive (${sum('in')}); none changed ${first ?? 'the object'} yet.`;
  }
  const cls = tone === 'ok' ? 'border-ok/40 bg-ok/10' : tone === 'warn' ? 'border-warn/50 bg-warn/10' : 'border-ink-700 bg-ink-850';
  return (
    <div className={`mt-5 rounded-xl border p-4 text-left ${cls}`} role="status" aria-live="polite">
      <div className="flex items-center gap-2.5">
        {tone === 'ok' ? (
          <span className="grid h-6 w-6 place-items-center rounded-full bg-ok text-ink-950">
            <Icon name="check" className="h-3.5 w-3.5" />
          </span>
        ) : tone === 'warn' ? (
          <Icon name="warning" className="h-5 w-5 text-warn" />
        ) : (
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-ink-600 border-t-amber" />
        )}
        <span className="text-[14px] font-semibold text-ink-100">{title}</span>
        {!live && first && (
          <a href={consoleUrl(first)} target="twin-console" className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-amber px-2.5 py-1 text-[12px] font-semibold text-ink-950 hover:bg-amber/90">
            <Icon name="external" className="h-3.5 w-3.5" />
            Open Vision
          </a>
        )}
      </div>
      {body && <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-300">{body}</p>}
      {ok && values.length > 0 && (
        <dl className="mt-3 grid grid-cols-3 gap-2">
          {values.map(([k, v]) => (
            <div key={k} className="rounded-md bg-ink-900/70 px-2.5 py-1.5">
              <dt className="text-[10.5px] text-ink-400">{k}</dt>
              <dd className="font-mono text-[13px] text-ink-100">{String(v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function StepTitle({ title, sub }: { title: string; sub?: ReactNode }) {
  return (
    <div className="mb-4">
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {sub && <p className="mt-0.5 text-[12px] leading-relaxed text-ink-400">{sub}</p>}
    </div>
  );
}

// ── 1 · what it is

function ObjectStep(p: { name: string; setName: (v: string) => void; many: boolean; setMany: (v: boolean) => void; objectId: string; setObjectId: (v: string) => void; onPick: (o: Option) => void }) {
  const hits = suggest(p.name);
  return (
    <div className="max-w-2xl">
      <StepTitle title="What are you adding?" sub="Name the thing as people on site call it. It becomes a twin in the Atlas, with the data its device or system sends." />
      <input autoFocus className="field mb-1 text-[14px]" value={p.name} onChange={(e) => p.setName(e.target.value)} placeholder="e.g. Transfer pump, Vehicle tracker, Site weather, Core switch" aria-label="What are you adding" />
      {hits.length > 0 && (
        <div className="mb-5 mt-2">
          <div className="mb-1.5 text-[11px] text-ink-400">Sounds like:</div>
          <div className="flex flex-wrap gap-1.5">
            {hits.map((o) => (
              <button key={o.id} onClick={() => p.name.trim() && (p.many || p.objectId.trim()) && p.onPick(o)} disabled={!p.name.trim() || (!p.many && !p.objectId.trim())} title={!p.many && !p.objectId.trim() ? 'Give it an id first' : `${familyOf(o.family).label} › ${o.label}`} className="flex items-center gap-1.5 rounded-full border border-ink-600 px-2.5 py-1 text-[12px] text-ink-200 hover:border-amber disabled:opacity-60">
                <Icon name={o.icon} className="h-3.5 w-3.5 text-amber" />
                {o.label}
                <span className="text-[10.5px] text-ink-400">{o.protocol}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="mt-5">
        <span className="mb-1.5 block text-[11.5px] text-ink-200">How many?</span>
        <div className="inline-flex rounded-lg border border-ink-700 bg-ink-850 p-0.5" role="radiogroup" aria-label="How many">
          {[
            { v: false, l: 'One' },
            { v: true, l: 'Several of the same kind' },
          ].map((o) => (
            <button key={o.l} role="radio" aria-checked={p.many === o.v} onClick={() => p.setMany(o.v)} className={`rounded-md px-3 py-1 text-[12.5px] ${p.many === o.v ? 'bg-ink-600 text-ink-100' : 'text-ink-300 hover:text-ink-100'}`}>
              {o.l}
            </button>
          ))}
        </div>
      </div>
      {!p.many ? (
        <label className="mt-4 block max-w-xs">
          <span className="mb-1 block text-[11.5px] text-ink-200">Its id</span>
          <input className="field font-mono" value={p.objectId} onChange={(e) => p.setObjectId(e.target.value)} placeholder="e.g. PMP-01" aria-label="Object id" />
          <span className="mt-1 block text-[11px] text-ink-400">The tag or asset number used on site. It names the twin in Vision.</span>
        </label>
      ) : (
        <p className="mt-4 max-w-lg text-[12px] leading-relaxed text-ink-400">You list them in step 3, by pasting rows (id, name and how to reach each), or they come from the data itself when one connection brings them all (an MQTT broker, an API, a database).</p>
      )}
    </div>
  );
}

// ── 2 · kind

function KindStep({ name, current, planned, onPick, onBack }: { name: string; current: Option | null; planned: Option | null; onPick: (o: Option) => void; onBack: () => void }) {
  const [fam, setFam] = useState<FamilyId | 'all'>('all');
  const [q, setQ] = useState('');
  const hits = suggest(name);
  const list = OPTIONS.filter((o) => (fam === 'all' || o.family === fam) && (!q.trim() || `${o.label} ${o.protocol} ${o.about} ${o.keywords.join(' ')}`.toLowerCase().includes(q.toLowerCase())));
  if (planned && planned.route.kind === 'planned') {
    const r = planned.route;
    return (
      <div className="max-w-xl">
        <button onClick={onBack} className="mb-3 flex items-center gap-1 text-[12px] text-ink-300 hover:text-ink-100">
          <Icon name="chevron" className="h-3.5 w-3.5 rotate-90" /> Back to the kinds
        </button>
        <StepTitle title={`${planned.label} · ${planned.protocol}`} sub={planned.about} />
        <div className="rounded-lg border border-warn/30 bg-warn/[0.06] px-4 py-3 text-[12.5px] leading-relaxed text-ink-200">
          <b className="font-semibold text-warn">{WAITS_LABEL[r.waits]}.</b>{' '}
          {r.waits === 'site-server'
            ? 'Network devices are reached from inside the site network, by the server installed at the site (it also hosts the TR-069 auto-configuration server). This page will connect them once it is in place.'
            : 'Forms people fill in on a phone or tablet are the next part of the People family. Meanwhile, a list kept in a spreadsheet can be uploaded as a file.'}
        </div>
        <h4 className="mb-1.5 mt-4 text-[11px] uppercase tracking-[0.12em] text-ink-400">What to have ready</h4>
        <ul className="list-disc space-y-1 pl-5 text-[12.5px] text-ink-200">
          {r.needs.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div>
      <StepTitle title="What kind of thing is it?" sub="Six families, by what the thing is. Pick the closest; templates come with typical settings filled in." />
      {hits.length > 0 && (
        <div className="mb-4">
          <div className="mb-1.5 text-[11px] uppercase tracking-[0.12em] text-ink-400">Suggested for “{name.trim()}”</div>
          <div className="grid grid-cols-3 gap-2">
            {hits.slice(0, 3).map((o) => (
              <OptionCard key={o.id} o={o} on={current?.id === o.id} onPick={onPick} showFamily />
            ))}
          </div>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-1">
        <button onClick={() => setFam('all')} className={`rounded-md px-2.5 py-1 text-[12px] ${fam === 'all' ? 'bg-ink-600 text-ink-100' : 'text-ink-300 hover:bg-ink-800'}`}>
          All
        </button>
        {FAMILIES.map((f) => (
          <button key={f.id} onClick={() => setFam(f.id)} title={f.about} className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] ${fam === f.id ? 'bg-ink-600 text-ink-100' : 'text-ink-300 hover:bg-ink-800'}`}>
            <Icon name={f.icon} className="h-3.5 w-3.5" />
            {f.label}
          </button>
        ))}
        <input className="field field-sm ml-auto w-52" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search: SNMP, CSV, pump…" aria-label="Search kinds" />
      </div>
      {(fam === 'all' ? FAMILIES : FAMILIES.filter((f) => f.id === fam)).map((f) => {
        const os = list.filter((o) => o.family === f.id);
        if (!os.length) return null;
        return (
          <section key={f.id} className="mb-4">
            <h4 className="mb-0.5 flex items-center gap-1.5 text-[12px] font-semibold text-ink-100">
              <Icon name={f.icon} className="h-3.5 w-3.5 text-amber" />
              {f.label}
            </h4>
            <p className="mb-2 text-[11.5px] text-ink-400">{f.about}</p>
            <div className="grid grid-cols-3 gap-2">
              {os.map((o) => (
                <OptionCard key={o.id} o={o} on={current?.id === o.id} onPick={onPick} />
              ))}
            </div>
          </section>
        );
      })}
      {!list.length && <p className="py-6 text-center text-[12px] text-ink-400">Nothing matches “{q}”.</p>}
    </div>
  );
}

function OptionCard({ o, on, onPick, showFamily }: { o: Option; on: boolean; onPick: (o: Option) => void; showFamily?: boolean }) {
  const r = o.route;
  const chip = r.kind === 'planned' ? <Chip>later</Chip> : r.kind === 'guide' ? <Chip tone="amber">guided</Chip> : r.kind === 'page' ? <Chip>own page</Chip> : o.template ? <Chip tone="ok">template</Chip> : null;
  return (
    <button onClick={() => onPick(o)} className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition ${on ? 'border-amber bg-amber/5' : 'border-ink-700 bg-ink-850 hover:border-ink-500'} ${r.kind === 'planned' ? 'opacity-75' : ''}`}>
      <span className="flex w-full items-center gap-2">
        <Icon name={o.icon} className="h-4 w-4 shrink-0 text-amber" />
        <span className="truncate text-[13px] font-medium">{o.label}</span>
        <span className="ml-auto shrink-0">{chip}</span>
      </span>
      <span className="text-[10.5px] text-ink-400">
        {showFamily ? `${familyOf(o.family).label} · ` : ''}
        {o.protocol}
      </span>
      <span className="text-[11.5px] leading-snug text-ink-300">{o.about}</span>
    </button>
  );
}

// ── 3 · access helpers

/** Same broker, same database: start from the settings of a connection that exists. */
function CopyFrom({ connector, onCopy }: { connector: string; onCopy: (s: Record<string, unknown>) => void }) {
  const def = useWorking();
  const same = def.sources.filter((s) => s.connector === connector);
  if (!same.length) return null;
  // What identifies the endpoint and its sign-in; topics, queries and registers stay.
  const KEEP = ['url', 'username', 'password', 'host', 'port', 'engine', 'database', 'tls', 'auth', 'token', 'apiKey', 'apiKeyHeader', 'endpoint', 'security', 'systemId', 'secretHeader'];
  return (
    <label className="mb-3 block">
      <span className="mb-1 block text-[11.5px] text-ink-200">Start from an existing connection</span>
      <select
        className="field"
        defaultValue=""
        aria-label="Start from an existing connection"
        onChange={(e) => {
          const s = same.find((x) => x.id === e.target.value);
          if (s) onCopy(Object.fromEntries(Object.entries(s.settings).filter(([k]) => KEEP.includes(k))));
        }}
      >
        <option value="">No: new settings</option>
        {same.map((s) => (
          <option key={s.id} value={s.id}>
            Same address and sign-in as {s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function BulkEditor({ columns, titles, text, setText, rows, problems, hasIdTemplate }: { columns: string[]; titles: Record<string, { title?: string }>; text: string; setText: (v: string) => void; rows: BulkRow[]; problems: string[]; hasIdTemplate: boolean }) {
  const head = ['id', 'name', ...columns];
  return (
    <div>
      <h4 className="mb-1 text-[12.5px] font-semibold">The objects</h4>
      <p className="mb-2 text-[11.5px] leading-relaxed text-ink-400">
        One per line: <span className="font-mono text-ink-200">{head.join(', ')}</span>. Paste from a spreadsheet (tabs work). The form on the left holds what they share{hasIdTemplate ? '; {id} in it becomes each object’s id' : ''}.
      </p>
      <textarea
        className="field h-36 font-mono text-[11.5px]"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`${head.join(', ')}\nPMP-01, Sump pump 1, ${columns.map((c) => (c === 'unitId' ? '1' : c === 'endpoint' ? 'opc.tcp://10.0.4.11:4840' : '10.0.4.11')).join(', ')}\nPMP-02, Sump pump 2, ${columns.map((c) => (c === 'unitId' ? '1' : c === 'endpoint' ? 'opc.tcp://10.0.4.12:4840' : '10.0.4.12')).join(', ')}`}
        aria-label="Objects, one per line"
      />
      {rows.length > 0 && (
        <table className="mt-2 w-full text-[11.5px]">
          <thead>
            <tr className="border-b border-ink-700 text-left text-[10px] uppercase tracking-[0.1em] text-ink-400">
              {head.map((h) => (
                <th key={h} className="py-1 font-medium">
                  {titles[h]?.title ?? h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 50).map((r) => (
              <tr key={r.id} className="border-b border-ink-800">
                <td className="py-1 font-mono">{r.id}</td>
                <td>{r.name ?? '—'}</td>
                {columns.map((c) => (
                  <td key={c} className="font-mono">
                    {r.values[c] ?? <span className="text-ink-500">shared</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="mt-1.5 text-[11px] text-ink-400">
        {rows.length} object{rows.length === 1 ? '' : 's'}, one connection each.
        {problems.length > 0 && <span className="ml-1 text-warn">{problems.slice(0, 3).join(' · ')}</span>}
      </div>
    </div>
  );
}

function Explain({ many, oneEach, objectId, connector }: { many: boolean; oneEach: boolean; objectId: string; connector: string }) {
  const how = connector === 'mqtt' ? 'the topic level or a field of the message' : connector === 'sql' ? 'a column of the rows' : connector === 'file' ? 'a column of the file' : 'a field of the records';
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-850 px-4 py-3 text-[12px] leading-relaxed text-ink-300">
      <h4 className="mb-1 text-[12.5px] font-semibold text-ink-100">{many ? 'One connection, many objects' : `One object: ${objectId}`}</h4>
      {oneEach
        ? `This device is read on its own; its records are about ${objectId}.`
        : many
          ? `Each record says which object it is about, from ${how}. Set “Object id field” (or the topic level) so every object gets its own twin. In step 5 you can check it on real records.`
          : `In step 5 you say how records name ${objectId}: from ${how}, or “always ${objectId}” when this connection describes only it.`}
    </div>
  );
}

/** What to do once on the server, and on the agent's computer, for SSH monitoring. */
function ServerSetup({ user }: { user: string }) {
  const u = /^[A-Za-z0-9._-]+$/.test(user) ? user : 'twinmon';
  const onServer = `sudo adduser --disabled-password --gecos "" ${u}\nsudo mkdir -p /home/${u}/.ssh\necho "<paste the public key here>" | sudo tee /home/${u}/.ssh/authorized_keys\nsudo chown -R ${u}:${u} /home/${u}/.ssh && sudo chmod 700 /home/${u}/.ssh && sudo chmod 600 /home/${u}/.ssh/authorized_keys`;
  const onAgent = `ssh-keygen -t ed25519 -N "" -f ~/.ssh/${u}_ed25519\ncat ~/.ssh/${u}_ed25519.pub`;
  return (
    <div className="mt-4 rounded-lg border border-ink-700 bg-ink-850 p-3 text-[12px]">
      <div className="font-medium text-ink-100">Once, before the test</div>
      <ol className="mt-2 list-decimal space-y-2 pl-4 text-ink-300">
        <li>
          On the agent’s computer, make a key for monitoring and show its public half:
          <Code text={onAgent} />
        </li>
        <li>
          On the server (Ubuntu), make a user with no special rights and let that key in:
          <Code text={onServer} />
        </li>
        <li>
          Here, set <span className="text-ink-100">User</span> to <span className="font-mono text-ink-100">{u}</span> and <span className="text-ink-100">Private key file</span> to <span className="font-mono text-ink-100">~/.ssh/{u}_ed25519</span>.
        </li>
      </ol>
      <p className="mt-2 text-[11px] leading-relaxed text-ink-400">The agent only reads /proc and runs df: no sudo, nothing installed. The private key stays on the agent’s computer; Studio keeps only its path. The first sign-in remembers the server’s host key.</p>
    </div>
  );
}

function Code({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative mt-1">
      <pre className="overflow-x-auto whitespace-pre rounded-md border border-ink-700 bg-ink-950 p-2 pr-14 font-mono text-[10.5px] leading-relaxed text-ink-200">{text}</pre>
      <button
        onClick={() => {
          void navigator.clipboard?.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }}
        className="absolute right-1.5 top-1.5 rounded border border-ink-700 bg-ink-900 px-1.5 py-0.5 text-[10.5px] text-ink-300 hover:text-ink-100"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}
