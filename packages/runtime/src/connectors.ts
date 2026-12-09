import { isSecretRef, type ObjectRecord, type ConnectionTest, type ConnectorManifest, type Discovery, type Envelope, type SourceDef, type SourceStatus } from '@platform/contracts';

/** What a connector may read besides its settings: secrets and uploaded files, by reference. */
export interface ConnectorEnv {
  secret(name: string): string | undefined;
  file(id: string): string | undefined;
}

export interface ConnectorContext {
  source: SourceDef;
  /** The source's settings with secret references resolved. */
  settings: Record<string, unknown>;
  env: ConnectorEnv;
  emit(e: Envelope): void;
  error(message: string): void;
  /** Clear an earlier error once the connection works again. */
  recovered(): void;
  /** The twin's objects as they are now (read only), where the runtime offers them: demo feeds follow the simulated fleet with it. */
  objects?: ObjectsView;
}

export interface ObjectsView {
  get(id: string): ObjectRecord | undefined;
  list(type: string): readonly ObjectRecord[];
}

export const noEnv: ConnectorEnv = { secret: () => undefined, file: () => undefined };

/** Replace `{ secret: name }` values with the secret, at any depth. */
export function resolveSettings(settings: Record<string, unknown>, env: ConnectorEnv): Record<string, unknown> {
  const walk = (v: unknown): unknown => {
    if (isSecretRef(v)) return env.secret(v.secret);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(settings) as Record<string, unknown>;
}

export interface ConnectorInstance {
  /** Called every runtime tick with seconds elapsed (connectors that simulate or poll). */
  tick?(dt: number): void;
  /** Connector-specific commands (e.g. the simulator's fault injection). */
  command?(name: string, args?: unknown): unknown;
  stop(): void;
}

/**
 * A connector plugin: a manifest plus a way to start it for one configured
 * source, and optionally to test a connection and discover what it offers
 * before the source is saved (settings already resolved).
 */
export interface Connector {
  manifest: ConnectorManifest;
  start(ctx: ConnectorContext): ConnectorInstance;
  test?(settings: Record<string, unknown>, env: ConnectorEnv): Promise<ConnectionTest>;
  discover?(settings: Record<string, unknown>, env: ConnectorEnv): Promise<Discovery>;
}

interface Running {
  source: SourceDef;
  instance: ConnectorInstance;
  status: SourceStatus;
  windowCount: number;
  windowStart: number;
  /** When the source started (for the first record's grace period). */
  windowStartAt: number;
  sampledAt: Record<string, number>;
  /** Run by an on-site agent: records and health arrive over the agent link. */
  remote?: boolean;
}

/** Runs the configured sources through their connector plugins and tracks their health. */
export class ConnectorHost {
  private plugins = new Map<string, Connector>();
  private running = new Map<string, Running>();

  constructor(
    private onRecord: (e: Envelope) => void,
    private env: ConnectorEnv = noEnv,
  ) {}

  /** Read access to the twin for connectors (set by the platform). */
  objects?: ObjectsView;

  plugin(id: string): Connector | undefined {
    return this.plugins.get(id);
  }

  register(c: Connector) {
    this.plugins.set(c.manifest.id, c);
  }

  manifests(): ConnectorManifest[] {
    return [...this.plugins.values()].map((c) => c.manifest);
  }

  /** Start sources that are enabled and not running; stop the ones removed or disabled. */
  sync(sources: SourceDef[]) {
    const want = new Map(sources.filter((s) => s.enabled).map((s) => [s.id, s]));
    for (const [id, r] of this.running) {
      if (!want.has(id) || JSON.stringify(want.get(id)!.settings) !== JSON.stringify(r.source.settings) || want.get(id)!.connector !== r.source.connector || want.get(id)!.runsOn !== r.source.runsOn || want.get(id)!.agentId !== r.source.agentId) {
        r.instance.stop();
        this.running.delete(id);
      }
    }
    for (const s of sources) {
      const status: SourceStatus = { sourceId: s.id, state: 'off', rate: 0, lastSeen: null, errors: 0, samples: {} };
      if (!s.enabled || this.running.has(s.id)) {
        if (!s.enabled) this.running.delete(s.id);
        continue;
      }
      if (this.remoteRunner && s.runsOn === 'agent') {
        this.running.set(s.id, {
          source: s,
          instance: { stop() {} },
          status: { ...status, state: 'down', lastError: s.agentId ? `Waiting for agent ${s.agentId}.` : 'Choose the on-site agent that runs this source.' },
          windowCount: 0,
          windowStart: Date.now(),
          windowStartAt: Date.now(),
          sampledAt: {},
          remote: true,
        });
        continue;
      }
      const plugin = this.plugins.get(s.connector);
      if (!plugin) {
        // Known source, missing plugin: reported, not fatal. Typical when a
        // source runs on a server or on-site agent and this is the browser.
        this.running.set(s.id, {
          source: s,
          instance: { stop() {} },
          status: { ...status, state: 'down', lastError: `Connector "${s.connector}" is not available in this runtime${s.runsOn && s.runsOn !== 'browser' ? ` (runs on ${s.runsOn === 'agent' ? 'an on-site agent' : 'the server'})` : ''}` },
          windowCount: 0,
          windowStart: Date.now(),
          windowStartAt: Date.now(),
          sampledAt: {},
        });
        continue;
      }
      const r: Running = { source: s, instance: { stop() {} }, status: { ...status, state: 'ok' }, windowCount: 0, windowStart: Date.now(), windowStartAt: Date.now(), sampledAt: {} };
      this.running.set(s.id, r);
      try {
        r.instance = plugin.start({
          source: s,
          settings: resolveSettings(s.settings, this.env),
          env: this.env,
          objects: this.objects,
          emit: (e) => this.record(r, e),
          error: (m) => {
            r.status.errors++;
            r.status.lastError = m;
            r.status.state = 'degraded';
          },
          recovered: () => {
            if (r.status.state === 'degraded') r.status.state = 'ok';
            r.status.lastError = undefined;
          },
        });
      } catch (err) {
        r.status.state = 'down';
        r.status.lastError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  private record(r: Running, e: Envelope) {
    r.windowCount++;
    const now = Date.now();
    r.status.lastSeen = now;
    if (now - (r.sampledAt[e.type] ?? 0) > 1000) {
      r.sampledAt[e.type] = now;
      r.status.samples[e.type] = e;
    }
    this.onRecord(e);
  }

  tick(dt: number) {
    for (const r of this.running.values()) r.instance.tick?.(dt);
    const now = Date.now();
    for (const r of this.running.values()) {
      const span = now - r.windowStart;
      if (span >= 1000) {
        r.status.rate = Math.round((r.windowCount * 1000) / span);
        r.windowCount = 0;
        r.windowStart = now;
        if (r.status.state !== 'down' && !r.remote) {
          // Quiet is fine for one-off loads; polled sources get three intervals' grace.
          const grace = Math.max(10_000, Number(r.source.settings.pollSeconds ?? 0) * 3000);
          const silent = r.source.settings.mode !== 'once' && (r.status.lastSeen === null ? now - r.windowStartAt > grace : now - r.status.lastSeen > grace);
          r.status.state = silent || r.status.lastError ? 'degraded' : 'ok';
        }
      }
    }
  }

  /**
   * Agent-run sources are not started here: set by the platform when an agent
   * link exists (the browser demo and the server runtime). Elsewhere (the
   * agent itself) every source with a plugin runs locally.
   */
  remoteRunner = false;

  /** A record from the agent that runs this source. */
  remoteRecord(sourceId: string, e: Envelope) {
    const r = this.running.get(sourceId);
    if (!r?.remote) return false;
    this.record(r, e);
    return true;
  }

  /** Health of an agent-run source, as the agent (or the link) reports it. */
  setRemoteStatus(sourceId: string, st: Partial<Pick<SourceStatus, 'state' | 'lastError' | 'errors'>>) {
    const r = this.running.get(sourceId);
    if (!r?.remote) return;
    Object.assign(r.status, st);
    if (!st.lastError) r.status.lastError = undefined;
  }

  command(sourceId: string, name: string, args?: unknown) {
    return this.running.get(sourceId)?.instance.command?.(name, args);
  }

  status(sourceId: string): SourceStatus | undefined {
    return this.running.get(sourceId)?.status;
  }

  statuses(): SourceStatus[] {
    return [...this.running.values()].map((r) => r.status);
  }
}
