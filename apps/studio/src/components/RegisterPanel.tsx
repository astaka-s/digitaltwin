import { useState } from 'react';
import { Icon } from '@platform/ui';
import { Button } from './common';
import { idTaken, kitsFor, putObject, registered, registerWithKit, suggestId } from '../lib/register';
import { useStudio, useWorking } from '../state/studio';

/**
 * Register an object: its type, id and name, and optionally a kit, whose
 * parts (each with its own id) and relations come with it. Also fits a kit
 * to an object already there (`fixed`).
 */
export function RegisterPanel({ initialType, fixed, onClose }: { initialType?: string; fixed?: { id: string; type: string }; onClose: () => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const notify = useStudio((s) => s.notify);
  const openObject = useStudio((s) => s.openObject);
  const types = [...def.objectTypes].filter((t) => t.id !== 'site' && t.id !== 'alert').sort((a, b) => a.label.localeCompare(b.label));
  const [type, setType] = useState(fixed?.type ?? initialType ?? types.find((t) => kitsFor(def, t.id).length)?.id ?? types[0]?.id ?? '');
  const [id, setId] = useState(fixed?.id ?? '');
  const [name, setName] = useState(fixed ? (registered(def, fixed.id)?.name ?? '') : '');
  const kits = kitsFor(def, type);
  const [kitId, setKitId] = useState<string>(kits[0]?.id ?? '');
  const kit = kits.find((k) => k.id === kitId);
  const [ids, setIds] = useState<Record<string, string>>({});
  const [off, setOff] = useState<Record<string, boolean>>({});
  const host = id.trim();
  const partId = (slot: string) => ids[slot] ?? (host ? suggestId(host, slot) : '');
  const used = kit ? kit.parts.filter((p) => p.required || !off[p.slot]) : [];
  const partIds = used.map((p) => partId(p.slot).trim());

  const problems: string[] = [];
  if (!host) problems.push('Give it an id.');
  else if (!fixed && idTaken(def, host)) problems.push(`${host} is already in the register: open it to change it or fit a kit.`);
  if (kit) {
    for (const p of used) if (!partId(p.slot).trim()) problems.push(`Give the ${p.label.toLowerCase()} an id.`);
    const dup = partIds.find((x, i) => x && (partIds.indexOf(x) !== i || x.toLowerCase() === host.toLowerCase()));
    if (dup) problems.push(`${dup} is used twice.`);
    const taken = partIds.find((x) => x && idTaken(def, x));
    if (taken) problems.push(`${taken} is already in the register.`);
  }

  const save = () => {
    edit((d) => {
      if (kit)
        registerWithKit(
          d,
          kit,
          { id: host, type, name: name.trim() || undefined },
          Object.fromEntries(used.map((p) => [p.slot, { id: partId(p.slot).trim() }])),
        );
      else putObject(d, { id: host, type, ...(name.trim() ? { name: name.trim() } : {}) });
    });
    notify(kit ? `${host} registered with ${used.length} parts in the draft. Fill in their details, then publish.` : `${host} registered in the draft. Fill in its details, then publish.`);
    openObject(host);
    onClose();
  };

  return (
    <div className="p-4" role="form" aria-label={fixed ? `Fit a kit to ${fixed.id}` : 'Register an object'}>
      <div className="flex items-center gap-2">
        <h3 className="text-[15px] font-semibold">{fixed ? `Fit a kit to ${fixed.id}` : 'Register an object'}</h3>
        <button className="ml-auto text-ink-400 hover:text-ink-100" aria-label="Close" onClick={onClose}>
          <Icon name="close" className="h-3.5 w-3.5" />
        </button>
      </div>
      <p className="mt-1 text-[12px] text-ink-400">
        {fixed ? 'Its parts come with their relations already set. Each part needs only its id.' : 'Name the object and its fixed details here; a source feeds its readings. With a kit, its parts and their relations come too.'}
      </p>

      {!fixed && (
        <div className="mt-3 space-y-2 text-[12px]">
          <label className="block">
            <span className="mb-0.5 block text-ink-400">Twin type</span>
            <select
              className="field"
              value={type}
              onChange={(e) => {
                setType(e.target.value);
                setKitId(kitsFor(def, e.target.value)[0]?.id ?? '');
              }}
            >
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                  {kitsFor(def, t.id).length ? ' (has a kit)' : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <label className="block flex-1">
              <span className="mb-0.5 block text-ink-400">Id</span>
              <input className="field" placeholder="e.g. HT-21" value={id} onChange={(e) => setId(e.target.value)} />
            </label>
            <label className="block flex-1">
              <span className="mb-0.5 block text-ink-400">Name</span>
              <input className="field" placeholder="optional" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          </div>
        </div>
      )}

      {kits.length > 0 && (
        <div className="mt-3 text-[12px]">
          <label className="block">
            <span className="mb-0.5 block text-ink-400">Kit</span>
            <select className="field" value={kitId} onChange={(e) => setKitId(e.target.value)} aria-label="Kit">
              {!fixed && <option value="">No kit: the object alone</option>}
              {kits.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          {kit && (
            <>
              {kit.description && <p className="mt-1 text-[11.5px] text-ink-400">{kit.description}</p>}
              <table className="mt-2 w-full" aria-label="Parts of the kit">
                <tbody>
                  {kit.parts.map((p) => {
                    const on = p.required || !off[p.slot];
                    return (
                      <tr key={p.slot} className="border-t border-ink-800/70">
                        <td className="w-[22px] py-1">
                          <input type="checkbox" aria-label={`Include the ${p.label}`} checked={on} disabled={p.required} title={p.required ? 'Every kit has one' : undefined} onChange={(e) => setOff({ ...off, [p.slot]: !e.target.checked })} />
                        </td>
                        <td className={`py-1 pr-2 ${on ? '' : 'text-ink-500'}`}>{p.label}</td>
                        <td className="w-[55%] py-1">
                          <input className="field field-sm" aria-label={`Id of the ${p.label}`} disabled={!on} value={on ? partId(p.slot) : ''} placeholder="id" onChange={(e) => setIds({ ...ids, [p.slot]: e.target.value })} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="mt-1.5 text-[11px] text-ink-400">Ids are suggested from the host's; use the device's own (serial, asset tag) if you have it. Identifiers like the IMEI go in each part's attributes.</p>
            </>
          )}
        </div>
      )}

      {problems.length > 0 && host && (
        <ul className="mt-3 list-disc space-y-0.5 pl-4 text-[11.5px] text-warn">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex gap-1.5">
        <Button kind="primary" icon="check" disabled={problems.length > 0} onClick={save}>
          {kit ? `Register with ${used.length} parts` : 'Register'}
        </Button>
        <Button kind="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
