import { useRef, useState } from 'react';
import type { ConnectorManifest } from '@platform/contracts';
import { isSecretRef } from '@platform/contracts';
import { Icon } from '@platform/ui';
import { files, secrets } from '../lib/sources';
import { NumIn } from './fields';
import { useWorking } from '../state/studio';

/**
 * A settings form generated from a connector's JSON Schema, so a new connector
 * needs no new screen. Supports text, numbers, choices, long text, secrets
 * (kept in the secret store, referenced from the settings), file uploads and
 * fields shown only for some choices.
 */
interface FieldSchema {
  type?: string;
  title?: string;
  description?: string;
  enum?: string[];
  'x-labels'?: string[];
  format?: string;
  default?: unknown;
  minimum?: number;
  'x-when'?: Record<string, unknown>;
  'x-advanced'?: boolean;
  'x-multiline'?: boolean;
}

export function SchemaForm({
  manifest,
  value,
  onChange,
  secretPrefix,
  onAgent,
}: {
  manifest: ConnectorManifest;
  value: Record<string, unknown>;
  onChange: (v: Record<string, unknown>) => void;
  /** Secrets are stored as `${secretPrefix}.${field}`. */
  secretPrefix: string;
  /** Runs on an on-site agent: secrets are set there, not in this browser. */
  onAgent?: boolean;
}) {
  const props = (manifest.settingsSchema.properties ?? {}) as Record<string, FieldSchema>;
  const required = new Set((manifest.settingsSchema.required ?? []) as string[]);
  const [more, setMore] = useState(false);
  const visible = Object.entries(props).filter(([, f]) => !f['x-when'] || Object.entries(f['x-when']).every(([k, v]) => (Array.isArray(v) ? v.includes(value[k] ?? props[k]?.default) : (value[k] ?? props[k]?.default) === v)));
  const main = visible.filter(([, f]) => !f['x-advanced']);
  const advanced = visible.filter(([, f]) => f['x-advanced']);
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });

  const field = ([k, f]: [string, FieldSchema]) => (
    <label key={k} className="block">
      <span className="mb-1 flex items-center gap-1 text-[11.5px] text-ink-200">
        {f.title ?? k}
        {required.has(k) && <span className="text-amber">*</span>}
      </span>
      <Input k={k} f={f} value={value[k]} set={(v) => set(k, v)} secretName={`${secretPrefix}.${k}`} onAgent={onAgent} />
      {f.description && <span className="mt-1 block text-[11px] leading-snug text-ink-400">{f.description}</span>}
    </label>
  );

  return (
    <div className="space-y-3">
      {main.map(field)}
      {advanced.length > 0 && (
        <div>
          <button type="button" onClick={() => setMore((x) => !x)} className="flex items-center gap-1 text-[11.5px] text-ink-300 hover:text-ink-100">
            <Icon name="chevron" className={`h-3 w-3 transition ${more ? '' : '-rotate-90'}`} />
            More settings
          </button>
          {more && <div className="mt-2 space-y-3 border-l border-ink-700 pl-3">{advanced.map(field)}</div>}
        </div>
      )}
    </div>
  );
}

/** The variable an agent reads a secret from (besides /data/secrets.json). */
export const agentSecretVar = (name: string) => `TWIN_SECRET_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;

function Input({ k, f, value, set, secretName, onAgent }: { k: string; f: FieldSchema; value: unknown; set: (v: unknown) => void; secretName: string; onAgent?: boolean }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState('');
  if (f.format === 'secret' && onAgent) {
    const name = isSecretRef(value) ? value.secret : secretName;
    return (
      <div className="rounded-md border border-ink-700 bg-ink-900/60 px-2.5 py-2 text-[11.5px]">
        <label className="flex items-center gap-1.5 text-ink-200">
          <input type="checkbox" checked={isSecretRef(value)} onChange={(e) => set(e.target.checked ? { secret: secretName } : undefined)} /> Needed
        </label>
        {isSecretRef(value) && (
          <p className="mt-1 leading-relaxed text-ink-400">
            Set it on the agent, never here: <span className="font-mono text-ink-200">"{name}"</span> in <span className="font-mono">/data/secrets.json</span>, or the variable <span className="font-mono text-ink-200">{agentSecretVar(name)}</span>.
          </p>
        )}
      </div>
    );
  }
  if (f.format === 'secret') {
    const stored = isSecretRef(value) && secrets.get(value.secret) !== undefined;
    return (
      <div className="flex items-center gap-2">
        <input
          aria-label={f.title ?? k}
          type="password"
          autoComplete="new-password"
          className="field"
          placeholder={stored ? '•••••••• saved in this browser (type to replace)' : 'Not saved in the definitions'}
          onChange={(e) => {
            const v = e.target.value;
            if (v) {
              secrets.set(secretName, v);
              set({ secret: secretName });
            } else {
              secrets.remove(secretName);
              set(undefined);
            }
          }}
        />
        {stored && <Icon name="check" className="h-4 w-4 shrink-0 text-ok" />}
      </div>
    );
  }
  if (f.format === 'file') {
    const meta = typeof value === 'string' ? files.meta(value) : undefined;
    return (
      <div>
        <input
          ref={fileInput}
          type="file"
          accept=".csv,.tsv,.txt,.json"
          className="hidden"
          aria-label={f.title ?? k}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (file.size > 4_000_000) return setErr('The browser demo keeps files up to 4 MB. Larger files go through the server runtime.');
            setErr('');
            const id = `f-${Date.now().toString(36)}`;
            try {
              files.put(id, await file.text(), { name: file.name, size: file.size, uploadedAt: Date.now() });
              set(id);
            } catch {
              setErr('Could not store the file in this browser (storage full).');
            }
          }}
        />
        <button type="button" onClick={() => fileInput.current?.click()} className="flex w-full items-center gap-2 rounded-md border border-dashed border-ink-600 bg-ink-900 px-3 py-2 text-left text-[12px] hover:border-ink-500">
          <Icon name="plus" className="h-4 w-4 text-ink-400" />
          {meta ? (
            <span>
              {meta.name} <span className="text-ink-400">· {(meta.size / 1024).toFixed(1)} KB · choose another</span>
            </span>
          ) : (
            <span className="text-ink-300">Choose a CSV or JSON file</span>
          )}
        </button>
        {err && <span className="mt-1 block text-[11px] text-alarm">{err}</span>}
      </div>
    );
  }
  if (f.format === 'erp-system') return <ErpSystemSelect k={k} f={f} value={value} set={set} />;
  if (f.enum) {
    return (
      <select aria-label={f.title ?? k} className="field" value={String(value ?? f.default ?? '')} onChange={(e) => set(e.target.value)}>
        {f.enum.map((o, i) => (
          <option key={o} value={o}>
            {f['x-labels']?.[i] ?? o}
          </option>
        ))}
      </select>
    );
  }
  if (f.type === 'number' || f.type === 'integer') {
    return <NumIn label={f.title ?? k} className="!px-2 !py-1 !text-[12px]" value={typeof value === 'number' ? value : undefined} placeholder={f.default !== undefined ? String(f.default) : ''} onChange={(v) => set(v)} />;
  }
  if (f.type === 'boolean') {
    return <input aria-label={f.title ?? k} type="checkbox" checked={!!(value ?? f.default)} onChange={(e) => set(e.target.checked)} />;
  }
  if (f['x-multiline']) {
    return <textarea aria-label={f.title ?? k} rows={3} className="field font-mono" value={String(value ?? '')} onChange={(e) => set(e.target.value)} />;
  }
  return <input aria-label={f.title ?? k} className="field" value={String(value ?? '')} placeholder={f.default !== undefined ? String(f.default) : ''} onChange={(e) => set(e.target.value)} />;
}

/** ERP systems are defined once under Integrations; sources pick one. */
function ErpSystemSelect({ k, f, value, set }: { k: string; f: FieldSchema; value: unknown; set: (v: unknown) => void }) {
  const systems = useWorking().integrations?.erpSystems ?? [];
  if (!systems.length)
    return (
      <p className="rounded-md border border-dashed border-ink-700 px-2.5 py-2 text-[11.5px] text-ink-400">
        No ERP system yet.{' '}
        <a href="#integrations/erp" className="text-cctv hover:underline">
          Add one under Outputs › API, ERP &amp; sharing
        </a>
        , then come back.
      </p>
    );
  return (
    <select aria-label={f.title ?? k} className="field" value={String(value ?? '')} onChange={(e) => set(e.target.value || undefined)}>
      <option value="">Choose…</option>
      {systems.map((x) => (
        <option key={x.id} value={x.id}>
          {x.label} ({x.kind === 'sandbox' ? 'demo sandbox' : x.kind === 'sap-s4' ? 'SAP S/4HANA' : x.kind === 'maximo' ? 'Maximo' : 'REST'})
        </option>
      ))}
    </select>
  );
}
