#!/usr/bin/env node
// Generates the secrets for the owner admin panel (docs/admin.md).
//   node scripts/admin-setup.mjs            asks for a password (hidden), prints the values
//   node scripts/admin-setup.mjs --totp     also prints a TOTP secret and an otpauth:// link
// Nothing is stored or sent anywhere: copy the printed values into Worker secrets.
import { webcrypto as crypto, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

const ITER = 100_000; // Workers cap PBKDF2 at 100,000
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b64 = (u8) => Buffer.from(u8).toString('base64');

function base32(bytes) {
  let bits = 0,
    value = 0,
    out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return bits > 0 ? out + B32[(value << (5 - bits)) & 31] : out;
}

function ask(question) {
  let muted = false;
  const out = new Writable({
    write(chunk, _e, cb) {
      if (!muted) process.stdout.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input: process.stdin, output: out, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (a) => {
      rl.close();
      process.stdout.write('\n');
      resolve(a);
    });
    muted = true;
  });
}

const password = await ask('Admin password (min 12 characters, input hidden): ');
if (password.length < 12) {
  console.error('Too short: use at least 12 characters.');
  process.exit(1);
}
const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey(
  'raw',
  new TextEncoder().encode(password),
  'PBKDF2',
  false,
  ['deriveBits'],
);
const bits = new Uint8Array(
  await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER },
    key,
    256,
  ),
);

console.log(
  '\nSet these as Worker secrets (Cloudflare dashboard > Worker "eolian" > Settings > Variables and Secrets):\n',
);
console.log(`ADMIN_PASSWORD_HASH=pbkdf2$sha256$${ITER}$${b64(salt)}$${b64(bits)}`);
console.log(`ADMIN_SESSION_SECRET=${randomBytes(32).toString('base64url')}`);
if (process.argv.includes('--totp')) {
  const secret = base32(randomBytes(20));
  console.log(`ADMIN_TOTP_SECRET=${secret}`);
  console.log(
    `\nAdd to your authenticator app: otpauth://totp/Eolian%20admin?secret=${secret}&issuer=Eolian`,
  );
}
console.log('\nAlso set ADMIN_USERNAME (any name, 3+ characters) and the two Turnstile keys.\n');
