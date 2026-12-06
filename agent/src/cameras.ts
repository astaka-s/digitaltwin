import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentCameraStatus, AgentConfig } from '@platform/contracts';
import { log } from './log';

/**
 * Site cameras: ffmpeg pulls each RTSP stream and cuts it into short HLS
 * segments, which go up the agent's link to the relay; browsers play them
 * from there. The video is copied, not re-encoded, unless the camera is set
 * to transcode (needed for H.265 cameras, since browsers play H.264).
 */
type Cam = AgentConfig['cameras'][number];

interface Running {
  cam: Cam;
  key: string;
  dir: string;
  proc: ChildProcess | null;
  sent: Set<string>;
  status: AgentCameraStatus;
  timer: ReturnType<typeof setInterval>;
  restart: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
  backoff: number;
  stderr: string;
}

export class Cameras {
  private running = new Map<string, Running>();

  constructor(
    private dir: string,
    private secret: (name: string) => string | undefined,
    /** Upload one file (segment or playlist); false when the link is down. */
    private upload: (camera: string, name: string, body: Buffer) => boolean,
    private ffmpeg = process.env.TWIN_FFMPEG ?? 'ffmpeg',
  ) {}

  sync(cams: Cam[]) {
    const want = new Map(cams.map((c) => [c.id, c]));
    for (const [id, r] of this.running) {
      const c = want.get(id);
      if (!c || this.keyOf(c) !== r.key) this.stop(id);
    }
    for (const c of cams) if (!this.running.has(c.id)) this.start(c);
  }

  private keyOf(c: Cam) {
    return JSON.stringify([c.url, c.username, c.password, c.transcode]);
  }

  private url(c: Cam) {
    const u = new URL(c.url);
    if (c.username) u.username = encodeURIComponent(c.username);
    const pw = c.password ? this.secret(c.password.secret) : undefined;
    if (pw) u.password = encodeURIComponent(pw);
    return u.toString();
  }

  private start(cam: Cam) {
    const dir = path.join(this.dir, cam.id);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const r: Running = {
      cam,
      key: this.keyOf(cam),
      dir,
      proc: null,
      sent: new Set(),
      status: { state: 'starting', lastSegmentAt: null, segments: 0 },
      timer: setInterval(() => this.scan(r), 500),
      restart: null,
      stopped: false,
      backoff: 2000,
      stderr: '',
    };
    this.running.set(cam.id, r);
    this.spawn(r);
  }

  private spawn(r: Running) {
    let url: string;
    try {
      url = this.url(r.cam);
    } catch {
      r.status = { ...r.status, state: 'down', error: 'The camera address is not a valid rtsp:// URL.' };
      return;
    }
    const video = r.cam.transcode ? ['-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-g', '50', '-sc_threshold', '0'] : ['-c:v', 'copy'];
    const args = [
      '-hide_banner', '-loglevel', 'info', '-nostats',
      '-rtsp_transport', 'tcp', '-timeout', '10000000',
      '-i', url,
      '-map', '0:v:0', ...video, '-an',
      '-f', 'hls', '-hls_time', '2', '-hls_list_size', '6',
      '-hls_flags', 'delete_segments+omit_endlist+independent_segments',
      '-hls_segment_filename', path.join(r.dir, 'seg-%06d.ts'),
      path.join(r.dir, 'index.m3u8'),
    ];
    r.stderr = '';
    const p = spawn(this.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    r.proc = p;
    p.stderr!.on('data', (d: Buffer) => {
      r.stderr = (r.stderr + d.toString()).slice(-2000);
      const codec = d.toString().match(/Stream #0:\d+.*?: Video: (\w+)/);
      if (codec && !r.status.codec) r.status.codec = codec[1];
    });
    p.on('error', (e) => {
      r.status = { ...r.status, state: 'down', error: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'ffmpeg is not installed on the agent.' : e.message };
    });
    p.on('exit', (code) => {
      r.proc = null;
      if (r.stopped) return;
      const why = r.stderr.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? `ffmpeg stopped (${code})`;
      const msg = /401|Unauthorized/i.test(why) ? 'The camera refused the username or password.' : /Connection refused|timed out|No route/i.test(why) ? `Cannot reach the camera: ${why}` : why;
      if (r.status.state !== 'down' || r.status.error !== msg) log.warn(`camera ${r.cam.id}: ${msg}`);
      r.status = { ...r.status, state: 'down', error: msg };
      r.restart = setTimeout(() => {
        r.restart = null;
        if (!r.stopped) this.spawn(r);
      }, r.backoff);
      r.backoff = Math.min(60_000, r.backoff * 2);
    });
    log.info(`camera ${r.cam.id}: starting ${r.cam.transcode ? '(transcoding to H.264)' : '(copying video)'}`);
  }

  private scan(r: Running) {
    let files: string[];
    try {
      files = fs.readdirSync(r.dir);
    } catch {
      return;
    }
    const playlist = path.join(r.dir, 'index.m3u8');
    if (!fs.existsSync(playlist)) return;
    let text: string;
    try {
      text = fs.readFileSync(playlist, 'utf8');
    } catch {
      return;
    }
    const listed = text.split('\n').filter((l) => l.endsWith('.ts'));
    let fresh = false;
    for (const name of listed) {
      if (r.sent.has(name) || !files.includes(name)) continue;
      const body = fs.readFileSync(path.join(r.dir, name));
      if (!this.upload(r.cam.id, name, body)) return;
      r.sent.add(name);
      r.status.segments++;
      r.status.lastSegmentAt = Date.now();
      fresh = true;
    }
    for (const n of r.sent) if (!listed.includes(n)) r.sent.delete(n);
    if (fresh) {
      // The playlist only after its segments, so players never ask for one the relay lacks.
      this.upload(r.cam.id, 'index.m3u8', Buffer.from(text));
      r.backoff = 2000;
      if (r.status.state !== 'ok') log.info(`camera ${r.cam.id}: streaming${r.status.codec ? ` (${r.status.codec})` : ''}`);
      r.status = { ...r.status, state: 'ok', error: r.status.codec === 'hevc' && !r.cam.transcode ? 'H.265 video: most browsers cannot play it. Turn on transcoding for this camera.' : undefined };
    } else if (r.status.state === 'ok' && r.status.lastSegmentAt && Date.now() - r.status.lastSegmentAt > 15_000) {
      r.status = { ...r.status, state: 'down', error: 'No video for 15 s.' };
    }
  }

  /** Re-send what the relay may have lost (after the link comes back). */
  resend() {
    for (const r of this.running.values()) r.sent.clear();
  }

  private stop(id: string) {
    const r = this.running.get(id);
    if (!r) return;
    r.stopped = true;
    clearInterval(r.timer);
    if (r.restart) clearTimeout(r.restart);
    r.proc?.kill('SIGTERM');
    this.running.delete(id);
    fs.rmSync(r.dir, { recursive: true, force: true });
  }

  stopAll() {
    for (const id of [...this.running.keys()]) this.stop(id);
  }

  statuses(): Record<string, AgentCameraStatus> {
    return Object.fromEntries([...this.running].map(([k, r]) => [k, { ...r.status }]));
  }

  urls() {
    return [...this.running.values()].map((r) => r.cam);
  }
}
