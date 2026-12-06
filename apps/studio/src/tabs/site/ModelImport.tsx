import { useEffect, useMemo, useState } from 'react';
import type * as THREE from 'three';
import type { AssetDef, ModelNormalise } from '@platform/contracts';
import { newAssetKey } from '@platform/runtime';
import { Icon } from '@platform/ui';
import { Button, Chip } from '../../components/common';
import { Row, Select, TextIn } from '../../components/fields';
import { ext, guessNormalise, parseGlb, loadModelFiles, MODEL_FORMATS, modelStats, normalise, NEEDS_SERVER, optimise, SAMPLES, type LoadedModel } from '../../lib/modelImport';
import { assetStore, mb, nextId, siteOf } from '../../lib/site';
import { useStudio, useWorking } from '../../state/studio';
import { ModelViewer } from './ModelViewer';

const UNITS = [
  { value: '1', label: 'metres' },
  { value: '0.01', label: 'centimetres' },
  { value: '0.001', label: 'millimetres' },
  { value: '0.0254', label: 'inches' },
  { value: '0.3048', label: 'feet' },
];

/**
 * Add a model to the library, or a new version of one: pick the file (or a
 * sample), check it against a person and the front arrow, fix units and axes,
 * then optimise and store it.
 */
export function ModelImport({ replace, onClose, onDone }: { replace?: AssetDef; onClose: () => void; onDone: (id: string) => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const [loaded, setLoaded] = useState<LoadedModel | null>(null);
  const [norm, setNorm] = useState<ModelNormalise>(replace?.model?.normalise ?? { unit: 1, up: 'y', forward: '+x', pivot: 'base' });
  const [label, setLabel] = useState(replace?.label ?? '');
  const [source, setSource] = useState(replace?.source ?? '');
  const [licence, setLicence] = useState(replace?.licence ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [steps, setSteps] = useState<string[]>([]);

  const shaped = useMemo(() => (loaded ? normalise(loaded.root, norm) : null), [loaded, norm]);
  const stats = useMemo(() => (shaped ? modelStats(shaped) : null), [shaped]);

  const pick = async (files: File[]) => {
    setError(null);
    setBusy('Reading the file…');
    try {
      const m = await loadModelFiles(files);
      setLoaded(m);
      setNorm(guessNormalise(m.root, m.format));
      if (!label) setLabel(m.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const sample = (id: string) => {
    const s = SAMPLES.find((x) => x.id === id)!;
    const root = s.make();
    setLoaded({ root, name: `${s.id}.sample`, format: 'sample', bytes: 0, main: new File([], `${s.id}.sample`) });
    setNorm({ unit: 1, up: 'y', forward: '+x', pivot: 'base' });
    setLabel(s.label);
    setSource('Made in the Studio (sample)');
    setLicence('Free to use');
  };

  const save = async () => {
    if (!shaped || !loaded || !stats) return;
    setBusy('Optimising…');
    setSteps([]);
    try {
      const out = await optimise(shaped, (s) => setSteps((x) => [...x, s]));
      const site = siteOf(structuredClone(def));
      const id = replace?.id ?? nextId('MDL', site.assets);
      const version = (replace?.version ?? 0) + 1;
      const key = newAssetKey(id, version, 'glb');
      await assetStore.put(key, new Blob([out.glb as Uint8Array<ArrayBuffer>], { type: 'model/gltf-binary' }));
      let lod: NonNullable<AssetDef['model']>['lod'];
      if (out.lod) {
        const lk = newAssetKey(id, version, 'lod.glb');
        await assetStore.put(lk, new Blob([out.lod.glb as Uint8Array<ArrayBuffer>], { type: 'model/gltf-binary' }));
        lod = { key: lk, triangles: out.lod.triangles, bytes: out.lod.glb.byteLength };
      }
      let originalKey: string | undefined;
      if (loaded.main.size) {
        originalKey = newAssetKey(id, version, `orig.${loaded.format}`);
        await assetStore.put(originalKey, loaded.main);
      }
      const asset: AssetDef = {
        id,
        label: label.trim() || id,
        kind: 'model',
        file: { key, name: `${id}.glb`, bytes: out.glb.byteLength, format: 'glb' },
        original: loaded.main.size ? { name: loaded.name, bytes: loaded.bytes, format: loaded.format, key: originalKey } : undefined,
        version,
        source: source.trim() || undefined,
        licence: licence.trim() || undefined,
        addedAt: Date.now(),
        model: { triangles: out.triangles, meshes: stats.meshes, materials: stats.materials, textures: stats.textures, size: stats.size, lod, normalise: norm },
      };
      edit((d) => {
        const s = siteOf(d);
        const i = s.assets.findIndex((a) => a.id === id);
        if (i >= 0) s.assets[i] = asset;
        else s.assets.push(asset);
      });
      setBusy(null);
      onDone(id);
    } catch (e) {
      setBusy(null);
      setError(`Could not optimise or store the model: ${(e as Error).message}`);
    }
  };

  const tooBig = stats && Math.max(...stats.size) > 1500;
  const tooSmall = stats && Math.max(...stats.size) < 0.2;

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/60 p-6" role="dialog" aria-label={replace ? `New version of ${replace.label}` : 'Add a model'}>
      <div className="panel flex max-h-full w-[1080px] max-w-full flex-col overflow-hidden rounded-xl">
        <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
          <Icon name="cube" className="h-4 w-4 text-ink-300" />
          <h2 className="text-[13.5px] font-semibold">{replace ? `New version of ${replace.label}` : 'Add a model'}</h2>
          <Button kind="ghost" icon="close" onClick={onClose} title="Close" />
        </header>
        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 md:grid-cols-[1fr_340px]">
          <div className="flex min-h-[420px] flex-col gap-2">
            <ModelViewer model={shaped} className="min-h-[380px] flex-1 overflow-hidden rounded-lg border border-ink-700" />
            {stats && (
              <div className="flex flex-wrap gap-1.5 text-[11.5px]">
                <Chip>
                  {stats.size[0]} × {stats.size[1]} × {stats.size[2]} m
                </Chip>
                <Chip>{stats.triangles.toLocaleString()} triangles</Chip>
                <Chip>
                  {stats.meshes} parts · {stats.materials} materials · {stats.textures} textures
                </Chip>
                {loaded && loaded.bytes > 0 && <Chip>{mb(loaded.bytes)} uploaded</Chip>}
                {tooBig && <Chip tone="warn">Over 1.5 km across: wrong units?</Chip>}
                {tooSmall && <Chip tone="warn">Under 20 cm: wrong units?</Chip>}
              </div>
            )}
          </div>
          <div className="space-y-3 text-[12px]">
            <label className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-ink-600 px-3 py-4 text-center hover:border-ink-500">
              <Icon name="plus" className="h-5 w-5 text-ink-400" />
              <span className="text-ink-200">{loaded && loaded.format !== 'sample' ? loaded.name : 'Pick a model file'}</span>
              <span className="text-[11px] text-ink-400">GLB, glTF (with .bin and textures), OBJ (with .mtl), STL, FBX</span>
              <input
                type="file"
                multiple
                className="sr-only"
                aria-label="Model file"
                accept={[...MODEL_FORMATS, 'bin', 'mtl', 'png', 'jpg', 'jpeg', 'webp', 'ktx2', ...NEEDS_SERVER].map((e) => `.${e}`).join(',')}
                onChange={(e) => e.target.files?.length && void pick([...e.target.files])}
              />
            </label>
            {!replace && (
              <Row label="Or a sample">
                <Select label="Sample model" value={undefined as string | undefined} options={SAMPLES.map((s) => ({ value: s.id, label: s.label }))} onChange={sample} />
              </Row>
            )}
            {error && <p className="rounded-md border border-alarm/40 bg-alarm/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-alarm">{error}</p>}
            {loaded && (
              <>
                <div className="border-t border-ink-700 pt-2 text-[10.5px] uppercase tracking-[0.1em] text-ink-400">Units and axes</div>
                <Row label="File units" hint="What one unit in the file is. CAD exports are often millimetres.">
                  <Select label="File units" value={String(norm.unit)} options={UNITS.some((u) => u.value === String(norm.unit)) ? UNITS : [...UNITS, { value: String(norm.unit), label: `× ${norm.unit}` }]} onChange={(v) => setNorm({ ...norm, unit: Number(v) })} />
                </Row>
                <Row label="Up is" hint="glTF is Y-up; many CAD and survey tools are Z-up.">
                  <Select label="Up axis" value={norm.up} options={[{ value: 'y', label: 'Y (glTF, FBX)' }, { value: 'z', label: 'Z (CAD, survey)' }]} onChange={(v) => setNorm({ ...norm, up: v })} />
                </Row>
                <Row label="Front faces" hint="Which way the model's front points in the file. The blue arrow shows the front the twin will use; vehicles drive that way.">
                  <Select
                    label="Front axis"
                    value={norm.forward}
                    options={[
                      { value: '+x', label: '+X' },
                      { value: '-x', label: '−X' },
                      { value: '+z', label: '+Z' },
                      { value: '-z', label: '−Z' },
                    ]}
                    onChange={(v) => setNorm({ ...norm, forward: v })}
                  />
                </Row>
                <Row label="Origin" hint="Where the model's position is. Fixed assets and vehicles stand on the ground at their position.">
                  <Select label="Origin" value={norm.pivot} options={[{ value: 'base', label: 'On the ground, centred' }, { value: 'file', label: 'As in the file' }]} onChange={(v) => setNorm({ ...norm, pivot: v })} />
                </Row>
                <div className="border-t border-ink-700 pt-2 text-[10.5px] uppercase tracking-[0.1em] text-ink-400">Library entry</div>
                <Row label="Name">
                  <TextIn label="Model name" value={label} onChange={setLabel} />
                </Row>
                <Row label="Source" hint="Where it came from: vendor, CAD system, scan.">
                  <TextIn label="Source" value={source} onChange={setSource} placeholder="e.g. vendor CAD, site scan" />
                </Row>
                <Row label="Licence">
                  <TextIn label="Licence" value={licence} onChange={setLicence} placeholder="e.g. internal use" />
                </Row>
              </>
            )}
            {steps.length > 0 && (
              <ol className="space-y-0.5 rounded-md bg-ink-900/70 px-2.5 py-2 text-[11px] text-ink-300">
                {steps.map((s, i) => (
                  <li key={i}>
                    <span className="text-ok">✓</span> {s}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
        <footer className="flex items-center gap-2 border-t border-ink-700 px-4 py-3">
          <span className="text-[11.5px] text-ink-400">{busy ?? 'The optimised model and the original are kept in this browser; the definitions only name them.'}</span>
          <span className="ml-auto" />
          <Button kind="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="primary" icon="check" disabled={!shaped || !!busy} onClick={() => void save()}>
            {replace ? `Optimise and save v${replace.version + 1}` : 'Optimise and add'}
          </Button>
        </footer>
      </div>
    </div>
  );
}

/** Load a stored model for display. */
export function useStoredModel(key: string | undefined) {
  const [m, setM] = useState<{ key: string; model: THREE.Object3D | null; error?: string } | null>(null);
  useEffect(() => {
    if (!key) return;
    let alive = true;
    void (async () => {
      const blob = await assetStore.get(key);
      if (!blob) return alive && setM({ key, model: null, error: 'The file is not in this browser.' });
      try {
        const model = await parseGlb(await blob.arrayBuffer());
        alive && setM({ key, model });
      } catch (e) {
        alive && setM({ key, model: null, error: (e as Error).message });
      }
    })();
    return () => {
      alive = false;
    };
  }, [key]);
  return m?.key === key ? m : null;
}

export { ext };
