#!/usr/bin/env node
// Generates the secret for dashboard extensions and prints exactly where to paste it.
//   node scripts/extensions-setup.mjs          EXTENSIONS_SECRET only
//   node scripts/extensions-setup.mjs --all    also WAITLIST_ADMIN_TOKEN
// Nothing is stored or sent anywhere. Run it ONCE and keep the output in a password manager:
// replacing EXTENSIONS_SECRET later disconnects every connected extension.
import { randomBytes } from 'node:crypto';

const all = process.argv.includes('--all');
const rand = () => randomBytes(32).toString('base64url');

const secrets = [
  ['EXTENSIONS_SECRET', 'seals Vane and Gladnod keys'],
  ...(all ? [['WAITLIST_ADMIN_TOKEN', 'protects /api/waitlist/flush']] : []),
].map(([name, why]) => ({ name, why, value: rand() }));

console.log('Generated values (save them in a password manager, they are not stored anywhere):\n');
for (const s of secrets) console.log(`${s.name}=${s.value}   # ${s.why}`);

console.log('\nOption A: Cloudflare dashboard');
console.log('  Workers & Pages -> eolian -> Settings -> Variables and Secrets -> Add');
console.log('  Type: Secret, Name and Value as above, then Deploy.');

console.log('\nOption B: terminal (from the repository folder, after `npx wrangler login`)');
for (const s of secrets) {
  console.log(`  printf %s '${s.value}' | npx wrangler secret put ${s.name} --name eolian`);
}

console.log(
  '\nAlso needed on the same Worker (a Variable, not a secret): SITES_DOMAIN, e.g. eolian.fyi',
);
console.log('Check: /admin -> System shows every extension setting as ok.');
console.log('Local development: copy apps/web/.dev.vars.example to apps/web/.dev.vars.');
