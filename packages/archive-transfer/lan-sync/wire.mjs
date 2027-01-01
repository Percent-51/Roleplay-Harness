import http from 'node:http';
import { isIPv4 } from 'node:net';
import { createCipheriv, createDecipheriv, createHmac, createPublicKey, diffieHellman,
  generateKeyPairSync, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { digest } from '../bundle.mjs';

const frame = 65536;
export const error = code => Object.assign(new Error(code), { code });
export function check(value, code = 'LAN_INPUT') { if (!value) throw error(code); }
export function clean(cause) {
  return error(/^(?:TRANSFER|LAN)_[A-Z_]{1,40}$/.test(cause?.code) ? cause.code : 'LAN_STORAGE');
}
export function address(host, port, bind = false) {
  check(isIPv4(host) && /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host) &&
    Number.isInteger(port) && port >= (bind ? 0 : 1) && port <= 65535, 'LAN_ADDRESS');
}
export function limits({ maxBytes = 16 * 1024 ** 2, timeoutMs = 15000 }) {
  check(Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= 16 * 1024 ** 2 &&
    Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 15000, 'LAN_LIMIT');
  return { maxBytes, timeoutMs };
}
export function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return { publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), privateKey };
}
export function fingerprint({ publicKey }) {
  check(typeof publicKey === 'string' && /^[\w-]{59}$/.test(publicKey));
  return digest(publicKey).slice(0, 32).match(/.{4}/g).join('-');
}
export function derive(secret, salt, label) {
  return Buffer.from(hkdfSync('sha256', secret, salt, 'RPH-LAN-1/' + label, 32));
}
export function exchange(privateKey, key) {
  fingerprint({ publicKey: key });
  try {
    const publicKey = createPublicKey({ key: Buffer.from(key, 'base64url'), format: 'der', type: 'spki' });
    check(publicKey.asymmetricKeyType === 'x25519', 'LAN_AUTH');
    return derive(diffieHellman({ privateKey, publicKey }), '', 'pair');
  } catch { throw error('LAN_AUTH'); }
}
export function session(shared, seed) {
  return { key: derive(shared, seed, 'data'), auth: derive(shared, seed, 'auth'), seq: 0 };
}
export function proof({ auth }, path, seq, body) {
  return createHmac('sha256', auth).update('POST ' + path + ':' + seq + ':').update(body).digest('base64url');
}
export function same(a, b) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// One authenticated envelope. No plaintext reaches the importer before final().
export function seal(key, label, meta, payload = Buffer.alloc(0)) {
  const header = Buffer.from(JSON.stringify(meta));
  check(header.length <= frame, 'LAN_LIMIT');
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(label));
  const size = Buffer.alloc(4); size.writeUInt32BE(header.length);
  const chunks = [iv, cipher.update(size), cipher.update(header)];
  for (let at = 0; at < payload.length; at += frame) {
    const part = payload.subarray(at, at + frame);
    size.writeUInt32BE(part.length);
    chunks.push(cipher.update(size), cipher.update(part));
  }
  return Buffer.concat([...chunks, cipher.final(), cipher.getAuthTag()]);
}
export function open(key, label, input, limit) {
  try {
    check(input.length >= 32, 'LAN_INTEGRITY');
    const decipher = createDecipheriv('aes-256-gcm', key, input.subarray(0, 12));
    decipher.setAAD(Buffer.from(label)); decipher.setAuthTag(input.subarray(-16));
    const bytes = Buffer.concat([decipher.update(input.subarray(12, -16)), decipher.final()]);
    const length = bytes.readUInt32BE();
    check(length <= frame && length + 4 <= bytes.length, 'LAN_LIMIT');
    const meta = JSON.parse(bytes.toString('utf8', 4, 4 + length));
    const parts = [];
    let total = 0;
    for (let at = 4 + length; at < bytes.length;) {
      const n = bytes.readUInt32BE(at); at += 4; total += n;
      check(n > 0 && n <= frame && total <= limit && parts.length < Math.ceil(limit / frame), 'LAN_LIMIT');
      check(at + n <= bytes.length, 'LAN_INTEGRITY');
      parts.push(bytes.subarray(at, at + n)); at += n;
    }
    return { meta, payload: Buffer.concat(parts, total) };
  } catch (cause) { throw error(cause.code === 'LAN_LIMIT' ? 'LAN_LIMIT' : 'LAN_INTEGRITY'); }
}

export async function readBody(stream, limit) {
  const size = Number(stream.headers['content-length']);
  check(!stream.headers['transfer-encoding'] && !stream.headers['content-encoding'] &&
    Number.isSafeInteger(size) && size >= 0 && size <= limit + frame + 32 + 4 * Math.ceil(limit / frame), 'LAN_LIMIT');
  const bytes = Buffer.alloc(size);
  let at = 0;
  for await (const part of stream) {
    check(at + part.length <= size, 'LAN_LIMIT');
    at += part.copy(bytes, at);
  }
  check(stream.complete && at === size, 'LAN_DISCONNECTED');
  return bytes;
}
export function send(res, body, status = 200) {
  res.writeHead(status, { 'Content-Length': body.length, 'Content-Type': 'application/octet-stream',
    'Cache-Control': 'no-store', Connection: 'close' });
  res.end(body);
}
export async function request({ host, port }, path, body, headers, { timeoutMs, maxBytes }, signal) {
  address(host, port);
  const timeout = AbortSignal.timeout(timeoutMs);
  const controller = signal ? AbortSignal.any([timeout, signal]) : timeout;
  try {
    const response = await new Promise((resolve, reject) => {
      const req = http.request({ host, port, path, family: 4, agent: false, signal: controller,
        method: body ? 'POST' : 'GET', headers: { 'Content-Length': body?.length ?? 0, ...headers } }, resolve);
      req.on('error', reject); req.end(body);
    });
    const data = await readBody(response, path === '/v1/get' ? maxBytes : 0);
    if (response.statusCode !== 200) {
      const code = data.toString();
      throw error(/^LAN_[A-Z_]{1,32}$/.test(code) ? code : 'LAN_AUTH');
    }
    return data;
  } catch (cause) {
    if (timeout.aborted) throw error('LAN_TIMEOUT');
    if (cause.code?.startsWith('LAN_')) throw cause;
    throw error('LAN_DISCONNECTED');
  }
}
export async function readInvite({ host, port }) {
  const data = await request({ host, port }, '/v1/invite', null, {}, limits({}));
  const invite = { host, port, publicKey: data.toString() };
  fingerprint(invite);
  return invite;
}
