import { useEffect, useState } from 'react';
import type { AssetDef, PackageDef } from '@platform/contracts';
import { Button, Card, Chip, Empty, when } from '../../components/common';
import { assetStore, mb, siteOf, useMissingFiles } from '../../lib/site';
import { useStudio, useWorking } from '../../state/studio';
import { ModelImport, useStoredModel } from './ModelImport';
import { ModelViewer } from './ModelViewer';

/** Where an asset is used (placements, fleet types, active layers). */
export function usesOf(d: PackageDef, id: string) {
  const s = d.site;
  const out: string[] = [];
  for (const p of s?.placements ?? []) if (p.assetId === id) out.push(`placement ${p.label}`);
  for (const t of d.objectTypes) if (t.render3d?.kind === 'model' && t.render3d.assetId === id) out.push(`every ${t.label}`);
  if (s?.layers.imagery === id) out.push('the imagery layer');
  if (s?.layers.elevation === id) out.push('the elevation layer');
  return out;
}

/** Every model in the site's library: what it is, how heavy, where it is used. */
export function LibrarySection({ selected, select }: { selected: string | null; select: (id: string | null) => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const models = (def.site?.assets ?? []).filter((a) => a.kind === 'model');
  const missing = useMissingFiles(models);
  const [adding, setAdding] = useState<AssetDef | 'new' | null>(null);
  const sel = models.find((a) => a.id === selected) ?? null;
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  useEffect(() => void assetStore.usage().then(setUsage), [models.length]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto max-w-2xl text-[12.5px] leading-relaxed text-ink-300">
          Models for fixed assets and fleets. Uploads are put in metres with Y up and the front along +X, then optimised (duplicate data merged, geometry compressed, a light copy made for distance) so the twin can draw many of them.
        </p>
        <Button kind="primary" icon="plus" onClick={() => setAdding('new')}>
          Add model
        </Button>
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Card title="Models" icon="cube" right={usage && usage.quota > 0 && <span className="text-[11px] text-ink-400">{mb(usage.used)} of {mb(usage.quota)} used in this browser</span>}>
          {models.length ? (
            <ul className="divide-y divide-ink-800">
              {models.map((a) => {
                const uses = usesOf(def, a.id);
                return (
                  <li key={a.id}>
                    <button onClick={() => select(a.id)} aria-current={a.id === selected ? 'true' : undefined} className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left ${a.id === selected ? 'bg-ink-700/50' : 'hover:bg-ink-800/70'}`}>
                      <span className="w-[62px] shrink-0 font-mono text-[11px] text-ink-400">{a.id}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] text-ink-100">{a.label}</span>
                        <span className="block text-[11px] text-ink-400">
                          {a.model?.triangles.toLocaleString()} triangles · {mb(a.file.bytes)} · v{a.version}
                        </span>
                      </span>
                      {missing.has(a.id) ? <Chip tone="warn">file not here</Chip> : uses.length ? <Chip tone="info">{uses.length} use{uses.length > 1 ? 's' : ''}</Chip> : <Chip>unused</Chip>}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty icon="cube" title="No models yet">
              Add a GLB, glTF, OBJ, STL or FBX file, or one of the samples. IFC and other BIM/CAD formats are converted on a server first.
            </Empty>
          )}
        </Card>
        {sel ? (
          <AssetDetail
            a={sel}
            missing={missing.has(sel.id)}
            onNewVersion={() => setAdding(sel)}
            onDelete={() => {
              const uses = usesOf(def, sel.id);
              if (uses.length) return alert(`${sel.label} is used by ${uses.join(', ')}. Remove those first.`);
              if (!confirm(`Remove ${sel.label} from the library? Its files stay in this browser until the version that uses them is gone from the history.`)) return;
              edit((d) => (siteOf(d).assets = siteOf(d).assets.filter((x) => x.id !== sel.id)));
              select(null);
            }}
          />
        ) : (
          <Card>
            <Empty icon="cube" title="Pick a model">
              See it next to a person, its size and how heavy it is, and where it is used.
            </Empty>
          </Card>
        )}
      </div>
      {adding && <ModelImport replace={adding === 'new' ? undefined : adding} onClose={() => setAdding(null)} onDone={(id) => (setAdding(null), select(id))} />}
    </div>
  );
}

function AssetDetail({ a, missing, onNewVersion, onDelete }: { a: AssetDef; missing: boolean; onNewVersion: () => void; onDelete: () => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const stored = useStoredModel(a.file.key);
  const uses = usesOf(def, a.id);
  const m = a.model;
  const download = async () => {
    const b = await assetStore.get(a.file.key);
    if (!b) return;
    const url = URL.createObjectURL(b);
    Object.assign(document.createElement('a'), { href: url, download: `${a.label.replace(/[^\w.-]+/g, '_')}.glb` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };
  return (
    <Card
      title={<input aria-label="Model name" className="rounded bg-transparent outline-none hover:bg-ink-800 focus:bg-ink-800" value={a.label} onChange={(e) => edit((d) => (siteOf(d).assets.find((x) => x.id === a.id)!.label = e.target.value))} />}
      icon="cube"
      right={
        <span className="flex items-center gap-1">
          <Button kind="ghost" icon="arrow" onClick={() => void download()} disabled={missing} title="Download the optimised GLB" />
          <Button kind="outline" icon="plus" onClick={onNewVersion}>
            New version
          </Button>
          <Button kind="ghost" icon="trash" onClick={onDelete} title="Remove from the library" />
        </span>
      }
    >
      <ModelViewer model={stored?.model ?? null} className="h-[320px] border-b border-ink-700" />
      {missing && <p className="border-b border-ink-700 bg-warn/10 px-3.5 py-2 text-[11.5px] text-warn">The file was uploaded in another browser. Upload it again here (New version) to see and use it in this browser.</p>}
      <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-1.5 p-3.5 text-[12px]">
        <dt className="text-ink-400">Size</dt>
        <dd className="tabular">{m ? `${m.size[0]} m long · ${m.size[1]} m wide · ${m.size[2]} m tall` : '—'}</dd>
        <dt className="text-ink-400">Detail</dt>
        <dd className="tabular">
          {m?.triangles.toLocaleString()} triangles, {m?.meshes} parts, {m?.materials} materials, {m?.textures} textures
        </dd>
        <dt className="text-ink-400">Light copy</dt>
        <dd className="tabular">{m?.lod ? `${m.lod.triangles.toLocaleString()} triangles, ${mb(m.lod.bytes)} (used beyond about ${Math.max(120, Math.round(m.size[0] * 25))} m)` : 'Not needed (under 3,000 triangles)'}</dd>
        <dt className="text-ink-400">File</dt>
        <dd>
          {mb(a.file.bytes)} GLB, meshopt
          {a.original && (
            <span className="text-ink-400">
              {' '}
              · from {a.original.name} ({mb(a.original.bytes)})
            </span>
          )}
        </dd>
        {m?.normalise && (
          <>
            <dt className="text-ink-400">Normalised</dt>
            <dd className="text-ink-300">
              {m.normalise.unit === 1 ? 'metres' : `× ${m.normalise.unit}`}, {m.normalise.up.toUpperCase()} up, front {m.normalise.forward.toUpperCase()}, origin {m.normalise.pivot === 'base' ? 'on the ground' : 'as in the file'}
            </dd>
          </>
        )}
        <dt className="text-ink-400">Version</dt>
        <dd>
          v{a.version} · {when(a.addedAt)}
        </dd>
        {a.source && (
          <>
            <dt className="text-ink-400">Source</dt>
            <dd>{a.source}</dd>
          </>
        )}
        {a.licence && (
          <>
            <dt className="text-ink-400">Licence</dt>
            <dd>{a.licence}</dd>
          </>
        )}
        <dt className="text-ink-400">Used by</dt>
        <dd>{uses.length ? uses.join(', ') : <span className="text-ink-400">nothing yet: place it, or use it for a fleet</span>}</dd>
      </dl>
    </Card>
  );
}
