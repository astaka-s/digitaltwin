import type { ObjectTypeDef, PackageDef, PropertyDef } from '@platform/contracts';
import type { RuntimeReport } from '@platform/runtime';
import { describeAsset, fmt } from './asset';
import { describeOperations } from './operations';
import { familyOf, OPTIONS, type Option } from './families';
import { VOCABULARY, vehicleTypes } from './industry';
import { feedsOf } from './model';

/**
 * The Studio's search: people type what they want in their own words
 * ("integrate a vehicle tracker", "OBD + truck", "where does speed come
 * from", "show pumps on the map"; the industry adds its own words) and get, in order of use: things to
 * do, answers about what exists (how it is defined, where its data comes
 * from, how it shows), what was found, and short guides. Pure: no React.
 */

export type Intent = 'add' | 'explain' | 'find' | 'show' | 'alert' | null;

export type Run =
  | { kind: 'wizard'; name?: string; option?: string }
  | { kind: 'dialog'; dialog: 'tracker' | 'kit' | 'maker-cloud' | 'router-health' | 'pole-power' | 'add-source' | 'publish'; objectType?: string }
  | { kind: 'select'; sel: { kind: 'type'; id: string } | { kind: 'property'; type: string; id: string } | { kind: 'source'; id: string } | { kind: 'stream'; source: string; id: string } | { kind: 'kpi'; id: string } | { kind: 'pipeline'; id: string }; tab: 'ontology' | 'sources' | 'pipelines' }
  | { kind: 'tab'; tab: 'flow' | 'sources' | 'agents' | 'cameras' | 'pipelines' | 'ontology' | 'site3d' | 'rules' | 'integrations' | 'overview' | 'operations' }
  | { kind: 'asset'; type: string; object?: string; value?: string }
  | { kind: 'display'; type: string }
  | { kind: 'console'; object?: string }
  | { kind: 'object'; id: string };

export interface Link {
  label: string;
  run: Run;
}

export interface DoResult {
  kind: 'do';
  id: string;
  title: string;
  sub: string;
  icon: string;
  run: Run;
  score: number;
}

export interface AnswerResult {
  kind: 'answer';
  id: string;
  title: string;
  icon: string;
  lines: { label: string; text: string }[];
  links: Link[];
  score: number;
}

export interface FoundResult {
  kind: 'found';
  id: string;
  what: string;
  title: string;
  sub: string;
  icon: string;
  run: Run;
  score: number;
}

export interface GuideResult {
  kind: 'guide';
  id: string;
  title: string;
  steps: string[];
  icon: string;
  run: Run;
  score: number;
}

export type Result = DoResult | AnswerResult | FoundResult | GuideResult;

export interface SearchOutcome {
  intent: Intent;
  /** What we understood, in words ("add · vehicle · OBD"). */
  understood: string[];
  do: DoResult[];
  answers: AnswerResult[];
  found: FoundResult[];
  guides: GuideResult[];
  /** Objects the query names by id ("EX-01 heading"): the twin is asked for their values. */
  objects: string[];
}

// ───────────────────────── understanding the words ─────────────────────────

/** Words people use for the same thing, in any industry. The first of each group names it. */
const GENERAL_SYNONYMS: string[][] = [
  ['vehicle', 'vehicles', 'truck', 'trucks', 'car', 'cars', 'van', 'vans', 'bus', 'forklift', 'fleet'],
  ['obd', 'obd-ii', 'obd2', 'obdii', 'j1939', 'engine data', 'can bus', 'canbus', 'telematics', 'engine', 'diagnostic', 'diagnostics', 'fuel', 'coolant', 'fault codes', 'dtc'],
  ['gps', 'tracker', 'tracking', 'location', 'position', 'positions', 'coordinates', 'latitude', 'longitude'],
  ['plc', 'plcs', 'controller', 'scada', 'opc ua', 'opc', 'opcua', 'modbus'],
  ['camera', 'cameras', 'cctv', 'video', 'rtsp', 'onvif', 'nvr'],
  ['alert', 'alerts', 'alarm', 'alarms', 'rule', 'rules', 'notification', 'notify', 'threshold'],
  ['map', '3d', 'site map', 'marker', 'model', 'place', 'placed'],
  ['pump', 'pumps'],
  ['weather', 'rain', 'wind', 'temperature', 'humidity'],
  ['network', 'router', 'switch', 'radio', 'modem', 'access point', 'snmp', 'ping', 'tr-069', 'cwmp', 'acs'],
  ['form', 'forms', 'manual', 'user input', 'checklist', 'inspection'],
  ['driver', 'drivers', 'operator', 'operators', 'fatigue', 'drowsy', 'dms'],
  ['conveyor', 'conveyors', 'belt'],
  ['weighbridge', 'scale', 'weight', 'tonnage'],
  ['database', 'sql', 'db', 'postgres', 'mysql', 'sql server'],
  ['api', 'rest', 'json', 'http', 'webhook'],
  ['erp', 'sap', 'maximo', 'work order', 'maintenance'],
  ['speed', 'velocity', 'km/h', 'kmh'],
  ['payload', 'load', 'tonnes', 'tons'],
];

/** The general groups with the industry's words merged in (a group with the same first word is joined). */
export const SYNONYMS: string[][] = (() => {
  const out = GENERAL_SYNONYMS.map((g) => [...g]);
  for (const g of VOCABULARY.synonyms) {
    const same = out.find((x) => x[0] === g[0]);
    if (same) same.push(...g.filter((w) => !same.includes(w)));
    else out.unshift([...g]);
  }
  return out;
})();

const INTENT_WORDS: Record<Exclude<Intent, null>, string[]> = {
  add: ['integrate', 'integration', 'add', 'connect', 'onboard', 'install', 'hook up', 'attach', 'new', 'set up', 'setup', 'bring in', 'import', 'register', 'link'],
  explain: ['how is', 'how are', 'how does', 'how do', 'what is', 'what are', 'why', 'explain', 'defined', 'definition', 'meaning', 'come from', 'comes from', 'where does', 'where do', 'lineage', 'understand', 'made of', 'source of', 'how we get', 'get the data'],
  show: ['visualize', 'visualise', 'display', 'show on', 'on the map', 'in 3d', 'in vision', 'appear', 'looks', 'look like', 'see on', 'card'],
  alert: ['alert me', 'alert when', 'alarm when', 'notify', 'warn me', 'raise an alert', 'alert on', 'alerts on', 'alerts for'],
  find: ['find', 'where is', 'where are', 'search', 'locate', 'open', 'list', 'show me', 'go to'],
};

const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'for', 'in', 'on', 'into', 'from', 'with', 'and', 'or', 'my', 'our', 'i', 'we', 'it', 'is', 'are', 'do', 'does', 'can', 'please', 'how', 'what', 'where', 'which', 'this', 'that', 'me', 'want', 'need', 'data', 'object', 'objects', 'thing', 'things', 'its', 'their', 'be', 'get', 'about', 'using', 'via', 'by', 'at', 'all', 'some', 'show']);

/** A term and the words that mean the same. */
export interface Term {
  word: string;
  alts: string[];
}

export interface Parsed {
  intent: Intent;
  terms: Term[];
}

const norm = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[+&,/|;:!?()"“”'’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;

/** Read a query: what the person wants (intent) and what about (terms, with their synonyms). */
export function parse(q: string): Parsed {
  let text = norm(q);
  let intent: Intent = null;
  // "how to add / how do I connect" is about adding; the first other intent found wins.
  const order: Exclude<Intent, null>[] = ['add', 'alert', 'show', 'explain', 'find'];
  for (const k of order) {
    for (const w of INTENT_WORDS[k]) {
      if (text.includes(` ${w} `)) {
        intent ??= k;
        text = text.replace(` ${w} `, ' ');
      }
    }
  }
  const terms: Term[] = [];
  // Phrases first (engine data, site map), then single words.
  const phrases = SYNONYMS.flat()
    .filter((w) => w.includes(' '))
    .sort((a, b) => b.length - a.length);
  for (const p of phrases) {
    if (text.includes(` ${p} `)) {
      terms.push(termOf(p));
      text = text.replace(` ${p} `, ' ');
    }
  }
  for (const w of text.split(' ').filter(Boolean)) {
    if (STOP.has(w) || w.length < 2) continue;
    if (terms.some((t) => t.word === w || t.alts.includes(w))) continue;
    terms.push(termOf(w));
  }
  return { intent, terms };
}

function termOf(w: string): Term {
  const g = SYNONYMS.find((x) => x.includes(w)) ?? fuzzyGroup(w);
  return { word: w, alts: g ? g.filter((x) => x !== w) : [] };
}

/** A synonym group for a word with a small typo (trukc → truck). */
function fuzzyGroup(w: string) {
  if (w.length < 4) return undefined;
  return SYNONYMS.find((g) => g.some((x) => !x.includes(' ') && x.length >= 4 && close(w, x)));
}

/** Edit distance at most 1 (2 for long words). */
export function close(a: string, b: string): boolean {
  if (a === b) return true;
  const max = Math.max(a.length, b.length) >= 8 ? 2 : 1;
  if (Math.abs(a.length - b.length) > max) return false;
  // Optimal string alignment: a swapped pair of letters (trukc) counts as one.
  const m: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) m[i][j] = Math.min(m[i][j], m[i - 2][j - 2] + 1);
    }
  return m[a.length][b.length] <= max;
}

/**
 * How well a text matches the terms: per term, its best of an exact word (3),
 * a synonym (2), a word start (1.5) or a near spelling (1). Also how many of
 * the terms matched at all.
 */
export function score(text: string, terms: Term[]): { score: number; matched: number } {
  const hay = norm(text);
  const words = hay.trim().split(' ');
  let total = 0;
  let matched = 0;
  for (const t of terms) {
    let best = 0;
    if (hay.includes(` ${t.word} `)) best = 3;
    else if (t.alts.some((a) => hay.includes(` ${a} `))) best = 2;
    else if (t.word.length >= 3 && words.some((w) => w.startsWith(t.word))) best = 1.5;
    else if (t.word.length >= 4 && words.some((w) => w.length >= 4 && close(w, t.word))) best = 1;
    else if (t.word.length >= 3 && hay.includes(t.word)) best = 0.75;
    if (best) matched++;
    total += best;
  }
  return { score: total, matched };
}

// ───────────────────────── guides ─────────────────────────

interface Guide {
  id: string;
  title: string;
  keywords: string;
  steps: string[];
  icon: string;
  run: Run;
  intents: Intent[];
}

export const GUIDES: Guide[] = [
  {
    id: 'g-add',
    title: 'How to add a new object',
    keywords: 'integrate add connect new object device sensor system source onboard',
    icon: 'plus',
    intents: ['add'],
    steps: ['Click New object at the top (or type what it is here).', 'Pick its kind: six families, with templates.', 'Say how to reach it, check the connection and the data found.', 'Choose its twin type in the Atlas and the values it keeps.', 'Choose how it shows in Vision, then publish.'],
    run: { kind: 'wizard' },
  },
  {
    id: 'g-vehicle',
    title: 'How to connect a vehicle’s GPS and engine data (OBD-II / J1939)',
    keywords: 'vehicle truck car van obd j1939 gps tracker telematics engine fuel fleet',
    icon: 'truck',
    intents: ['add', 'explain'],
    steps: ['Install a tracker on the vehicle’s diagnostics port (OBD-II on cars and light trucks, J1939 on heavy ones).', 'Point the tracker at your MQTT broker (or use the demo feed).', 'Tell the guide which vehicle it is in and its IMEI.', 'Check what each value means, choose the alerts, then publish: the vehicle moves in Vision.'],
    run: { kind: 'dialog', dialog: 'tracker' },
  },
  {
    id: 'g-camera',
    title: 'How to add a camera',
    keywords: 'camera cctv rtsp onvif video stream ptz nvr',
    icon: 'cctv',
    intents: ['add', 'explain'],
    steps: ['Source › Cameras & AI: add the camera.', 'Place it on the site and aim it (its view shows in 3D).', 'Set the stream: RTSP through a site agent, or HLS / MJPEG directly.', 'Optional: connect a video-analytics engine for detections.', 'Publish: the camera shows in Vision’s camera wall.'],
    run: { kind: 'tab', tab: 'cameras' },
  },
  {
    id: 'g-data',
    title: 'How data gets from a device to Vision',
    keywords: 'how data flow get data comes from source pipeline mapping atlas vision lineage understand',
    icon: 'flow',
    intents: ['explain'],
    steps: ['A source (connector) reads the device or system: MQTT, OPC UA, Modbus, an API, a database, a file.', 'A pipeline (mapping) says which twin each record is about and which field goes into which value.', 'The twin type in the Atlas defines the values, their units, thresholds and card.', 'Vision shows each twin in 3D, on its card and in the data browser; rules raise alerts.', 'Flow › Canvas draws all of it; click a twin type, then P, to light its path.'],
    run: { kind: 'tab', tab: 'flow' },
  },
  {
    id: 'g-show',
    title: 'How to show objects in Vision (3D, map, card)',
    keywords: 'show visualize visualise display 3d map place position marker model card layer vision',
    icon: 'eye',
    intents: ['show', 'explain'],
    steps: ['Atlas › Twin types: pick the type, then Show in Vision.', 'Choose its look: a 3D shape, a library model, or not on the site.', 'Choose where it is: placed on the site map, from GPS, or from a position value.', 'Pick the value on its tag, its layer and its card values.', 'Publish: View › Layers in Vision shows or hides it.'],
    run: { kind: 'tab', tab: 'ontology' },
  },
  {
    id: 'g-alert',
    title: 'How to raise an alert',
    keywords: 'alert alarm rule threshold notify warn condition',
    icon: 'bell',
    intents: ['alert', 'explain'],
    steps: ['Intelligence › Alert rules: add a rule on a twin type.', 'Write the condition, e.g. speedKmh > 40, and how long it must last.', 'Set the severity and the message; it can clear itself.', 'Optional: send the alert to a webhook or the ERP (on the canvas, draw a line from the rule).'],
    run: { kind: 'tab', tab: 'rules' },
  },
  {
    id: 'g-plc',
    title: 'How to monitor a PLC (OPC UA or Modbus TCP)',
    keywords: 'plc monitor monitoring health online offline opc ua modbus scada controller',
    icon: 'gauge',
    intents: ['add', 'explain'],
    steps: ['Install a site agent inside the plant network (Source › Site agents).', 'New object › Industrial & field devices › PLC monitoring.', 'Give each PLC’s address (opc.tcp://… or host and unit id).', 'Keep its health on the twin and the “not answering” alert; add tags or registers to read values.'],
    run: { kind: 'wizard', option: 'plc-opcua' },
  },
  {
    id: 'g-publish',
    title: 'How changes reach Vision (draft and publish)',
    keywords: 'publish draft version live rollback change',
    icon: 'check',
    intents: ['explain'],
    steps: ['Every change goes into one draft across all pages.', 'Vision keeps running the published version.', 'Publish reviews the changes and their checks, then makes a new version live.', 'History rolls back to any earlier version.'],
    run: { kind: 'dialog', dialog: 'publish' },
  },
  {
    id: 'g-agent',
    title: 'How to reach devices inside the site network (site agents)',
    keywords: 'agent site network plc opc modbus database onsite on-premise relay install docker',
    icon: 'server',
    intents: ['add', 'explain'],
    steps: ['Source › Site agents: add an agent and copy its install command.', 'Run it with Docker on a machine in the site network; it only dials out.', 'Approve its pairing; sources can then run on it.'],
    run: { kind: 'tab', tab: 'agents' },
  },
];

// ───────────────────────── the search ─────────────────────────

export interface SearchContext {
  /** Object ids per twin type: the running twin's and those the definitions name. */
  ids?: Record<string, string[]>;
  /** "type/id" → its state in words ("Live", "Waiting for data"). */
  states?: Record<string, string>;
  /** The running twin's latest report (only while it is live): values now, where things are. */
  report?: RuntimeReport | null;
  /** For "3 s ago" (tests pass a fixed time). */
  now?: number;
}

export function search(def: PackageDef, q: string, ctx: SearchContext = {}): SearchOutcome {
  const { intent, terms } = parse(q);
  const out: SearchOutcome = { intent, understood: understood(intent, terms), do: [], answers: [], found: [], guides: [], objects: [] };
  if (!terms.length && !intent) return out;

  // Objects named by their id ("EX-01 heading", "where is HT-04").
  const named: { type: string; id: string }[] = [];
  for (const [type, ids] of Object.entries(ctx.ids ?? {}))
    for (const id of ids) if (idKey(id).length >= 3 && terms.some((x) => idKey(x.word) === idKey(id))) named.push({ type, id });
  out.objects = named.map((n) => n.id);
  const valueTerms = terms.filter((x) => !named.some((n) => idKey(n.id) === idKey(x.word)));

  // Twin types and how well each matches.
  const types = def.objectTypes
    .filter((t) => t.id !== 'alert')
    .map((t) => ({ t, ...score(`${t.label} ${t.plural} ${t.id.replace(/-/g, ' ')} ${t.category ?? ''} ${t.description ?? ''}`, terms) }))
    .filter((x) => x.matched)
    .sort((a, b) => b.matched - a.matched || b.score - a.score);
  // Only types that match as many words as the best one, and nearly as well.
  const topTypes = types.filter((x) => x.matched === types[0].matched && x.score >= Math.max(1.5, types[0].score * 0.7)).slice(0, 3);
  const topic = terms.map((t) => t.word).join(' ');
  const topicLabel = titleCase(topic);

  // ── do
  if (intent === 'add' || intent === 'alert' || (!intent && terms.length)) {
    const optsAll = OPTIONS.map((o) => ({ o, ...score(`${o.label} ${o.protocol} ${o.about} ${o.keywords.join(' ')}`, terms) }))
      .filter((x) => x.matched)
      .sort((a, b) => b.matched - a.matched || b.score - a.score);
    const opts = optsAll.filter((x) => x.score >= optsAll[0]?.score * 0.6).slice(0, 3);
    for (const { o, score: s, matched } of opts) {
      const forTypes = o.id === 'tracker' ? topTypes.filter((x) => vehicleTypes(def).some((v) => v.id === x.t.id)).map((x) => x.t) : [];
      out.do.push({
        kind: 'do',
        id: `do-${o.id}`,
        title: intent === 'alert' ? `Watch it: ${o.label} (${o.protocol.split(' · ')[0]})` : `${intent === 'add' ? 'Integrate' : 'Add'} ${topicLabel || o.label}${topicLabel && topicLabel.toLowerCase() !== o.label.toLowerCase() ? `: ${o.label}` : ''}${opts.filter((x) => x.o.label === o.label).length > 1 ? ` (${o.protocol.split(' · ')[0]})` : ''}`,
        sub: doSub(o, forTypes),
        icon: o.icon,
        run: o.route.kind === 'guide' ? { kind: 'dialog', dialog: o.route.dialog, ...(forTypes[0] ? { objectType: forTypes[0].id } : {}) } : o.route.kind === 'page' ? { kind: 'tab', tab: o.route.tab } : { kind: 'wizard', name: intent === 'alert' ? undefined : topicLabel, option: o.id },
        score: s + matched * 2 + (intent === 'add' ? 10 : 0) + (o.route.kind === 'planned' ? -3 : 0) + (intent === 'alert' ? -10 : 0),
      });
    }
    if (intent === 'add') out.do.push({ kind: 'do', id: 'do-wizard', title: `Add “${topicLabel || 'a new object'}” with the new-object wizard`, sub: 'Pick its kind yourself: six families, templates, bulk import.', icon: 'plus', run: { kind: 'wizard', name: topicLabel }, score: 5 });
  }
  for (const { t } of topTypes) {
    if (intent === 'show') out.do.push({ kind: 'do', id: `do-show-${t.id}`, title: `Show ${t.plural} in Vision`, sub: `Their look in 3D, where they are, their tag, layer and card${t.display ? ' (already set: change it)' : ''}.`, icon: 'eye', run: { kind: 'display', type: t.id }, score: 20 });
    if (intent === 'alert') out.do.push({ kind: 'do', id: `do-alert-${t.id}`, title: `Add an alert rule on ${t.plural}`, sub: `${def.rules.filter((r) => r.objectType === t.id).length} rule(s) on them now.`, icon: 'bell', run: { kind: 'tab', tab: 'rules' }, score: 20 });
  }

  // ── answers: what a type is, where its data comes from, how it shows
  for (const { t, score: s } of topTypes) out.answers.push(answerFor(def, t, ctx, s + (intent === 'explain' ? 10 : intent === 'find' ? 2 : 0)));
  // Values: "vehicle speed" → Speed of each vehicle type; "EX-01 heading" → that excavator's heading now.
  const plain = valueTerms.map((t) => ({ word: t.word, alts: [] }));
  const candidates = named.length ? named.map((n) => ({ t: def.objectTypes.find((x) => x.id === n.type), id: n.id })).filter((x): x is { t: ObjectTypeDef; id: string } => !!x.t) : def.objectTypes.filter((t) => t.id !== 'alert').map((t) => ({ t, id: undefined as string | undefined }));
  const props = plain.length
    ? candidates
        .flatMap(({ t, id }) => {
          const ts = id ? { score: 3, matched: 1 } : score(`${t.label} ${t.plural} ${t.id.replace(/-/g, ' ')}`, terms);
          return t.properties.map((p) => {
            // A value must be named itself ("speed"), not only through a synonym ("OBD" → fuel).
            const ps = score(`${p.label} ${p.id.replace(/([A-Z])/g, ' $1')}`, plain);
            const own = ps.score >= 1.5 ? ps.matched : 0;
            // A value whose type was not named ranks below the types that were.
            // On the card: the value people see, ahead of a helper value of the same name.
            return { t, p, id, score: ps.score + ts.score * 0.8 - (ts.matched ? 0 : 4) + (p.cardOrder !== undefined ? 0.5 : 0), own, matched: own + ts.matched };
          });
        })
        .filter((x) => x.own > 0 && x.matched >= Math.min(2, terms.length) && (intent !== 'add' || x.matched > 1))
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
    : [];
  for (const x of props) out.answers.push(valueAnswer(def, x.t, x.p, ctx, x.id, x.score + (intent === 'explain' || x.id ? 12 : 3)));
  // "where is HT-04", or just "HT-04": where it is and what it is doing.
  if (!props.length) for (const n of named.slice(0, 2)) out.answers.push(whereAnswer(def, n.type, n.id, ctx, intent === 'find' || intent === 'explain' ? 30 : 14));

  // ── found
  const add = (r: Omit<FoundResult, 'kind' | 'score'>, text: string, bonus = 0) => {
    const s = score(text, terms);
    if (s.matched && s.matched >= Math.ceil(terms.length / 2)) out.found.push({ kind: 'found', ...r, score: s.score + bonus + s.matched });
  };
  for (const t of def.objectTypes) add({ id: `t-${t.id}`, what: 'Asset', title: t.label, sub: `${t.category ?? ''} · ${t.properties.length} values`, icon: t.icon ?? 'cube', run: { kind: 'asset', type: t.id } }, `${t.label} ${t.plural} ${t.id.replace(/-/g, ' ')}`, 1);
  for (const s of def.sources) {
    add({ id: `s-${s.id}`, what: 'Source', title: s.label, sub: s.connector, icon: 'database', run: { kind: 'select', sel: { kind: 'source', id: s.id }, tab: 'sources' } }, `${s.label} ${s.connector} ${s.id}`);
    for (const st of s.streams) add({ id: `st-${s.id}-${st.id}`, what: 'Stream', title: st.label, sub: s.label, icon: 'wave', run: { kind: 'select', sel: { kind: 'stream', source: s.id, id: st.id }, tab: 'sources' } }, `${st.label} ${st.id} ${s.label}`, -0.5);
  }
  for (const r of def.rules) add({ id: `r-${r.id}`, what: 'Alert rule', title: r.label, sub: `${def.objectTypes.find((t) => t.id === r.objectType)?.label ?? r.objectType} · ${r.when}`, icon: 'bell', run: { kind: 'tab', tab: 'rules' } }, `${r.label} ${r.message} ${r.objectType.replace(/-/g, ' ')} alert rule`);
  for (const k of def.kpis) add({ id: `k-${k.id}`, what: 'KPI', title: k.label, sub: k.property, icon: 'gauge', run: { kind: 'select', sel: { kind: 'kpi', id: k.id }, tab: 'ontology' } }, `${k.label} ${k.property}`);
  for (const c of def.cameras ?? []) add({ id: `c-${c.id}`, what: 'Camera', title: c.label, sub: c.id, icon: 'cctv', run: { kind: 'tab', tab: 'cameras' } }, `${c.label} ${c.id} camera`);
  for (const m of def.mappings) add({ id: `m-${m.id}`, what: 'Pipeline', title: m.label ?? `${m.stream} → ${def.objectTypes.find((t) => t.id === m.objectType)?.label ?? m.objectType}`, sub: def.sources.find((s) => s.id === m.source)?.label ?? m.source, icon: 'flow', run: { kind: 'select', sel: { kind: 'pipeline', id: m.id }, tab: 'pipelines' } }, `${m.label ?? ''} ${m.stream} ${m.objectType.replace(/-/g, ' ')} pipeline mapping`, -1);
  // Objects: an id like DT-05 opens it on the Objects page (named in the definitions or running).
  for (const [type, ids] of Object.entries(ctx.ids ?? {})) {
    const t = def.objectTypes.find((x) => x.id === type);
    for (const id of ids) {
      const s = score(`${id} ${id.replace(/-/g, ' ')}`, terms);
      if (s.score >= 3 * terms.length * 0.5 && terms.some((x) => id.toLowerCase().includes(x.word.replace(/\s/g, '')))) out.found.push({ kind: 'found', id: `o-${type}-${id}`, what: 'Object', title: id, sub: `${t?.label ?? type}${ctx.states?.[`${type}/${id}`] ? ` · ${ctx.states[`${type}/${id}`]}` : ''}`, icon: t?.icon ?? 'cube', run: { kind: 'asset', type, object: id }, score: s.score + 6 });
    }
  }

  // ── guides
  for (const g of GUIDES) {
    const s = score(`${g.title} ${g.keywords}`, terms);
    const fits = intent && g.intents.includes(intent);
    if (s.score >= 1.5 || (fits && !terms.length)) out.guides.push({ kind: 'guide', id: g.id, title: g.title, steps: g.steps, icon: g.icon, run: g.run, score: s.score + (fits ? 4 : 0) });
  }

  const by = <T extends { score: number }>(a: T[]) => a.sort((x, y) => y.score - x.score);
  out.do = by(dedupe(out.do)).slice(0, 4);
  out.answers = by(out.answers).slice(0, 4);
  out.found = by(out.found).slice(0, 12);
  out.guides = by(out.guides).slice(0, intent === 'explain' || intent === 'add' ? 3 : 2);
  return out;
}

const idKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const ago = (at: number, now: number) => {
  const sec = Math.max(0, Math.round((now - at) / 1000));
  return sec < 60 ? `${sec} s ago` : sec < 3600 ? `${Math.round(sec / 60)} min ago` : `${Math.round(sec / 3600)} h ago`;
};

/** A value: what it is, its value now, where it comes from and what uses it. For one object when `id` is given. */
function valueAnswer(def: PackageDef, t: ObjectTypeDef, p: PropertyDef, ctx: SearchContext, id: string | undefined, s: number): AnswerResult {
  const a = describeAsset(def, t.id);
  const v = a && [...a.values.readings, ...a.values.calculated, ...a.values.details].find((x) => x.prop.id === p.id);
  const r = ctx.report;
  const now = ctx.now ?? Date.now();
  const w = id ? r?.objects?.[id] : undefined;
  const sample = r?.samples[t.id];
  let value: string;
  if (w) {
    const x = w.props[p.id] ?? w.calc[p.id];
    value = x === undefined ? 'No value yet' : `${fmt(p, x)}${w.propsAt[p.id] ? ` · ${ago(w.propsAt[p.id], now)}` : ''}`;
  } else if (id && r) value = 'Asking the running twin for it: a moment.';
  else if (sample && (!id || sample.id === id)) {
    const x = sample.props[p.id] ?? sample.calc?.[p.id];
    value = x === undefined ? 'No value yet' : `${fmt(p, x)} on ${sample.id}${id ? '' : ' (one of them)'}`;
  } else value = 'Open Vision to see it live.';
  const origins = v?.origins ?? [];
  const uses = [
    ...(v?.onCard ? ['its card in Vision'] : []),
    ...(v?.relation ? [`the link to ${v.relation.toLabel}`] : []),
    ...(v?.feeds.length ? [`worked into ${v.feeds.map((f) => f.label).join(', ')}`] : []),
    ...(v?.rules ?? []).map((x) => `rule “${x.label}”`),
    ...(v?.kpis ?? []).map((x) => `KPI ${x.label}`),
  ];
  const stream = origins.find((o) => o.kind === 'stream');
  const shown = id ?? sample?.id;
  return {
    kind: 'answer',
    id: `prop-${t.id}-${p.id}${id ? `-${id}` : ''}`,
    title: `${p.label} of ${id ?? t.label}`,
    icon: 'layers',
    lines: [
      { label: id ? 'Now' : 'Now, e.g.', text: value },
      { label: 'What it is', text: `${p.type}${p.unit ? ` in ${p.unit}` : ''}${p.description ? `: ${p.description}` : ''}${p.thresholds ? ` · warn ${p.thresholds.direction === 'below' ? '<' : '>'} ${p.thresholds.warn}, alarm ${p.thresholds.direction === 'below' ? '<' : '>'} ${p.thresholds.alarm}` : ''}` },
      {
        label: 'Comes from',
        text: origins.length
          ? origins
              .slice(0, 3)
              .map((o) => `${o.text}${o.rate ? ` · ${o.rate}` : ''}${o.kind === 'stream' && o.from ? `, field ${o.from}` : ''}`)
              .join('; ')
          : 'Nothing writes it yet: no pipeline brings it, and it is not calculated.',
      },
      { label: 'Used by', text: uses.length ? uses.join(', ') : 'Nothing yet: not on the card, in a rule or a KPI.' },
    ],
    links: [
      { label: 'Open it on the asset page', run: { kind: 'asset', type: t.id, ...(id ? { object: id } : {}), value: p.id } },
      ...(shown && r ? [{ label: `See ${shown} in Vision`, run: { kind: 'console', object: shown } } as Link] : []),
      ...(stream?.mapping ? [{ label: 'How it is read', run: { kind: 'select', sel: { kind: 'pipeline', id: stream.mapping }, tab: 'pipelines' } } as Link] : []),
      { label: 'Edit the value', run: { kind: 'select', sel: { kind: 'property', type: t.id, id: p.id }, tab: 'ontology' } },
    ],
    score: s,
  };
}

/** Where an object is now: its area, its stage of the operation, its position and what it is doing. */
function whereAnswer(def: PackageDef, type: string, id: string, ctx: SearchContext, s: number): AnswerResult {
  const t = def.objectTypes.find((x) => x.id === type);
  const r = ctx.report;
  const g = r?.glance?.[type]?.[id];
  const w = r?.objects?.[id];
  const reg = def.objects?.find((o) => o.id === id);
  const ops = r ? describeOperations(def, r) : null;
  const si = ops ? ops.stages.findIndex((st) => st.members.some((m) => m.ids?.includes(id))) : -1;
  const lat = w?.props.lat;
  const lon = w?.props.lon;
  const pos = w?.props.position;
  const zone = g?.zone ?? (w?.props.zone as string | undefined) ?? (reg?.attributes?.zone as string | undefined);
  const lines = [
    { label: 'Kind', text: t?.label ?? type },
    { label: 'Area', text: zone ?? (r ? 'Not reported' : 'Open Vision to see where it is now.') },
    ...(si >= 0 ? [{ label: 'In the operation', text: `Stage ${si + 1}: ${ops!.stages[si].label}` }] : []),
    ...(typeof lat === 'number' && typeof lon === 'number'
      ? [{ label: 'Position', text: `${lat.toFixed(6)}, ${lon.toFixed(6)}${w?.propsAt.lat ? ` · ${ago(w.propsAt.lat, ctx.now ?? Date.now())}` : ''}` }]
      : Array.isArray(pos)
        ? [{ label: 'Position', text: `${(pos as number[]).map((x) => Math.round(x)).join(', ')} m on the site grid` }]
        : r && !w
          ? [{ label: 'Position', text: 'Asking the running twin for it: a moment.' }]
          : []),
    ...(g?.status || g?.why ? [{ label: 'Doing', text: [g.status, g.why].filter(Boolean).join(' · ') }] : []),
  ];
  return {
    kind: 'answer',
    id: `where-${id}`,
    title: `Where ${id} is`,
    icon: t?.icon ?? 'target',
    lines,
    links: [
      { label: 'Open its asset page', run: { kind: 'asset', type, object: id } },
      { label: 'See it in Vision', run: { kind: 'console', object: id } },
      ...(si >= 0 ? [{ label: 'Operations', run: { kind: 'tab', tab: 'operations' } } as Link] : []),
    ],
    score: s,
  };
}

const dedupe = <T extends { id: string }>(a: T[]) => a.filter((x, i) => a.findIndex((y) => y.id === x.id) === i);

function doSub(o: Option, forTypes: ObjectTypeDef[]): string {
  const fam = familyOf(o.family).label;
  if (o.route.kind === 'planned') return `${fam} › ${o.label} · ${o.protocol}. Comes later; shows what to have ready.`;
  if (o.route.kind === 'guide') return `Guided: ${o.about}${forTypes.length ? ` For ${forTypes.map((t) => t.plural).join(' or ')}.` : ''}`;
  if (o.route.kind === 'page') return `${fam} › ${o.label} · ${o.protocol}: on the Cameras page.`;
  return `${fam} › ${o.label} · ${o.protocol}${o.template && !o.protocol.includes('template') ? ' · template' : ''}`;
}

/** Everything about a twin type in a few lines: what it is, its data, how it shows, its alerts. */
function answerFor(def: PackageDef, t: ObjectTypeDef, ctx: SearchContext, s: number): AnswerResult {
  const feeds = feedsOf(def, t.id);
  // One feed per pipeline here: count each pipeline's values and name its source and stream.
  const bySource = new Map<string, number>();
  for (const f of feeds) {
    const src = def.sources.find((x) => x.id === f.mapping.source);
    const k = `${src?.label ?? f.mapping.source} › ${src?.streams.find((x) => x.id === f.mapping.stream)?.label ?? f.mapping.stream}`;
    bySource.set(k, (bySource.get(k) ?? 0) + f.mapping.fields.length);
  }
  const rules = def.rules.filter((r) => r.objectType === t.id || t.interfaces?.includes(r.objectType));
  const card = t.properties.filter((p) => p.cardOrder !== undefined).sort((a, b) => a.cardOrder! - b.cardOrder!);
  const ids = ctx.ids?.[t.id] ?? [];
  const r = t.render3d;
  const look = t.display
    ? `${r?.kind === 'model' ? 'Drawn as a library model' : r?.kind === 'marker' ? `Drawn as a ${r.shape ?? 'pin'}` : 'Not on the 3D site'} ${t.display.position.from === 'fixed' ? `at a fixed place (${(def.site?.pins ?? []).filter((p) => p.type === t.id).length} placed)` : 'moving with its data'}${t.display.layer ? `, layer ${t.display.layer}` : ''}`
    : r?.kind === 'builtin'
      ? `Drawn as the built-in 3D model “${r.ref}”`
      : r?.kind === 'model'
        ? 'Drawn as a library model'
        : 'Not on the 3D site (card and data browser only)';
  return {
    kind: 'answer',
    id: `type-${t.id}`,
    title: `${t.label}: how it is defined and fed`,
    icon: t.icon && ['truck', 'plant', 'cctv', 'wave', 'gauge', 'port'].includes(t.icon) ? t.icon : 'cube',
    lines: [
      { label: 'Defined', text: `A twin type in ${t.category ?? 'the Atlas'} with ${t.properties.length} values: ${t.properties.slice(0, 6).map((p) => p.label).join(', ')}${t.properties.length > 6 ? '…' : '.'}${t.interfaces?.length ? ` Also ${t.interfaces.map((i) => def.interfaces.find((x) => x.id === i)?.label ?? i).join(', ')}.` : ''}` },
      { label: 'Data from', text: bySource.size ? [...bySource].map(([k, n]) => `${k} (${n} value${n === 1 ? '' : 's'})`).join('; ') : 'No source feeds it yet.' },
      { label: 'In Vision', text: `${look}. Card: ${card.length ? card.slice(0, 5).map((p) => p.label).join(', ') : 'no values chosen'}.` },
      { label: 'Alerts', text: rules.length ? rules.map((x) => x.label).join('; ') : 'No alert rule.' },
      ...(ids.length ? [{ label: 'Objects', text: `${ids.length}: ${ids.slice(0, 6).join(', ')}${ids.length > 6 ? '…' : ''}` }] : []),
    ],
    links: [
      { label: 'Open in the Atlas', run: { kind: 'select', sel: { kind: 'type', id: t.id }, tab: 'ontology' } },
      { label: 'Show in Vision', run: { kind: 'display', type: t.id } },
      ...(feeds[0] ? [{ label: 'Its pipelines', run: { kind: 'select', sel: { kind: 'pipeline', id: feeds[0].mapping.id }, tab: 'pipelines' } } as Link] : []),
      ...(ids.length ? [{ label: `Its objects (${ids.length})`, run: { kind: 'object', id: ids[0] } } as Link] : []),
    ],
    score: s,
  };
}

function understood(intent: Intent, terms: Term[]): string[] {
  const words: Record<Exclude<Intent, null>, string> = { add: 'add or connect', explain: 'explain', find: 'find', show: 'show in Vision', alert: 'alert' };
  return [...(intent ? [words[intent]] : []), ...terms.map((t) => t.word)];
}

const titleCase = (s: string) => s.replace(/\b(obd|gps|plc|api|sql|erp|cctv|j1939|opc ua|tr-069|snmp|ip)\b/gi, (m) => m.toUpperCase()).replace(/^\w/, (c) => c.toUpperCase());

/** Examples shown before anything is typed. */
export const EXAMPLES = [...VOCABULARY.examples, 'show pumps on the map', 'alert when a PLC is offline', 'connect a camera', 'weather station'];
