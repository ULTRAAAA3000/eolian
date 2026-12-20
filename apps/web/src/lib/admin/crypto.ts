import { safeEqual } from '../waitlist/tokens';

/** Password hashing, HMAC and TOTP for the owner admin panel. WebCrypto only (Workers + Node). */

const enc = new TextEncoder();

/** Workers cap PBKDF2 at 100,000 iterations; do not raise this without checking the runtime. */
export const PBKDF2_ITERATIONS = 100_000;

export const toB64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
export const fromB64 = (s: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const toHex = (b: Uint8Array) =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

async function pbkdf2(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

/** `pbkdf2$sha256$<iterations>$<salt b64>$<hash b64>` */
export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, iterations);
  return `pbkdf2$sha256$${iterations}$${toB64(salt)}$${toB64(hash)}`;
}

export function isPasswordHash(v: string): boolean {
  const p = v.split('$');
  return (
    p.length === 5 &&
    p[0] === 'pbkdf2' &&
    p[1] === 'sha256' &&
    /^\d{4,7}$/.test(p[2]!) &&
    p[3]!.length > 8 &&
    p[4]!.length > 8
  );
}

// A well-formed but unusable hash: wrong guesses cost the same time whatever the input.
const DUMMY = `pbkdf2$sha256$${PBKDF2_ITERATIONS}$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=`;

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const ok = isPasswordHash(stored);
  const [, , iter, salt, hash] = (ok ? stored : DUMMY).split('$');
  const got = await pbkdf2(password.slice(0, 1024), fromB64(salt!), Number(iter));
  return ok && safeEqual(toB64(got), hash!);
}

export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message))));
}

// ---- TOTP (RFC 6238: SHA-1, 6 digits, 30 s) ----

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Decode(input: string): Uint8Array<ArrayBuffer> | null {
  const s = input.replace(/[\s=-]/g, '').toUpperCase();
  if (!s || /[^A-Z2-7]/.test(s)) return null;
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export async function totpAt(secretB32: string, step: number): Promise<string> {
  const raw = base32Decode(secretB32);
  if (!raw) throw new Error('Invalid TOTP secret');
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setBigUint64(0, BigInt(step));
  const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-1' }, false, [
    'sign',
  ]);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, counter));
  const o = mac[mac.length - 1]! & 15;
  const n = ((mac[o]! & 127) << 24) | (mac[o + 1]! << 16) | (mac[o + 2]! << 8) | mac[o + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

/** The matching step (30 s counter) within one step of clock drift, or null. */
export async function verifyTotp(
  secretB32: string,
  code: string,
  nowMs: number,
): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const now = Math.floor(nowMs / 30_000);
  let found: number | null = null;
  // Check all three steps without early exit so timing does not reveal which one matched.
  for (const step of [now - 1, now, now + 1]) {
    if (safeEqual(await totpAt(secretB32, step), code) && found === null) found = step;
  }
  return found;
}
