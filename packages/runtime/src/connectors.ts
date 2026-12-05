import type { ConnectorManifest, Envelope, SourceDef, SourceStatus } from '@platform/contracts';

export interface ConnectorContext {
  source: SourceDef;
  emit(e: Envelope): void;
  error(message: string): void;
}

export interface ConnectorInstance {
  /** Called every runtime tick with seconds elapsed (connectors that simulate or poll). */
  tick?(dt: number): void;
  /** Connector-specific commands (e.g. the simulator's fault injection). */
  command?(name: string, args?: unknown): unknown;
  stop(): void;
}

/** A connector plugin: a manifest plus a way to start it for one configured source. */
export interface Connector {
  manifest: ConnectorManifest;
  start(ctx: ConnectorContext): ConnectorInstance;
}

interface Running {
  source: SourceDef;
  instance: ConnectorInstance;
  status: SourceStatus;
  windowCount: number;
  windowStart: number;
  sampledAt: Record<string, number>;
}

/** Runs the configured sources through their connector plugins and tracks their health. */
export class ConnectorHost {
  private plugins = new Map<string, Connector>();
  private running = new Map<string, Running>();

  constructor(private onRecord: (e: Envelope) => void) {}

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
      if (!want.has(id) || JSON.stringify(want.get(id)!.settings) !== JSON.stringify(r.source.settings)) {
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
      const plugin = this.plugins.get(s.connector);
      if (!plugin) {
        // Known source, missing plugin: reported, not fatal.
        this.running.set(s.id, {
          source: s,
          instance: { stop() {} },
          status: { ...status, state: 'down', lastError: `Connector "${s.connector}" is not installed` },
          windowCount: 0,
          windowStart: Date.now(),
          sampledAt: {},
        });
        continue;
      }
      const r: Running = { source: s, instance: { stop() {} }, status: { ...status, state: 'ok' }, windowCount: 0, windowStart: Date.now(), sampledAt: {} };
      this.running.set(s.id, r);
      r.instance = plugin.start({
        source: s,
        emit: (e) => this.record(r, e),
        error: (m) => {
          r.status.errors++;
          r.status.lastError = m;
          r.status.state = 'degraded';
        },
      });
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
        if (r.status.state !== 'down') {
          const silent = r.status.lastSeen === null || now - r.status.lastSeen > 10_000;
          r.status.state = silent ? 'degraded' : r.status.errors && r.status.state === 'degraded' ? 'degraded' : 'ok';
        }
      }
    }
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
