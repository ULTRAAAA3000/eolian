// Tells Bing and the other IndexNow engines which public pages exist. Bing's index also feeds
// ChatGPT search and Copilot. Run by .github/workflows/indexnow.yml, or: node scripts/indexnow.mjs
/* global fetch */
const BASE = 'https://eolian.app';
// Public by design: the same value is served at /<key>.txt.
const KEY = '815e97b80413a97b3c8d925902f6a29f';

const keyRes = await fetch(`${BASE}/${KEY}.txt`);
if (!keyRes.ok || (await keyRes.text()).trim() !== KEY) {
  throw new Error('The key file is not served yet: deploy first.');
}

const xml = await (await fetch(`${BASE}/sitemap.xml`)).text();
const urlList = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (!urlList.length) throw new Error('No URLs in the sitemap');

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({
    host: new URL(BASE).host,
    key: KEY,
    keyLocation: `${BASE}/${KEY}.txt`,
    urlList,
  }),
});
console.log(`IndexNow: ${urlList.length} URLs, HTTP ${res.status}`);
if (!res.ok) throw new Error(await res.text());
