import { useEffect } from 'react';
import type { KitDef, ObjectTypeDef, PackageDef, PropertyDef } from '@platform/contracts';
import { attributeState, KIND_LABELS, propertyKind, Relations, watchObjects } from '@platform/runtime';
import { sampleText } from '../components/common';
import { KindTables, PartsTree, ReadyBox } from '../components/ObjectTables';
import { readyLine, suggestId } from '../lib/register';
import { isLive, useStudio, WORKSPACE } from '../state/studio';

/**
 * The new object in the wizard as tables: its attributes to fill in
 * (required ones hold the next step), the telemetry this connection feeds
 * (with a sample), its calculated values, and a kit of parts when one fits.
 */

export interface KitChoice {
  on: boolean;
  /** Per slot: its id, the value of its identifier, and whether it is left out. */
  ids: Record<string, string>;
  idents: Record<string, string>;
  off: Record<string, boolean>;
}

export const emptyKit = (): KitChoice => ({ on: false, ids: {}, idents: {}, off: {} });

/** The first identifier attribute of a type (IMEI, serial, MAC…). */
export const identOf = (def: PackageDef, type: string): PropertyDef | undefined => def.objectTypes.find((t) => t.id === type)?.properties.find((p) => p.identifier);

/** Kit parts kept, each with its id and identifier value. */
export function kitParts(def: PackageDef, kit: KitDef, host: string, c: KitChoice) {
  return kit.parts
    .filter((p) => p.required || !c.off[p.slot])
    .map((p) => {
      const ident = identOf(def, p.type);
      const v = (c.idents[p.slot] ?? '').trim();
      return { part: p, id: (c.ids[p.slot] ?? suggestId(host, p.slot)).trim(), ident, value: v };
    });
}

/** Required attributes not filled in, and kit problems: what holds "Next". */
export function sheetProblems(def: PackageDef, t: ObjectTypeDef | undefined, attrs: Record<string, string>, kit: KitDef | undefined, c: KitChoice, host: string): string[] {
  const out: string[] = [];
  for (const p of t?.properties ?? []) if (propertyKind(p) === 'attribute' && attributeState(p, attrs[p.id]?.trim()) === 'missing') out.push(p.label);
  const missing = out.length ? [`Fill in ${out.join(', ')}`] : [];
  if (kit && c.on) {
    const parts = kitParts(def, kit, host, c);
    const ids = parts.map((x) => x.id.toLowerCase());
    if (parts.some((x) => !x.id)) missing.push('Give every part an id');
    else if (new Set(ids).size !== ids.length || ids.includes(host.toLowerCase())) missing.push('Two parts share an id');
    else if (parts.some((x) => (def.objects ?? []).some((o) => o.id.toLowerCase() === x.id.toLowerCase()))) missing.push('A part id is already in the register');
  }
  return missing;
}

export function ObjectSheet(p: {
  def: PackageDef;
  type: ObjectTypeDef;
  objectId: string;
  attrs: Record<string, string>;
  setAttr: (id: string, v: string) => void;
  fed: Set<string>;
  samples: Record<string, unknown>;
  kits: KitDef[];
  kit: KitChoice;
  setKit: (k: KitChoice) => void;
}) {
  const { type: t, attrs, fed } = p;
  const by = (k: 'attribute' | 'telemetry' | 'calculated') => t.properties.filter((x) => propertyKind(x) === k);
  const attrsList = by('attribute');
  const tel = by('telemetry');
  const calc = by('calculated');
  const kit = p.kits[0];
  const head = 'border-b border-ink-700 text-left text-[10.5px] uppercase tracking-[0.1em] text-ink-400';
  return (
    <div className="mt-5 space-y-4">
      <h4 className="text-[12.5px] font-semibold text-ink-100">
        {p.objectId} in the register <span className="font-normal text-ink-400">· what it is, what it measures, what is worked out</span>
      </h4>
      <section>
        <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">{KIND_LABELS.attribute}</div>
        {attrsList.length ? (
          <table className="w-full text-[12px]" aria-label="Attributes of the new object">
            <tbody>
              {attrsList.map((a) => {
                const st = attributeState(a, attrs[a.id]?.trim());
                return (
                  <tr key={a.id} className="border-b border-ink-800">
                    <td className="w-[34%] py-1 text-ink-300">
                      {a.label}
                      {a.identifier && <span className="ml-1 text-[10.5px] text-cctv">ID</span>}
                    </td>
                    <td className="py-1">
                      <input className="field field-sm" aria-label={a.label} value={attrs[a.id] ?? ''} placeholder={a.optional ? 'optional' : 'required'} onChange={(e) => p.setAttr(a.id, e.target.value)} />
                    </td>
                    <td className={`w-[80px] py-1 text-right text-[11.5px] ${st === 'missing' ? 'text-warn' : st === 'set' ? 'text-ok' : 'text-ink-500'}`}>{st}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="text-[12px] text-ink-500">This twin type has no fixed details. Add some later on its twin type (Atlas › Twin types).</p>
        )}
      </section>
      <section>
        <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">
          {KIND_LABELS.telemetry} <span className="font-normal normal-case tracking-normal text-ink-400">{tel.filter((x) => fed.has(x.id)).length} fed by this connection</span>
        </div>
        <table className="w-full text-[12px]" aria-label="Telemetry of the new object">
          <thead>
            <tr className={head}>
              <th className="py-1.5 font-medium">Reading</th>
              <th className="font-medium">Fed by</th>
              <th className="text-right font-medium">Sample</th>
            </tr>
          </thead>
          <tbody>
            {tel.filter((x) => fed.has(x.id)).map((x) => (
              <tr key={x.id} className="border-b border-ink-800">
                <td className="py-1">{x.label}</td>
                <td className="text-ink-400">this connection</td>
                <td className="tabular text-right font-mono text-[11px]">{fed.has(x.id) && p.samples[x.id] !== undefined ? `${sampleText(p.samples[x.id])}${x.unit ? ` ${x.unit}` : ''}` : '—'}</td>
              </tr>
            ))}
            {tel.some((x) => !fed.has(x.id)) && (
              <tr>
                <td colSpan={3} className="py-1.5 text-[11.5px] text-ink-400" title={tel.filter((x) => !fed.has(x.id)).map((x) => x.label).join(', ')}>
                  {tel.filter((x) => !fed.has(x.id)).length} other reading(s) of {t.label} come from other connections or not yet: {tel.filter((x) => !fed.has(x.id)).slice(0, 5).map((x) => x.label).join(', ')}
                  {tel.filter((x) => !fed.has(x.id)).length > 5 ? '…' : ''}
                </td>
              </tr>
            )}
            {!tel.length && (
              <tr>
                <td colSpan={3} className="py-1 text-ink-500">
                  None.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
      {calc.length > 0 && (
        <section>
          <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-500">{KIND_LABELS.calculated}</div>
          <p className="text-[12px] text-ink-300">{calc.map((x) => x.label).join(', ')}: worked out by the twin once the readings arrive.</p>
        </section>
      )}
      {kit && (
        <section className="rounded-lg border border-ink-700 px-3 py-2.5">
          <label className="flex items-center gap-2 text-[12.5px] font-medium">
            <input type="checkbox" className="accent-amber" checked={p.kit.on} onChange={(e) => p.setKit({ ...p.kit, on: e.target.checked })} />
            Fit the {kit.label.toLowerCase()}
            <span className="font-normal text-ink-400">· {kit.parts.map((x) => x.label).join(', ')}</span>
          </label>
          {p.kit.on && (
            <>
              <table className="mt-2 w-full text-[12px]" aria-label="Parts to register">
                <thead>
                  <tr className={head}>
                    <th className="w-[22px]" />
                    <th className="py-1.5 font-medium">Part</th>
                    <th className="font-medium">Id</th>
                    <th className="font-medium">Identifier</th>
                  </tr>
                </thead>
                <tbody>
                  {kit.parts.map((x) => {
                    const on = x.required || !p.kit.off[x.slot];
                    const ident = identOf(p.def, x.type);
                    return (
                      <tr key={x.slot} className="border-b border-ink-800">
                        <td>
                          <input type="checkbox" aria-label={`Include the ${x.label}`} checked={on} disabled={x.required} onChange={(e) => p.setKit({ ...p.kit, off: { ...p.kit.off, [x.slot]: !e.target.checked } })} />
                        </td>
                        <td className={`py-1 ${on ? '' : 'text-ink-500'}`}>{x.label}</td>
                        <td className="py-1 pr-2">
                          <input className="field field-sm" aria-label={`Id of the ${x.label}`} disabled={!on} value={on ? (p.kit.ids[x.slot] ?? suggestId(p.objectId, x.slot)) : ''} onChange={(e) => p.setKit({ ...p.kit, ids: { ...p.kit.ids, [x.slot]: e.target.value } })} />
                        </td>
                        <td className="py-1">
                          {ident ? (
                            <input className="field field-sm" aria-label={`${ident.label} of the ${x.label}`} disabled={!on} placeholder={`${ident.label}, if you have it`} value={p.kit.idents[x.slot] ?? ''} onChange={(e) => p.setKit({ ...p.kit, idents: { ...p.kit.idents, [x.slot]: e.target.value } })} />
                          ) : (
                            <span className="text-[11px] text-ink-500">none needed</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-1.5 text-[11px] leading-relaxed text-ink-400">
                Each part lands its data by its identifier, from whatever connection sends it (the router’s own feed, the maker’s cloud): no setting per feed. Readings about {p.objectId} (position, fuel, engine hours) go on {p.objectId}, noting the part that measured them.
              </p>
            </>
          )}
        </section>
      )}
    </div>
  );
}

/** After publishing: the object's readiness and tables, turning live. */
export function LiveTables({ id, typeId }: { id: string; typeId: string }) {
  const def = useStudio((s) => s.published.definition);
  const report = useStudio((s) => s.report);
  const live = isLive(report);
  const rel = new Relations(def);
  const parts = rel.parts(id);
  const key = [id, ...parts].join('|');
  useEffect(() => {
    const ids = key.split('|');
    watchObjects(WORKSPACE, ids);
    const t = setInterval(() => watchObjects(WORKSPACE, ids), 120_000);
    return () => clearInterval(t);
  }, [key]);
  const t = def.objectTypes.find((x) => x.id === typeId);
  if (!t) return null;
  const now = Date.now();
  return (
    <div className="mt-4 text-left">
      <ReadyBox ready={readyLine(def, t, id, live ? report?.objects : undefined, rel, live, now)} />
      <KindTables def={def} t={t} id={id} w={live ? report?.objects?.[id] : undefined} live={live} now={now} editable={false} />
      <PartsTree rel={rel} id={id} objects={live ? report?.objects : undefined} live={live} typeLabel={(x) => def.objectTypes.find((y) => y.id === x)?.label ?? x} />
    </div>
  );
}
