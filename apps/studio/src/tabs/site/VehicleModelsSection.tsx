import { useState } from 'react';
import type { ObjectTypeDef, SpecDims } from '@platform/contracts';
import { Button, Card, Chip } from '../../components/common';
import { NumIn, Row, Select, TextIn } from '../../components/fields';
import { vehicleTypes } from '../../lib/industry';
import { newVehicleBlocked, newVehicleType, VEHICLE_PRESETS } from '../../lib/vehicleTypes';
import { useStudio, useWorking } from '../../state/studio';
import { ModelImport, useStoredModel } from './ModelImport';
import { ModelViewer } from './ModelViewer';

/**
 * Which model draws every object of a moving type. The built-in models stay
 * as the default; a library model replaces them for every object of the type, sized to
 * the type's real dimensions.
 */
export function VehicleModelsSection() {
  const def = useWorking();
  // Fleets drawn from a built-in model with real dimensions (the trucks); machines and vessels
  // drawn by their own zone keep their built-in model, and other types are set in Show in Vision.
  const types = vehicleTypes(def).filter((t) => (t.render3d?.kind === 'builtin' || t.render3d?.kind === 'model') && t.render3d.spec);
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        {!adding && (
          <Button kind="primary" icon="plus" onClick={() => setAdding(true)}>
            Add a vehicle type
          </Button>
        )}
      </div>
      {adding && <AddVehicleType onClose={() => setAdding(false)} />}
      <p className="max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
        Choose the model each vehicle type is drawn with. The real size of the type is the yellow box; fit the model to it so vehicles look right next to the roads, buildings and other machines. One model is shared by every vehicle of the type, so it is drawn once per material for the whole fleet.
      </p>
      {types.map((t) => (
        <TypeModel key={t.id} t={t} />
      ))}
    </div>
  );
}

function TypeModel({ t }: { t: ObjectTypeDef }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const models = (def.site?.assets ?? []).filter((a) => a.kind === 'model');
  const r = t.render3d;
  const spec: SpecDims | undefined = r && (r.kind === 'builtin' || r.kind === 'model') ? r.spec : undefined;
  const asset = r?.kind === 'model' ? models.find((a) => a.id === r.assetId) : undefined;
  const stored = useStoredModel(asset?.file.key);
  const scale = r?.kind === 'model' ? (r.scale ?? 1) : 1;
  const builtinRef = r?.kind === 'builtin' ? r.ref : r?.kind === 'model' ? r.builtin : undefined;
  const set = (fn: (t: ObjectTypeDef) => void) => edit((d) => fn(d.objectTypes.find((x) => x.id === t.id)!));
  const [uploading, setUploading] = useState(false);

  const choose = (v: string) =>
    set((x) => {
      const prev = x.render3d;
      const keepSpec = prev && (prev.kind === 'builtin' || prev.kind === 'model') ? prev.spec : undefined;
      const ref = prev?.kind === 'builtin' ? prev.ref : prev?.kind === 'model' ? prev.builtin : undefined;
      if (v === 'builtin') x.render3d = { kind: 'builtin', ref: ref ?? t.id, spec: keepSpec };
      else {
        const s = useStudio.getState();
        const a = (s.draft ?? s.published.definition).site?.assets.find((m) => m.id === v);
        const fit = a?.model && keepSpec ? Math.round((keepSpec.length / a.model.size[0]) * 1000) / 1000 : 1;
        x.render3d = { kind: 'model', assetId: v, builtin: ref, spec: keepSpec, scale: fit };
      }
    });
  const fit = () => {
    if (!asset?.model || !spec) return;
    set((x) => x.render3d?.kind === 'model' && (x.render3d.scale = Math.round((spec.length / asset.model!.size[0]) * 1000) / 1000));
  };
  const drawn = asset?.model ? asset.model.size.map((v) => Math.round(v * scale * 100) / 100) : null;
  const off = drawn && spec ? Math.max(Math.abs(drawn[0] / spec.length - 1), Math.abs(drawn[1] / spec.width - 1), Math.abs(drawn[2] / spec.height - 1)) : 0;

  return (
    <Card title={t.label} icon="truck" right={<Chip>{t.plural}</Chip>}>
      {uploading && <ModelImport onClose={() => setUploading(false)} onDone={(id) => (setUploading(false), choose(id))} />}
      <div className="grid gap-4 p-3.5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <ModelViewer model={stored?.model ?? null} spec={spec} scale={scale} className="h-[280px] overflow-hidden rounded-lg border border-ink-700" />
        <div className="text-[12px]">
          <Row label="Drawn with">
            <div className="flex items-center gap-1.5">
              <Select
                label={`Model for ${t.label}`}
                className="min-w-0 flex-1"
                value={r?.kind === 'model' ? r.assetId : 'builtin'}
                options={[...(builtinRef ? [{ value: 'builtin', label: `Built-in (${builtinRef})` }] : []), ...models.map((m) => ({ value: m.id, label: `${m.label} (${m.id})` }))]}
                onChange={choose}
              />
              <Button kind="outline" icon="plus" onClick={() => setUploading(true)}>
                Upload
              </Button>
            </div>
          </Row>
          <Row label="Real size" hint="Length × width × height of the real vehicle, metres.">
            <div className="flex items-center gap-1">
              {(['length', 'width', 'height'] as const).map((k) => (
                <NumIn
                  key={k}
                  label={`Real ${k}`}
                  className="!w-[62px]"
                  value={spec?.[k]}
                  onChange={(v) =>
                    v !== undefined &&
                    set((x) => {
                      const rr = x.render3d;
                      if (rr && (rr.kind === 'builtin' || rr.kind === 'model')) rr.spec = { ...(rr.spec ?? { length: 0, width: 0, height: 0 }), [k]: v };
                    })
                  }
                />
              ))}
              <span className="text-ink-500">m</span>
            </div>
          </Row>
          {r?.kind === 'model' && (
            <>
              <Row label="Scale" hint="Applied to the model as drawn in the twin.">
                <div className="flex items-center gap-1.5">
                  <NumIn label="Model scale" className="!w-[80px]" value={scale} onChange={(v) => v !== undefined && v > 0 && set((x) => x.render3d?.kind === 'model' && (x.render3d.scale = v))} />
                  <Button kind="outline" onClick={fit} disabled={!spec || !asset?.model}>
                    Fit length to real size
                  </Button>
                </div>
              </Row>
              {drawn && (
                <Row label="Drawn size">
                  <span className="tabular">
                    {drawn[0]} × {drawn[1]} × {drawn[2]} m{' '}
                    {spec && off > 0.15 && (
                      <Chip tone="warn">
                        {Math.round(off * 100)}% off the real size
                      </Chip>
                    )}
                  </span>
                </Row>
              )}
              {!asset && <p className="mt-2 text-[11.5px] text-alarm">The model {r.assetId} is not in the library.</p>}
              <p className="mt-2 text-[11px] leading-relaxed text-ink-400">Dust, tags, alert beacons and picking work as before. Alert colouring of the body and the tipping bed are drawn only on the built-in models.</p>
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

/** A new kind of vehicle or machine: its name, real size and 3D model. */
function AddVehicleType({ onClose }: { onClose: () => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const models = (def.site?.assets ?? []).filter((a) => a.kind === 'model');
  const [preset, setPreset] = useState(VEHICLE_PRESETS[0].id);
  const [label, setLabel] = useState(VEHICLE_PRESETS[0].label);
  const [spec, setSpec] = useState<SpecDims>({ ...VEHICLE_PRESETS[0].spec });
  const [assetId, setAssetId] = useState('');
  const [uploading, setUploading] = useState(false);
  const asset = models.find((m) => m.id === assetId);
  const stored = useStoredModel(asset?.file.key);
  const scale = asset?.model ? spec.length / asset.model.size[0] : 1;
  const v = { label, spec, assetId };
  const blocked = newVehicleBlocked(def, v);

  const pick = (id: string) => {
    setPreset(id);
    const p = VEHICLE_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setLabel(p.label);
    setSpec({ ...p.spec });
  };
  const add = () => {
    if (blocked) return;
    edit((d) => void d.objectTypes.push(newVehicleType(d, v)));
    onClose();
  };

  return (
    <Card title="New vehicle type" icon="truck" right={<Button kind="ghost" icon="close" title="Cancel" onClick={onClose} />}>
      {uploading && <ModelImport onClose={() => setUploading(false)} onDone={(id) => (setUploading(false), setAssetId(id))} />}
      <div className="grid gap-4 p-3.5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <ModelViewer model={stored?.model ?? null} spec={spec} scale={scale} className="h-[280px] overflow-hidden rounded-lg border border-ink-700" />
        <div className="text-[12px]">
          <Row label="Kind">
            <Select label="Kind of vehicle" value={preset} options={[...VEHICLE_PRESETS.map((p) => ({ value: p.id, label: p.label })), { value: 'other', label: 'Something else' }]} onChange={pick} />
          </Row>
          <Row label="Name">
            <TextIn label="Type name" value={label} onChange={setLabel} placeholder="e.g. Double-cab pickup" />
          </Row>
          <Row label="Real size" hint="Length × width × height, metres. Typical for the kind; change it to yours.">
            <div className="flex items-center gap-1">
              {(['length', 'width', 'height'] as const).map((k) => (
                <NumIn key={k} label={`New type ${k}`} className="!w-[62px]" value={spec[k] || undefined} onChange={(x) => setSpec((s) => ({ ...s, [k]: x ?? 0 }))} />
              ))}
              <span className="text-ink-500">m</span>
            </div>
          </Row>
          <Row label="3D model">
            <div className="flex items-center gap-1.5">
              <Select label="New type model" className="min-w-0 flex-1" value={assetId} options={[{ value: '', label: models.length ? 'Choose from the library' : 'None in the library yet' }, ...models.map((m) => ({ value: m.id, label: `${m.label} (${m.id})` }))]} onChange={setAssetId} />
              <Button kind="outline" icon="plus" onClick={() => setUploading(true)}>
                Upload
              </Button>
            </div>
          </Row>
          {asset?.model && (
            <Row label="Drawn size">
              <span className="tabular">
                {asset.model.size.map((x) => Math.round(x * scale * 100) / 100).join(' × ')} m{' '}
                {(() => {
                  const [, w, h] = asset.model.size.map((x) => x * scale);
                  const off = Math.max(Math.abs(w / spec.width - 1), Math.abs(h / spec.height - 1));
                  return spec.width > 0 && spec.height > 0 && off > 0.15 ? <Chip tone="warn">{Math.round(off * 100)}% off the real size: another model?</Chip> : null;
                })()}
              </span>
            </Row>
          )}
          <div className="mt-3 flex items-center gap-2">
            <Button kind="primary" icon="check" disabled={!!blocked} onClick={add}>
              Add the type
            </Button>
            {blocked && <span className="text-[11.5px] text-ink-400">{blocked}</span>}
          </div>
        </div>
      </div>
    </Card>
  );
}
