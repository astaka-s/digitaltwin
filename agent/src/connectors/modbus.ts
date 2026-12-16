import ModbusRTU from 'modbus-serial';
import type { Connector } from '@platform/runtime';
import type { Envelope, StreamDef } from '@platform/contracts';
import { inferFields } from '@platform/runtime';
import { DeviceHealth, errMsg, healthEvery, healthOn, lines, manifest, num, str } from './shared';

/**
 * Modbus TCP: reads the listed registers every few seconds and sends one
 * record per read. Addresses use the usual 5-digit convention: 4xxxx holding,
 * 3xxxx input registers, 0xxxx coils, 1xxxx discrete inputs.
 */
type Kind = 'holding' | 'input' | 'coil' | 'discrete';
type Type = 'bool' | 'int16' | 'uint16' | 'int32' | 'uint32' | 'float32';
interface Reg {
  field: string;
  kind: Kind;
  offset: number;
  type: Type;
  scale: number;
}

export function parseRegisters(text: string): Reg[] {
  return lines(text).map(({ field, spec, line }) => {
    const m = spec.match(/^(\d{1,6})\s*(?::\s*(bool|int16|uint16|int32|uint32|float32))?\s*(?:\*\s*(-?[\d.]+(?:e-?\d+)?))?$/i);
    if (!m) throw new Error(`Line ${line}: write field = 40001 : float32 * 0.1`);
    const addr = Number(m[1]);
    const lead = m[1].length >= 5 ? Number(m[1][0]) : 4;
    const kind: Kind | undefined = ({ 4: 'holding', 3: 'input', 0: 'coil', 1: 'discrete' } as Record<number, Kind>)[lead];
    if (!kind) throw new Error(`Line ${line}: ${m[1]} is not a Modbus address (4xxxx, 3xxxx, 0xxxx or 1xxxx).`);
    const offset = (m[1].length >= 5 ? addr % 10 ** (m[1].length - 1) : addr) - 1;
    if (offset < 0) throw new Error(`Line ${line}: addresses start at 1 (e.g. 40001).`);
    const type = ((m[2]?.toLowerCase() as Type) ?? (kind === 'coil' || kind === 'discrete' ? 'bool' : 'uint16')) as Type;
    if ((kind === 'coil' || kind === 'discrete') && type !== 'bool') throw new Error(`Line ${line}: coils and discrete inputs are bool.`);
    return { field, kind, offset, type, scale: m[3] ? Number(m[3]) : 1 };
  });
}

const words = (t: Type) => (t === 'int32' || t === 'uint32' || t === 'float32' ? 2 : 1);

function decode(r: Reg, data: number[] | boolean[], at: number, little: boolean): number | boolean {
  if (r.type === 'bool') return Boolean(data[at]);
  const w = data as number[];
  const b = Buffer.alloc(4);
  if (words(r.type) === 1) {
    b.writeUInt16BE(w[at] & 0xffff, 0);
    const v = r.type === 'int16' ? b.readInt16BE(0) : b.readUInt16BE(0);
    return Math.round(v * r.scale * 1e6) / 1e6;
  }
  const [hi, lo] = little ? [w[at + 1], w[at]] : [w[at], w[at + 1]];
  b.writeUInt16BE(hi & 0xffff, 0);
  b.writeUInt16BE(lo & 0xffff, 2);
  const v = r.type === 'float32' ? b.readFloatBE(0) : r.type === 'int32' ? b.readInt32BE(0) : b.readUInt32BE(0);
  return Math.round(v * r.scale * 1e6) / 1e6;
}

/** Group registers of one kind into contiguous reads (at most 120 words each). */
async function readAll(c: ModbusRTU, regs: Reg[], little: boolean) {
  const out: Record<string, number | boolean> = {};
  for (const kind of ['holding', 'input', 'coil', 'discrete'] as Kind[]) {
    const list = regs.filter((r) => r.kind === kind).sort((a, b) => a.offset - b.offset);
    let i = 0;
    while (i < list.length) {
      const start = list[i].offset;
      let end = start + words(list[i].type);
      let j = i + 1;
      while (j < list.length && list[j].offset + words(list[j].type) - start <= 120 && list[j].offset - end < 8) {
        end = Math.max(end, list[j].offset + words(list[j].type));
        j++;
      }
      const n = end - start;
      const res =
        kind === 'holding' ? await c.readHoldingRegisters(start, n) : kind === 'input' ? await c.readInputRegisters(start, n) : kind === 'coil' ? await c.readCoils(start, n) : await c.readDiscreteInputs(start, n);
      for (const r of list.slice(i, j)) out[r.field] = decode(r, res.data as number[] | boolean[], r.offset - start, little);
      i = j;
    }
  }
  return out;
}

async function connect(s: Record<string, unknown>) {
  const host = str(s.host).trim();
  if (!host) throw new Error('Enter the device host.');
  const c = new ModbusRTU();
  c.setTimeout(4000);
  await c.connectTCP(host, { port: num(s.port, 502) });
  c.setID(num(s.unitId, 1));
  return c;
}

/** A Modbus exception (illegal address, device busy…) means the device answered: it is online, the request was wrong. */
const exceptionOf = (e: unknown): number | undefined => {
  const code = (e as { modbusCode?: unknown })?.modbusCode;
  return typeof code === 'number' ? code : undefined;
};

/** Registers to read, or none for health only (then one holding register is read as a probe). */
function registersOf(s: Record<string, unknown>): Reg[] {
  const regs = parseRegisters(str(s.registers));
  if (!regs.length && !healthOn(s)) throw new Error('List at least one register, or switch on the health report.');
  return regs;
}
const PROBE: Reg[] = [{ field: 'probe', kind: 'holding', offset: 0, type: 'uint16', scale: 1 }];

export const HEALTH_FIELDS = ['online', 'responseMs', 'errors', 'consecutiveFailures', 'lastError', 'lastGoodAt', 'onlineForS', 'exceptionCode'];

const close = (c: ModbusRTU | null) => new Promise<void>((r) => (c?.isOpen ? c.close(() => r()) : r()));

export const modbusConnector: Connector = {
  manifest: manifest('modbus'),
  start(ctx) {
    const s = ctx.settings;
    const regs = registersOf(s);
    const little = str(s.wordOrder) === 'little';
    const subject = str(s.subject) || undefined;
    const health = new DeviceHealth();
    const every = healthEvery(s);
    let exceptionCode: number | null = null;
    const report = () => {
      if (healthOn(s) && health.due(every)) ctx.emit({ source: ctx.source.id, type: 'health', subject, time: Date.now(), data: health.record({ exceptionCode }) });
    };
    let c: ModbusRTU | null = null;
    let busy = false;
    let stopped = false;
    const poll = async () => {
      if (busy || stopped) return;
      busy = true;
      const t0 = Date.now();
      try {
        c ??= await connect(s);
        const data = await readAll(c, regs.length ? regs : PROBE, little);
        if (stopped) return;
        health.ok(Date.now() - t0);
        exceptionCode = null;
        if (regs.length) ctx.emit({ source: ctx.source.id, type: 'registers', subject, time: Date.now(), data });
        ctx.recovered();
      } catch (e) {
        if (stopped) return;
        const code = exceptionOf(e);
        if (code !== undefined) {
          // The device answered, with an error: online, but the registers are wrong.
          health.ok(Date.now() - t0);
          exceptionCode = code;
          if (regs.length) ctx.error(`The device refused the read (Modbus exception ${code}): ${errMsg(e)}`);
          else ctx.recovered();
        } else {
          health.fail(e);
          ctx.error(errMsg(e));
          const old = c;
          c = null;
          await close(old).catch(() => {});
        }
      } finally {
        busy = false;
        if (!stopped) report();
      }
    };
    void poll();
    const id = setInterval(poll, Math.max(0.2, num(s.pollSeconds, 2)) * 1000);
    return {
      stop() {
        stopped = true;
        clearInterval(id);
        void close(c);
      },
    };
  },
  async test(s) {
    const t0 = Date.now();
    let c: ModbusRTU | null = null;
    try {
      const regs = registersOf(s);
      c = await connect(s);
      if (!regs.length) {
        try {
          await readAll(c, PROBE, false);
        } catch (e) {
          if (exceptionOf(e) === undefined) throw e;
        }
        const ms = Date.now() - t0;
        return { ok: true, latencyMs: ms, message: `The device answers (${ms} ms). Its health is reported every ${healthEvery(s) / 1000} s.` };
      }
      const data = await readAll(c, regs, str(s.wordOrder) === 'little');
      const ms = Date.now() - t0;
      const show = Object.entries(data).slice(0, 4).map(([k, v]) => `${k} ${v}`).join(', ');
      return { ok: true, latencyMs: ms, message: `Connected in ${ms} ms · ${regs.length} register${regs.length === 1 ? '' : 's'} read${show ? `: ${show}` : ''}` };
    } catch (e) {
      return { ok: false, message: errMsg(e) };
    } finally {
      await close(c).catch(() => {});
    }
  },
  async discover(s) {
    const t0 = Date.now();
    const c = await connect(s);
    try {
      const regs = registersOf(s);
      const subject = str(s.subject) || undefined;
      const streams: StreamDef[] = [];
      const samples: Envelope[] = [];
      if (regs.length) {
        const data = await readAll(c, regs, str(s.wordOrder) === 'little');
        streams.push({ id: 'registers', label: 'Registers', rateHz: 1 / Math.max(0.2, num(s.pollSeconds, 2)), fields: inferFields([data]) });
        samples.push({ source: 'preview', type: 'registers', subject, time: Date.now(), data });
      }
      if (healthOn(s)) {
        const h = new DeviceHealth();
        h.ok(Date.now() - t0);
        const data = h.record({ exceptionCode: null });
        streams.push({ id: 'health', label: 'PLC health', description: 'Whether the device answers, how fast, and its errors.', rateHz: 1000 / healthEvery(s), fields: inferFields([{ ...data, exceptionCode: 0, lastGoodAt: new Date().toISOString() }]) });
        samples.push({ source: 'preview', type: 'health', subject, time: Date.now(), data });
      }
      return { streams, samples };
    } finally {
      await close(c);
    }
  },
};
