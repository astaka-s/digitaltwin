import { useEffect, useRef, useState } from 'react';
import type { CameraDef, CameraMaskDef, CameraStreamDef, StreamKind } from '@platform/contracts';
import { StreamPlayer } from '@platform/ui';
import { Button, Card, Chip } from '../../components/common';
import { NumIn, Row, Select, TextIn } from '../../components/fields';
import { camerasOf, STREAM_KINDS, useConsoleImage, ZONES } from '../../lib/cameras';
import { secrets } from '../../lib/sources';
import { useStudio, useWorking, WORKSPACE } from '../../state/studio';
import { viewableStream } from '@platform/runtime';

/** Everything about one camera: where it is, how its picture arrives, and where analytics should not look. */
export function CameraEditor({ cam, onDeleted }: { cam: CameraDef; onDeleted: () => void }) {
  const def = useWorking();
  const edit = useStudio((s) => s.edit);
  const published = useStudio((s) => s.published.definition);
  const set = (fn: (c: CameraDef) => void) => edit((d) => fn(camerasOf(d).find((x) => x.id === cam.id)!));
  const setStream = (fn: (s: CameraStreamDef) => void) => set((c) => fn((c.stream ??= { kind: 'scene' })));
  const stream = cam.stream ?? { kind: 'scene' as StreamKind };
  const pub = published.cameras?.find((c) => c.id === cam.id);
  const moved = !!pub && JSON.stringify(pub) !== JSON.stringify(cam);
  const [pw, setPw] = useState('');
  const pwName = `camera.${cam.id}.password`;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <Card
        title={
          <input aria-label="Camera name" className="rounded bg-transparent outline-none hover:bg-ink-800 focus:bg-ink-800" value={cam.label} onChange={(e) => set((c) => (c.label = e.target.value))} />
        }
        icon="cctv"
        right={
          <span className="flex items-center gap-1.5">
            <span className="font-mono text-[11px] text-ink-400">{cam.id}</span>
            <label className="flex items-center gap-1 text-[11.5px] text-ink-300">
              <input type="checkbox" checked={cam.enabled} onChange={(e) => set((c) => (c.enabled = e.target.checked))} /> on
            </label>
            <Button
              kind="ghost"
              icon="trash"
              title="Delete camera"
              onClick={() => {
                edit((d) => (d.cameras = camerasOf(d).filter((x) => x.id !== cam.id)));
                onDeleted();
              }}
            />
          </span>
        }
      >
        <div className="p-3.5 text-[12px]">
          <Row label="Area">
            <Select label="Camera area" value={cam.zone as (typeof ZONES)[number]['id']} options={ZONES.map((z) => ({ value: z.id, label: z.label }))} onChange={(v) => set((c) => (c.zone = v))} />
          </Row>
          <Row label="Position" hint="Site metres east and south of the site origin. Drag the camera on the map, or type.">
            <div className="flex items-center gap-1.5">
              <span className="text-ink-400">E</span>
              <NumIn label="East" className="!w-[90px]" value={cam.x} onChange={(v) => v !== undefined && set((c) => (c.x = v))} />
              <span className="text-ink-400">S</span>
              <NumIn label="South" className="!w-[90px]" value={cam.z} onChange={(v) => v !== undefined && set((c) => (c.z = v))} />
              <span className="text-ink-500">m</span>
            </div>
          </Row>
          <Row label="Mounted" hint="On the ground the mast stands on the terrain; on a structure give the deck's height.">
            <div className="flex flex-wrap items-center gap-1.5">
              <Select
                label="Mounting"
                value={cam.mountY === undefined ? 'ground' : 'structure'}
                options={[
                  { value: 'ground', label: 'On the ground' },
                  { value: 'structure', label: 'On a structure at' },
                ]}
                onChange={(v) => set((c) => (c.mountY = v === 'ground' ? undefined : 0))}
              />
              {cam.mountY !== undefined && <NumIn label="Structure height" className="!w-[70px]" value={cam.mountY} onChange={(v) => set((c) => (c.mountY = v ?? 0))} />}
              <span className="text-ink-400">mast</span>
              <NumIn label="Mast height" className="!w-[60px]" value={cam.mastHeight} onChange={(v) => v !== undefined && set((c) => (c.mastHeight = v))} />
              <span className="text-ink-500">m</span>
            </div>
          </Row>
          <Row label="Looks" hint="Heading is a compass bearing (0 north, 90 east); tilt is degrees below the horizon.">
            <div className="flex flex-wrap items-center gap-1.5">
              <NumIn label="Heading" className="!w-[66px]" value={cam.heading} onChange={(v) => v !== undefined && set((c) => (c.heading = ((v % 360) + 360) % 360))} />
              <span className="text-ink-400">° heading</span>
              <NumIn label="Tilt" className="!w-[56px]" value={cam.tilt} onChange={(v) => v !== undefined && set((c) => (c.tilt = v))} />
              <span className="text-ink-400">° down</span>
            </div>
          </Row>
          <Row label="View" hint="Vertical field of view of the 16:9 picture, and how far analytics are trusted.">
            <div className="flex flex-wrap items-center gap-1.5">
              <NumIn label="Field of view" className="!w-[56px]" value={cam.fov} onChange={(v) => v !== undefined && set((c) => (c.fov = v))} />
              <span className="text-ink-400">° wide ·</span>
              <NumIn label="Range" className="!w-[66px]" value={cam.range} onChange={(v) => v !== undefined && set((c) => (c.range = v))} />
              <span className="text-ink-400">m range</span>
              <label className="ml-2 flex items-center gap-1 text-ink-300">
                <input type="checkbox" checked={cam.ptz} onChange={(e) => set((c) => (c.ptz = e.target.checked))} /> PTZ
              </label>
            </div>
          </Row>
          <Row label="Analytics">
            <TextIn label="Analytics label" value={cam.profileLabel} placeholder="e.g. PPE check · hard hat / hi-vis" onChange={(v) => set((c) => (c.profileLabel = v || undefined))} />
          </Row>
          <div className="my-2 border-t border-ink-800" />
          <Row label="Stream" hint="How the picture reaches browsers. Cameras speak RTSP; an on-site agent or media server turns it into WebRTC or HLS.">
            <Select label="Stream type" value={stream.kind} options={STREAM_KINDS} onChange={(v) => setStream((s) => (s.kind = v))} />
          </Row>
          {stream.kind !== 'scene' && (
            <>
              <Row label="Address">
                <TextIn
                  label="Stream address"
                  mono
                  value={stream.url}
                  placeholder={stream.kind === 'webrtc' ? 'https://media.site/cam01/whep' : stream.kind === 'hls' ? 'https://media.site/cam01/index.m3u8' : stream.kind === 'rtsp' ? 'rtsp://10.20.0.31:554/Streaming/Channels/101' : 'https://…'}
                  onChange={(v) => setStream((s) => (s.url = v.trim() || undefined))}
                />
              </Row>
              {(stream.kind === 'hls' || stream.kind === 'webrtc' || stream.kind === 'rtsp') && (
                <Row label="Sub-stream" hint="Lower resolution, for the camera wall tiles.">
                  <TextIn label="Sub-stream address" mono value={stream.subUrl} placeholder="optional" onChange={(v) => setStream((s) => (s.subUrl = v.trim() || undefined))} />
                </Row>
              )}
              {stream.kind === 'snapshot' && (
                <Row label="Refresh">
                  <div className="flex items-center gap-1.5">
                    <NumIn label="Snapshot refresh" className="!w-[60px]" value={stream.refreshSeconds} placeholder="2" onChange={(v) => setStream((s) => (s.refreshSeconds = v))} />
                    <span className="text-ink-400">seconds</span>
                  </div>
                </Row>
              )}
              {stream.kind === 'rtsp' && (
                <Row label="On-site agent" hint="Pulls the RTSP stream on the site network and relays it to browsers as HLS, through the relay.">
                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      label="Agent that relays this camera"
                      value={stream.agentId ?? ''}
                      options={[{ value: '', label: 'Choose an agent…' }, ...(def.agents ?? []).map((a) => ({ value: a.id, label: `${a.label} (${a.id})` }))]}
                      onChange={(v) => setStream((s) => (s.agentId = v || undefined))}
                    />
                    <label className="flex items-center gap-1 text-ink-300" title="For H.265 cameras: browsers play H.264. Costs CPU on the agent.">
                      <input type="checkbox" checked={!!stream.transcode} onChange={(e) => setStream((s) => (s.transcode = e.target.checked || undefined))} /> convert to H.264
                    </label>
                  </div>
                  {!(def.agents ?? []).length && <p className="mt-1 text-[11px] text-ink-400">No agents yet: add one under Data in › Site agents.</p>}
                </Row>
              )}
              {stream.kind === 'rtsp' && (
                <Row label="Sign-in" hint="Used by the on-site agent; never sent to browsers.">
                  <div className="flex gap-1.5">
                    <TextIn label="Camera user" value={stream.username} placeholder="user" onChange={(v) => setStream((s) => (s.username = v || undefined))} />
{stream.agentId ? (
                      <label className="flex items-center gap-1 text-ink-300">
                        <input type="checkbox" checked={!!stream.password} onChange={(e) => setStream((s) => (s.password = e.target.checked ? { secret: pwName } : undefined))} /> needs a password
                      </label>
                    ) : (
                    <input
                        aria-label="Camera password"
                        type="password"
                        autoComplete="new-password"
                        className="field field-sm"
                        placeholder={stream.password && secrets.get(stream.password.secret) !== undefined ? '•••• saved in this browser' : 'password'}
                        value={pw}
                        onChange={(e) => {
                          setPw(e.target.value);
                          if (e.target.value) {
                            secrets.set(pwName, e.target.value);
                            if (!stream.password) setStream((s) => (s.password = { secret: pwName }));
                          }
                        }}
                      />
                    )}
                  </div>
                  {stream.agentId && stream.password && (
                    <p className="mt-1 text-[11px] leading-relaxed text-ink-400">
                      The agent reads the password on site: <span className="font-mono text-ink-200">"{pwName}"</span> in its <span className="font-mono">/data/secrets.json</span>, or the variable{' '}
                      <span className="font-mono text-ink-200">TWIN_SECRET_{pwName.toUpperCase().replace(/[^A-Z0-9]/g, '_')}</span>. It never passes through the platform.
                    </p>
                  )}
                </Row>
              )}
            </>
          )}
          <Row label="Recordings" hint="Link to this camera in the video management system (VMS).">
            <TextIn label="Recordings link" mono value={cam.vmsUrl} placeholder="https://vms.site/cameras/…" onChange={(v) => set((c) => (c.vmsUrl = v.trim() || undefined))} />
          </Row>
          {moved && <p className="mt-2 text-[11px] text-warn">Changed in the draft. The Console shows the published camera until you publish.</p>}
        </div>
      </Card>
      <Preview cam={cam} engineClasses={[...new Set((def.vaEngines ?? []).flatMap((e) => e.classes.map((c) => c.class)))]} />
    </div>
  );
}

const MASK_COLOR = '#f5b301';

/** The camera's picture with recent detections and the masks; draw masks by clicking corners. */
function Preview({ cam, engineClasses }: { cam: CameraDef; engineClasses: string[] }) {
  const edit = useStudio((s) => s.edit);
  const report = useStudio((s) => s.report);
  const working = useWorking();
  const real = cam.stream && cam.stream.kind !== 'scene' ? viewableStream(cam.stream, cam.id, working.relay, WORKSPACE, (n) => secrets.get(n)) : undefined;
  const still = useConsoleImage(real ? null : { op: 'camera', id: cam.id, width: 960, height: 540 }, 5000);
  const [drawing, setDrawing] = useState<[number, number][] | null>(null);
  const overlay = useRef<SVGSVGElement>(null);
  const masks = cam.masks ?? [];
  const setMasks = (fn: (m: CameraMaskDef[]) => void) => edit((d) => fn((camerasOf(d).find((x) => x.id === cam.id)!.masks ??= [])));
  const now = Date.now();
  const dets = (report?.video?.recent ?? []).filter((d) => d.camera === cam.id && d.box && now - d.at < 120_000);

  useEffect(() => {
    if (!drawing) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawing(null);
      if (e.key === 'Enter') finish();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const finish = () => {
    if (!drawing || drawing.length < 3) return;
    const pts = drawing.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000] as [number, number]);
    setMasks((m) => m.push({ id: `mask-${Date.now().toString(36)}`, label: `Mask ${m.length + 1}`, points: pts }));
    setDrawing(null);
  };

  return (
    <Card
      title="Picture"
      icon="play"
      right={
        drawing ? (
          <span className="flex items-center gap-1.5 text-[11.5px]">
            <span className="text-ink-300">Click the corners · {drawing.length} so far</span>
            <Button kind="primary" disabled={drawing.length < 3} onClick={finish}>
              Finish mask
            </Button>
            <Button onClick={() => setDrawing(null)}>Cancel</Button>
          </span>
        ) : (
          <Button kind="outline" icon="plus" onClick={() => setDrawing([])}>
            Draw a mask
          </Button>
        )
      }
    >
      <div className="p-3.5">
        <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
          {real ? (
            <StreamPlayer stream={real} className="absolute inset-0" />
          ) : still.image ? (
            <img src={still.image} alt={`${cam.id} view`} className="absolute inset-0 h-full w-full object-cover" />
          ) : (
            <div className="absolute inset-0 grid place-items-center p-6 text-center text-[12px] text-white/70">{still.loading ? 'Getting the picture from the Console…' : (still.error ?? 'No picture.')}</div>
          )}
          <svg
            ref={overlay}
            aria-label="Camera picture overlay"
            className={`absolute inset-0 h-full w-full ${drawing ? 'cursor-crosshair' : ''}`}
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
            onClick={(e) => {
              if (!drawing) return;
              const r = overlay.current!.getBoundingClientRect();
              setDrawing([...drawing, [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]]);
            }}
          >
            {masks.map((m) => (
              <polygon key={m.id} points={m.points.map((p) => p.join(',')).join(' ')} fill="rgba(245,179,1,0.22)" stroke={MASK_COLOR} strokeWidth={1.5} strokeDasharray="5 3" vectorEffect="non-scaling-stroke" />
            ))}
            {dets.map((d) => (
              <rect
                key={d.id}
                x={d.box![0]}
                y={d.box![1]}
                width={d.box![2]}
                height={d.box![3]}
                fill="none"
                stroke={d.output === 'alert' ? '#ff453a' : '#33d1ff'}
                strokeWidth={1.4}
                vectorEffect="non-scaling-stroke"
                opacity={Math.max(0.35, 1 - (now - d.at) / 120_000)}
              />
            ))}
            {drawing && drawing.length > 0 && (
              <>
                <polyline points={drawing.map((p) => p.join(',')).join(' ')} fill="rgba(245,179,1,0.15)" stroke={MASK_COLOR} strokeWidth={2} vectorEffect="non-scaling-stroke" />
                {drawing.map((p, i) => (
                  <circle key={i} cx={p[0]} cy={p[1]} r={0.006} fill={MASK_COLOR} />
                ))}
              </>
            )}
          </svg>
          {!real && still.image && <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] text-white/80">simulated · published position</span>}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-3 text-[11px] text-ink-400">
          <span>
            <span className="mr-1 inline-block h-2 w-3 border border-alarm align-middle" />
            opened an alert
          </span>
          <span>
            <span className="mr-1 inline-block h-2 w-3 border border-cctv align-middle" />
            recorded
          </span>
          <span>
            <span className="mr-1 inline-block h-2 w-3 border border-dashed border-amber align-middle" />
            mask: detections inside are ignored
          </span>
          <span className="ml-auto">{dets.length} detections in the last 2 minutes</span>
        </div>
        {masks.length > 0 && (
          <ul className="mt-3 space-y-1.5">
            {masks.map((m, i) => (
              <li key={m.id} className="flex flex-wrap items-center gap-1.5 rounded-md border border-ink-800 px-2 py-1.5 text-[12px]">
                <input aria-label="Mask name" className="field field-sm !w-[140px]" value={m.label} onChange={(e) => setMasks((ms) => (ms[i].label = e.target.value))} />
                <span className="text-ink-400">ignores</span>
                {engineClasses.map((c) => {
                  const on = m.classes?.includes(c);
                  return (
                    <button key={c} onClick={() => setMasks((ms) => (ms[i].classes = on ? ms[i].classes!.filter((x) => x !== c) : [...(ms[i].classes ?? []), c]))}>
                      <Chip tone={on ? 'warn' : 'muted'}>{c}</Chip>
                    </button>
                  );
                })}
                {!m.classes?.length && <span className="text-[11px] text-ink-400">(every class)</span>}
                <span className="ml-auto">
                  <Button kind="ghost" icon="trash" title="Delete mask" onClick={() => setMasks((ms) => ms.splice(i, 1))} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
