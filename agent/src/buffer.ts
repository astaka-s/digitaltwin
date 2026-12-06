import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Envelope } from '@platform/contracts';

/**
 * Records waiting for the platform, on disk, so nothing is lost while the
 * link is down or the agent restarts. Each record gets a sequence number;
 * the platform acknowledges batches and acknowledged files are deleted. When
 * the buffer reaches its cap the oldest file goes (and is counted as dropped).
 */
interface Segment {
  file: string;
  first: number;
  last: number;
  bytes: number;
  oldest: number;
}

const SEGMENT_BYTES = 4 * 1024 * 1024;

export class DiskBuffer {
  readonly id: string;
  private segs: Segment[] = [];
  private seq = 0;
  private acked = 0;
  /** Highest sequence already sent on this connection. */
  private sent = 0;
  dropped = 0;
  capBytes: number;
  private cache: { file: string; lines: { s: number; e: Envelope }[] } | null = null;

  constructor(private dir: string, capMb: number) {
    fs.mkdirSync(dir, { recursive: true });
    this.capBytes = capMb * 1024 * 1024;
    const idFile = path.join(dir, 'buffer-id');
    // A new buffer gets a new id, so the platform never mistakes its numbers for an old one's.
    if (!fs.existsSync(idFile)) fs.writeFileSync(idFile, crypto.randomUUID());
    this.id = fs.readFileSync(idFile, 'utf8').trim();
    const ackFile = path.join(dir, 'acked');
    this.acked = fs.existsSync(ackFile) ? Number(fs.readFileSync(ackFile, 'utf8')) || 0 : 0;
    for (const f of fs.readdirSync(dir).filter((x) => /^seg-\d+\.jsonl$/.test(x)).sort()) {
      const full = path.join(dir, f);
      const lines = this.read(full);
      if (!lines.length) {
        fs.rmSync(full);
        continue;
      }
      this.segs.push({ file: full, first: lines[0].s, last: lines.at(-1)!.s, bytes: fs.statSync(full).size, oldest: lines[0].e.time });
    }
    this.seq = Math.max(this.acked, this.segs.at(-1)?.last ?? 0);
    this.sent = this.acked;
    this.trim();
  }

  private read(file: string) {
    const out: { s: number; e: Envelope }[] = [];
    for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!l) continue;
      try {
        out.push(JSON.parse(l));
      } catch {
        // A line cut off by a power loss: skip it.
      }
    }
    return out;
  }

  add(envelopes: Envelope[]) {
    if (!envelopes.length) return;
    let seg = this.segs.at(-1);
    if (!seg || seg.bytes > SEGMENT_BYTES) {
      const file = path.join(this.dir, `seg-${String(this.seq + 1).padStart(12, '0')}.jsonl`);
      seg = { file, first: this.seq + 1, last: this.seq, bytes: 0, oldest: envelopes[0].time };
      this.segs.push(seg);
    }
    const text = envelopes.map((e) => JSON.stringify({ s: ++this.seq, e })).join('\n') + '\n';
    fs.appendFileSync(seg.file, text);
    seg.last = this.seq;
    seg.bytes += Buffer.byteLength(text);
    if (this.cache?.file === seg.file) this.cache = null;
    this.trim();
  }

  private trim() {
    let total = this.segs.reduce((n, s) => n + s.bytes, 0);
    while (total > this.capBytes && this.segs.length > 1) {
      const s = this.segs.shift()!;
      total -= s.bytes;
      this.dropped += s.last - Math.max(s.first - 1, this.acked);
      this.acked = Math.max(this.acked, s.last);
      this.sent = Math.max(this.sent, s.last);
      fs.rmSync(s.file, { force: true });
    }
  }

  /** The next batch not yet sent on this connection. */
  next(max = 500, maxBytes = 512 * 1024): { seq: number; envelopes: Envelope[] } | null {
    if (this.sent >= this.seq) return null;
    const out: Envelope[] = [];
    let bytes = 0;
    let last = this.sent;
    for (const seg of this.segs) {
      if (seg.last <= this.sent) continue;
      if (this.cache?.file !== seg.file) this.cache = { file: seg.file, lines: this.read(seg.file) };
      for (const l of this.cache.lines) {
        if (l.s <= this.sent) continue;
        const n = JSON.stringify(l.e).length;
        if (out.length && (out.length >= max || bytes + n > maxBytes)) break;
        out.push(l.e);
        bytes += n;
        last = l.s;
      }
      if (out.length >= max || bytes >= maxBytes) break;
    }
    if (!out.length) return null;
    this.sent = last;
    return { seq: last, envelopes: out };
  }

  ack(seq: number) {
    if (seq <= this.acked) return;
    this.acked = seq;
    fs.writeFileSync(path.join(this.dir, 'acked'), String(seq));
    while (this.segs.length && this.segs[0].last <= seq && this.segs.length > 1) fs.rmSync(this.segs.shift()!.file, { force: true });
    if (this.segs.length === 1 && this.segs[0].last <= seq && this.seq === seq) {
      fs.rmSync(this.segs.shift()!.file, { force: true });
      this.cache = null;
    }
  }

  /** The link dropped: whatever was sent but not acknowledged goes again. */
  rewind() {
    this.sent = this.acked;
  }

  inFlight() {
    return this.sent - this.acked;
  }

  stats() {
    const unacked = this.seq - this.acked;
    const bytes = this.segs.reduce((n, s) => n + s.bytes, 0);
    return { records: unacked, bytes, oldest: unacked ? (this.segs[0]?.oldest ?? null) : null, dropped: this.dropped, capMb: Math.round(this.capBytes / 1024 / 1024) };
  }
}
