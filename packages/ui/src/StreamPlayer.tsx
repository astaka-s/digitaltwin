import { useEffect, useRef, useState } from 'react';
import type { CameraStreamDef } from '@platform/contracts';

export type StreamState = { status: 'connecting' | 'playing' | 'error' | 'unsupported'; message?: string };

/**
 * Plays a camera stream in the browser: HLS (native or hls.js), WebRTC through
 * a WHEP endpoint, MJPEG, or a JPEG snapshot URL refreshed every few seconds.
 * RTSP cannot play in a browser; an on-site agent relays it as WebRTC or HLS.
 */
export function StreamPlayer({ stream, sub, className = '', onState }: { stream: CameraStreamDef; sub?: boolean; className?: string; onState?: (s: StreamState) => void }) {
  const url = (sub && stream.subUrl) || stream.url || '';
  const [state, setState] = useState<StreamState>({ status: 'connecting' });
  const report = useRef(onState);
  report.current = onState;
  const set = (s: StreamState) => {
    setState(s);
    report.current?.(s);
  };

  if (stream.kind === 'rtsp' || stream.kind === 'scene') {
    const msg = stream.kind === 'rtsp' ? 'RTSP does not play in a browser. Choose the on-site agent that relays it (and set the relay in the Agents tab).' : 'Simulated camera: its picture comes from the 3D site.';
    return <Note className={className} text={msg} />;
  }
  if (!url) return <Note className={className} text="No stream address yet." />;
  return (
    <div className={`relative overflow-hidden bg-black ${className}`}>
      {stream.kind === 'hls' && <Hls url={url} set={set} />}
      {stream.kind === 'webrtc' && <Whep url={url} set={set} />}
      {stream.kind === 'mjpeg' && <img src={url} alt="" className="h-full w-full object-contain" onLoad={() => set({ status: 'playing' })} onError={() => set({ status: 'error', message: 'The camera did not send a picture.' })} />}
      {stream.kind === 'snapshot' && <Snapshot url={url} every={stream.refreshSeconds ?? 2} set={set} />}
      {state.status !== 'playing' && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center p-4 text-center text-[12px] text-white/75">
          {state.status === 'connecting' ? 'Connecting…' : state.message}
        </div>
      )}
    </div>
  );
}

function Note({ text, className }: { text: string; className: string }) {
  return <div className={`grid place-items-center bg-black/80 p-4 text-center text-[12px] text-white/70 ${className}`}>{text}</div>;
}

type Setter = (s: StreamState) => void;

function Hls({ url, set }: { url: string; set: Setter }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current!;
    let destroy = () => {};
    let cancelled = false;
    const playing = () => set({ status: 'playing' });
    v.addEventListener('playing', playing);
    if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = url;
      v.onerror = () => set({ status: 'error', message: 'The HLS stream could not be played.' });
    } else {
      void import('hls.js').then(({ default: Hls }) => {
        if (cancelled) return;
        if (!Hls.isSupported()) return set({ status: 'unsupported', message: 'This browser cannot play HLS.' });
        const h = new Hls({ liveSyncDurationCount: 2, lowLatencyMode: true });
        h.on(Hls.Events.ERROR, (_e, d) => d.fatal && set({ status: 'error', message: `HLS: ${d.details}` }));
        h.loadSource(url);
        h.attachMedia(v);
        destroy = () => h.destroy();
      });
    }
    void v.play().catch(() => {});
    return () => {
      cancelled = true;
      v.removeEventListener('playing', playing);
      destroy();
      v.removeAttribute('src');
    };
  }, [url]);
  return <video ref={ref} muted autoPlay playsInline className="h-full w-full object-contain" />;
}

/** WebRTC-HTTP Egress Protocol: POST an SDP offer, get the answer back. Lowest delay. */
function Whep({ url, set }: { url: string; set: Setter }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const pc = new RTCPeerConnection();
    let resource: string | null = null;
    let closed = false;
    pc.addTransceiver('video', { direction: 'recvonly' });
    pc.addTransceiver('audio', { direction: 'recvonly' });
    pc.ontrack = (e) => {
      const v = ref.current;
      if (v && e.streams[0] && v.srcObject !== e.streams[0]) {
        v.srcObject = e.streams[0];
        void v.play().catch(() => {});
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') set({ status: 'error', message: 'The WebRTC connection failed.' });
    };
    (async () => {
      try {
        await pc.setLocalDescription(await pc.createOffer());
        // Wait briefly for candidates so the offer works without trickle ICE.
        await new Promise<void>((r) => {
          if (pc.iceGatheringState === 'complete') return r();
          const t = setTimeout(r, 1500);
          pc.onicegatheringstatechange = () => pc.iceGatheringState === 'complete' && (clearTimeout(t), r());
        });
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/sdp' }, body: pc.localDescription!.sdp });
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        const loc = res.headers.get('Location');
        resource = loc ? new URL(loc, url).href : null;
        if (!closed) await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
      } catch (e) {
        if (!closed) set({ status: 'error', message: `WebRTC: ${e instanceof Error ? e.message : e}` });
      }
    })();
    return () => {
      closed = true;
      pc.close();
      if (resource) void fetch(resource, { method: 'DELETE' }).catch(() => {});
    };
  }, [url]);
  return <video ref={ref} muted autoPlay playsInline onPlaying={() => set({ status: 'playing' })} className="h-full w-full object-contain" />;
}

function Snapshot({ url, every, set }: { url: string; every: number; set: Setter }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setN((x) => x + 1), Math.max(0.5, every) * 1000);
    return () => clearInterval(id);
  }, [every]);
  const src = `${url}${url.includes('?') ? '&' : '?'}_t=${n}`;
  return <img src={src} alt="" className="h-full w-full object-contain" onLoad={() => set({ status: 'playing' })} onError={() => set({ status: 'error', message: 'The snapshot address did not return a picture.' })} />;
}
