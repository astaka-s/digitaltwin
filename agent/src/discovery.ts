import dgram from 'node:dgram';
import crypto from 'node:crypto';
import type { FoundCamera } from '@platform/contracts';

/**
 * Finds ONVIF cameras on the site network with a WS-Discovery probe
 * (UDP multicast 239.255.255.250:3702). In Docker this only works with
 * host networking (network_mode: host), since multicast does not cross
 * the bridge network.
 */
export function findCameras(seconds = 4): Promise<FoundCamera[]> {
  return new Promise((resolve) => {
    const found = new Map<string, FoundCamera>();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const id = crypto.randomUUID();
    const probe = `<?xml version="1.0" encoding="UTF-8"?>
<e:Envelope xmlns:e="http://www.w3.org/2003/05/soap-envelope" xmlns:w="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl">
<e:Header><w:MessageID>uuid:${id}</w:MessageID><w:To e:mustUnderstand="true">urn:schemas-xmlsoap-org:ws:2005:04:discovery</w:To><w:Action e:mustUnderstand="true">http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</w:Action></e:Header>
<e:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></e:Body></e:Envelope>`;
    sock.on('message', (msg, rinfo) => {
      const x = msg.toString();
      const xaddrs = (x.match(/<[\w:]*XAddrs>([^<]*)</)?.[1] ?? '').trim().split(/\s+/).filter(Boolean);
      const scopes = (x.match(/<[\w:]*Scopes[^>]*>([^<]*)</)?.[1] ?? '').trim().split(/\s+/);
      const scope = (k: string) => {
        const s = scopes.find((v) => v.includes(`onvif.org/${k}/`));
        return s ? decodeURIComponent(s.split(`/${k}/`)[1]) : undefined;
      };
      found.set(rinfo.address, { address: rinfo.address, xaddrs, name: scope('name'), hardware: scope('hardware'), location: scope('location') });
    });
    sock.on('error', () => {
      sock.close();
      resolve([...found.values()]);
    });
    sock.bind(0, () => {
      const b = Buffer.from(probe);
      sock.send(b, 3702, '239.255.255.250');
      setTimeout(() => sock.send(b, 3702, '239.255.255.250'), 500);
    });
    setTimeout(() => {
      try {
        sock.close();
      } catch {
        // already closed
      }
      resolve([...found.values()].sort((a, b) => a.address.localeCompare(b.address, undefined, { numeric: true })));
    }, Math.min(15, Math.max(2, seconds)) * 1000);
  });
}
