import type { ObjectTypeDef, SpecDims } from '@platform/contracts';
import { Button, Card, Chip } from '../../components/common';
import { NumIn, Row, Select } from '../../components/fields';
import { vehicleTypes } from '../../lib/industry';
import { useStudio, useWorking } from '../../state/studio';
import { useStoredModel } from './ModelImport';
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
  return (
    <div className="space-y-4">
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

  const choose = (v: string) =>
    set((x) => {
      const prev = x.render3d;
      const keepSpec = prev && (prev.kind === 'builtin' || prev.kind === 'model') ? prev.spec : undefined;
      const ref = prev?.kind === 'builtin' ? prev.ref : prev?.kind === 'model' ? prev.builtin : undefined;
      if (v === 'builtin') x.render3d = { kind: 'builtin', ref: ref ?? t.id, spec: keepSpec };
      else {
        const a = models.find((m) => m.id === v);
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
      <div className="grid gap-4 p-3.5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <ModelViewer model={stored?.model ?? null} spec={spec} scale={scale} className="h-[280px] overflow-hidden rounded-lg border border-ink-700" />
        <div className="text-[12px]">
          <Row label="Drawn with">
            <Select
              label={`Model for ${t.label}`}
              value={r?.kind === 'model' ? r.assetId : 'builtin'}
              options={[{ value: 'builtin', label: `Built-in (${builtinRef ?? 'default'})` }, ...models.map((m) => ({ value: m.id, label: `${m.label} (${m.id})` }))]}
              onChange={choose}
            />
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
