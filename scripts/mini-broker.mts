/**
 * The smallest MQTT broker that serves the tests: CONNECT, SUBSCRIBE (with +
 * and #), PUBLISH at QoS 0, PING, DISCONNECT, over plain TCP on 127.0.0.1.
 * Not for anything else.
 */
import net from 'node:net';
import mqttPacket from 'mqtt-packet';

const matches = (filter: string, topic: string) => {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
};

export function startMiniBroker(): Promise<{ url: string; close: () => Promise<void>; published: { topic: string; payload: string }[] }> {
  const clients = new Set<{ sock: net.Socket; subs: string[] }>();
  const published: { topic: string; payload: string }[] = [];
  const server = net.createServer((sock) => {
    const c = { sock, subs: [] as string[] };
    clients.add(c);
    const parser = mqttPacket.parser({ protocolVersion: 4 });
    const send = (p: object) => sock.writable && sock.write(mqttPacket.generate(p as mqttPacket.Packet));
    parser.on('packet', (p: mqttPacket.Packet) => {
      if (p.cmd === 'connect') send({ cmd: 'connack', returnCode: 0, sessionPresent: false });
      else if (p.cmd === 'subscribe') {
        c.subs.push(...p.subscriptions.map((s) => s.topic));
        send({ cmd: 'suback', messageId: p.messageId, granted: p.subscriptions.map(() => 0) });
      } else if (p.cmd === 'publish') {
        const payload = Buffer.from(p.payload as Buffer).toString();
        published.push({ topic: p.topic, payload });
        for (const o of clients) if (o.subs.some((f) => matches(f, p.topic))) o.sock.writable && o.sock.write(mqttPacket.generate({ cmd: 'publish', topic: p.topic, payload, qos: 0, retain: false, dup: false } as mqttPacket.Packet));
      } else if (p.cmd === 'pingreq') send({ cmd: 'pingresp' });
      else if (p.cmd === 'disconnect') sock.end();
    });
    sock.on('data', (d) => parser.parse(d));
    sock.on('close', () => clients.delete(c));
    sock.on('error', () => clients.delete(c));
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port;
      resolve({
        url: `mqtt://127.0.0.1:${port}`,
        published,
        close: () =>
          new Promise((r) => {
            for (const c of clients) c.sock.destroy();
            server.close(() => r());
          }),
      });
    }),
  );
}
