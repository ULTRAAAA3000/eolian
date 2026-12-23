/* eslint-disable @typescript-eslint/no-explicit-any -- a script that drives a page */
// "How much to paint my flat?"  vite-node tools/video/long/paint.ts
// A made-up painter sets up Eolian Quote, a client asks for a price and accepts it. Emails are
// caught by the harness and shown as they were written; nothing is sent anywhere.
import { studio } from './studio';
import { outbox } from '../harness';

const s = await studio('paint');
const { OUT, W, H, w, ctx, chapters, lengths, LOGO, say, sayOnCard, chapter } = s;
const p: any = s.p;

// ---- the painter and their site
const owner = await w.accounts.upsertAccount({
  googleSub: 'jonas',
  email: 'jonas@example.com',
  name: 'Jonas',
});
const { token } = await w.accounts.createSession(owner.id);
await ctx.addCookies([
  {
    name: 'eol_session',
    value: token,
    domain: 'eolian.app',
    path: '/',
    secure: true,
    httpOnly: true,
  },
]);
const home = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>North Light Painting</title>
<meta name="description" content="Careful painting for flats and small houses.">
<style>
*{margin:0;box-sizing:border-box}body{font-family:system-ui,sans-serif;background:#f3efe6;color:#1d2a26}
header{display:flex;justify-content:space-between;padding:26px 8vw;font-size:15px}header b{font-size:20px}
.top{display:grid;grid-template-columns:1.2fr 1fr;gap:48px;align-items:center;padding:24px 8vw 60px}
h1{font:400 70px/1.02 Georgia,serif;letter-spacing:-.02em}
p{margin-top:18px;line-height:1.6;color:#55645e;font-size:18px}
.call{display:inline-block;margin-top:26px;border:1.5px solid #1d2a26;border-radius:99px;padding:13px 26px;font-weight:600}
svg{width:100%;height:auto}
.top+div{display:block;max-width:640px;margin:0 auto 60px;background:#fff;border-radius:22px;padding:34px;font-size:17px;--eol-quote-accent:#2f5d50;--eol-quote-accent-text:#fff}
footer{background:#1d2a26;color:#cfd8d3;padding:28px 8vw}
</style>
</head>
<body>
<header><b>North Light</b><span>Work · About · Contact</span></header>
<section class="top"><div><h1>Walls done right, rooms left clean.</h1><p>Careful painting for flats and small houses. Covered floors, straight edges, and we tidy up.</p><span class="call">Call +420 123 456 789</span></div>
<svg viewBox="0 0 420 320" role="img" aria-label="A paint roller and a freshly painted stripe"><rect x="20" y="20" width="380" height="280" rx="24" fill="#e4ddcd"/><path d="M50 70h250v72H50z" fill="#2f5d50"/><rect x="96" y="132" width="220" height="62" rx="20" fill="#e98a5a"/><path d="M316 163h34v52H212v34" fill="none" stroke="#1d2a26" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><rect x="196" y="244" width="32" height="68" rx="12" fill="#1d2a26"/></svg></section>
<footer>North Light Painting · Monday to Friday</footer>
</body>
</html>`;
const site = await w.core.createSite({ name: 'North Light Painting', accountId: owner.id });
await w.core.writeDraft(site.id, [{ path: 'index.html', content: w.enc(home) }]);
await w.core.publish(site.id, { message: 'First version', author: 'user' });
w.previewSite = site.id;
const live = `https://${site.slug}.eolian.fyi/`;
const ext = 'https://eolian.app/dashboard/extensions/quote';

const big = (html: string) => `<h1 class="r">${html}</h1>`;
const button = (name: string | RegExp) =>
  p.getByRole('button', { name, exact: typeof name === 'string' }).first();
const link = (name: string | RegExp) => p.getByRole('link', { name }).first();
const press = async (loc: any) => {
  await s.click(loc);
  await s.settle();
};
/** Clicks into a field and types, scrolling it into view first. */
const fill = async (loc: any, text: string, per = 0.06) => {
  await s.click(loc, { dx: 0.25, move: 0.5 });
  await p.keyboard.press('Control+A');
  await s.type(text, per);
};
const near = async (loc: any, z: number, seconds = 1) => s.zoom(z, await s.centre(loc), seconds);
const wide = (seconds = 0.6) => s.zoom(1, undefined, seconds);
/** The last email the product wrote, shown as the reader gets it. */
async function inbox(subject: RegExp): Promise<string> {
  const mail = [...outbox].reverse().find((m) => subject.test(m.subject));
  if (!mail)
    throw new Error(`no email like ${subject}: ${outbox.map((m) => m.subject).join(' | ')}`);
  const to = String(mail.to);
  await s.showCard(
    `<div class="r n">Email to ${to} · ${mail.subject}</div><iframe class="r" style="width:720px;height:560px;border:0;border-radius:18px;background:#fff"></iframe>`,
  );
  await p.locator('iframe').evaluate((f: any, html: string) => (f.srcdoc = html), mail.html);
  await p.waitForTimeout(900);
  const url = mail.html.match(/https:\/\/eolian\.app\/quote\/view[^"'<\s]*/)?.[0];
  if (!url) throw new Error('no link in ' + mail.subject);
  return url.replaceAll('&amp;', '&');
}

// ================= the story
chapters.push({ t: 0, title: 'How much to paint my flat?' });
await sayOnCard('hook1', big('“How much to <i>paint</i><br>my flat?”'));
await sayOnCard('hook2', big('You’re up a ladder.') + big('They ask someone <i>else</i>.'));
await sayOnCard('hook3', big('Let the website<br><i>answer</i>.'));

await s.go(live);
await p.screenshot({ path: `${OUT}/cover-screen.png` });
await say('site1', async () => {
  await s.hold(2.5);
  await near(p.locator('.call'), 1.25, 1.5);
  await s.hold(1);
  await wide();
});

await chapter('Part 1', 'Your <i>prices</i>', 'Set your prices');
await s.go(ext);
await say('setup1', async () => {
  await s.hold(1.5);
  await press(button(/Install Eolian Quote/));
});
await press(link(/Set up/));
const field = (name: string) => p.locator(`[name="${name}"]`);
await say('setup2', async () => {
  await fill(field('currency'), 'EUR');
  await fill(field('job-0-name'), 'Painting walls');
  await near(field('job-0-name'), 1.25, 0.8);
  await wide();
  await fill(field('job-0-base'), '40');
  await fill(field('job-0-unit'), 'm²', 0.15);
  await fill(field('job-0-rate'), '6');
});
await say('setup3', async () => {
  await fill(field('job-0-option-0-name'), 'Ceilings');
  await fill(field('job-0-option-0-price'), '4');
  await s.click(field('job-0-option-0-perUnit'));
  await fill(field('job-0-option-1-name'), 'Move furniture');
  await fill(field('job-0-option-1-price'), '60');
});
await say('setup4', async () => {
  await press(button('Save prices'));
  await s.hold(0.5);
});
await s.go(`${ext}/${site.id}/settings`);
await say('setup5', async () => {
  await fill(field('payee'), 'Jonas Novak', 0.05);
  await fill(field('iban'), 'CZ6508000000192000145399', 0.04);
  await press(p.locator('form:has([name=iban]) button[type=submit]'));
});
await s.go(`${ext}/${site.id}`);
await say('setup6', async () => {
  await press(button('Add as a draft'));
  await s.go(`https://eolian.app/dashboard/${site.id}/review`);
  await press(button('Publish'));
  await s.go(`${ext}/${site.id}`);
  await press(button('Switch the form on'));
});

await chapter('Part 2', 'A client <i>asks</i>', 'A client asks for a price');
await s.go(live);
const size = p.locator('input[inputmode=decimal]').first();
await say('client1', async () => {
  await s.hold(1);
  const box = await p.locator('[data-eolian-quote]').boundingBox();
  await s.scrollTo(box.y - 90, 2);
});
await say('client2', async () => {
  await s.click(p.getByRole('button', { name: /Painting walls/ }));
  await fill(size, '60', 0.25);
  await s.click(p.getByLabel('Ceilings'));
  await s.click(p.getByLabel('Move furniture'));
  await s.hold(0.8);
  await near(p.locator('.range'), 1.45, 1);
});
await say('client3', async () => {
  await wide();
  await fill(p.getByLabel(/Describe the job/), 'Two rooms and a hall, before the weekend.', 0.04);
  await fill(p.getByLabel('Your name'), 'Eva');
  await fill(p.getByLabel('Email'), 'eva@example.com', 0.05);
  await press(button('Ask for the exact price'));
  await s.hold(0.8);
});
const confirm = await inbox(/./);
await say('client4', async () => {
  await s.animateCard(3.5);
  await s.go(confirm);
  await press(button('Confirm request'));
});

await chapter('Part 3', 'You <i>check</i> and send', 'Check the draft and send the quote');
await s.go(`${ext}/${site.id}`);
await say('owner1', async () => {
  await s.hold(1);
  await press(link(/Eva/));
  await s.scrollTo(120, 1);
});
await say('owner2', async () => {
  await s.reveal(field('line-0-label'));
  await near(field('line-1-label'), 1.2, 1.2);
  await s.hold(1.5);
});
const rows = await p
  .locator('[name$="-label"]')
  .evaluateAll((all: any[]) => all.map((e) => e.value));
const free = rows.indexOf('');
await say('owner3', async () => {
  await wide();
  await fill(field(`line-${free}-label`), 'Done before the weekend', 0.05);
  await fill(field(`line-${free}-qty`), '1');
  await fill(field(`line-${free}-price`), '50');
  await press(button(/Send to the client/));
  await s.hold(0.8);
});

await chapter('Part 4', 'The client says <i>yes</i>', 'The client accepts and pays you directly');
const view = await inbox(/quote is ready/i);
await s.animateCard(2.5);
await s.go(view);
await say('accept1', async () => {
  await s.hold(1.5);
  await s.scrollTo(200, 2);
});
await say('accept2', async () => {
  const accept = button(/^Accept/);
  await s.click(accept);
  await s.click(button(/again/i));
  await s.settle();
  const qr = p.locator('.qr');
  const box = await qr.boundingBox();
  const y = await p.evaluate(() => window.scrollY);
  await s.scrollTo(y + box.y - H * 0.2, 1.5);
});
await say('accept3', () => s.zoom(1.3, { x: W / 2, y: H / 2 }, 2));
await s.go(`${ext}/${site.id}`);
await say('done1', async () => {
  await near(link(/Eva/), 1.35, 1.2);
});

await sayOnCard('honest1', big('An estimate first.') + big('You have the <i>last</i> word.'));
chapters.push({ t: s.now(), title: 'Summary' });
await sayOnCard('outro1', big('Your website<br>can <i>answer</i>.'));
await s.showCard(
  `<svg class="r mark" viewBox="0 0 64 64">${LOGO}</svg><div class="r word">Eolian</div><div class="r sub">Eolian Quote</div><div class="r url">eolian.app</div><small class="r">Free during the beta</small>`,
);
await say('outro2', () => s.animateCard(lengths.outro2! + 1.5), 0);
await s.finish();
