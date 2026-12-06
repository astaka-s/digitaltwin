import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The agent's identity: an ECDSA P-256 key made on first start and kept in
 * the data volume. The platform pairs the public key's fingerprint; the
 * private key never leaves this machine. Replacing the volume means pairing
 * again.
 */
export interface Identity {
  publicKey: string;
  fingerprint: string;
  sign(text: string): string;
}

export function loadIdentity(dir: string): Identity {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'agent-key.pem');
  let priv: crypto.KeyObject;
  if (fs.existsSync(file)) priv = crypto.createPrivateKey(fs.readFileSync(file));
  else {
    const kp = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    priv = kp.privateKey;
    fs.writeFileSync(file, priv.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  }
  const spki = crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' });
  return {
    publicKey: spki.toString('base64'),
    fingerprint: crypto.createHash('sha256').update(spki).digest('hex'),
    // WebCrypto verifies the raw r||s form (IEEE P1363), not DER.
    sign: (text) => crypto.sign('sha256', Buffer.from(text), { key: priv, dsaEncoding: 'ieee-p1363' }).toString('base64'),
  };
}

export const showFingerprint = (fp: string) => fp.slice(0, 32).toUpperCase().match(/.{4}/g)!.join(' ');
