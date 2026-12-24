/* eslint-disable @typescript-eslint/no-explicit-any -- a script for Node that drives a page */
import {
  w,
  site,
  page,
  put,
  want,
  box,
  shot,
  go,
  settle,
  button,
  open,
  live,
  dash,
  outbox,
  callTool,
  diagnose,
  mock,
  get,
} from './capture';

const { b, ctx } = await open({});
const p: any = get();
if (want('site')) {
  await go(live);
  await shot('site-full', { fullPage: true });
  for (const [n, q] of Object.entries({
    nav: 'nav',
    hero: '.hero',
    h1: 'h1',
    sub: '.hero p',
    cta: '.go',
    shopTitle: '#shop h2',
    card1: '.shop>div:nth-child(1)',
    card2: '.shop>div:nth-child(2)',
    card3: '.shop>div:nth-child(3)',
    visit: '#classes',
    classTitle: '#classes h2',
    row1: '.row:nth-of-type(1)',
    row2: '.row:nth-of-type(2)',
    row3: '.row:nth-of-type(3)',
    book: '.book',
    footer: 'footer',
  }))
    await box('site.' + n, p.locator(q), true);
  await p.addStyleTag({ content: '.hero div{visibility:hidden}' });
  await shot('site-notext', { fullPage: true });
  await p.addStyleTag({
    content:
      '.hero div{visibility:visible}body,.hero{background:transparent!important}.hero img{visibility:hidden}',
  });
  for (const n of ['h1', '.hero p', '.go'])
    await p
      .locator(n)
      .first()
      .screenshot({ path: `shots/piece-${n.replace(/\W/g, '')}.png`, omitBackground: true });
}
if (want('ask')) {
  await go(dash);
  await shot('dash');
  const ask = p.locator('#ask-text');
  await box('dash.ask', ask);
  await box('dash.send', p.locator('.ask-send'));
  const text = 'add a Sunday class, 10 to 12';
  await ask.click();
  for (let i = 1; i <= text.length; i++) {
    await p.keyboard.type(text[i - 1]!);
    await shot(`ask-${String(i).padStart(2, '0')}`);
  }
}
if (want('review')) {
  await w.core.writeDraft(site.id, [put('index.html', w.enc(page({ sunday: true })))]);
  await w.core.requestPublish(site.id, { message: 'Added a Sunday class' });
  await go(dash);
  await shot('waiting');
  await box('waiting.review', p.getByRole('link', { name: 'Review', exact: true }));
  await go(dash + '/review');
  await shot('review', { fullPage: true });
  await box('review.publish', button('Publish'), true);
  await box('review.before', p.locator('iframe').nth(0), true);
  await box('review.after', p.locator('iframe').nth(1), true);
  for (const name of ['Computer', 'Phone']) await box('review.' + name, button(name), true);
  if (await button('Computer').count()) {
    await button('Computer').click();
    await settle();
    await shot('review-computer', { fullPage: true });
  }
  await button('Publish').click();
  await settle();
  await shot('published');
  await go(live);
  await shot('site-sunday', { fullPage: true });
  await box('site.new', p.locator('.row.new'), true);
}

if (want('touch')) {
  await go(`${dash}/editor?mode=design`);
  await settle(1500);
  await shot('touch-0');
  const h1 = p.frameLocator('iframe').first().locator('h1');
  await box('touch.h1', h1);
  await h1.click();
  await settle();
  await shot('touch-1');
  const act = async (name: string) => {
    const l = p.locator(`[data-do="${name}"]`).first();
    await box('touch.' + name, l);
    await l.click();
    await settle(400);
  };
  for (let i = 2; i <= 4; i++) {
    await act('bigger');
    await shot(`touch-${i}`);
  }
  const colour = p.locator('[data-touch-custom]');
  await box('touch.colour', colour);
  await box('touch.panel', p.locator('.touch-swatches'));
  console.log(
    await p
      .locator('[data-do]')
      .evaluateAll((e: any[]) =>
        e.map((x) => x.dataset.do + ':' + x.textContent.trim()).join(' | '),
      ),
  );
  const steps = ['#5b3a28', '#8a4629', '#c2552f'];
  for (const [i, c] of steps.entries()) {
    await colour.evaluate((e: any, v: string) => {
      e.value = v;
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
    }, c);
    await settle(500);
    await shot(`touch-c${i + 1}`);
  }
  await button('Publish').click();
  await settle(1500);
  await shot('touch-live');
  await go(live);
  await shot('final-live', { fullPage: true });
}
if (want('rules')) {
  await callTool(
    {
      core: w.core,
      resolveSite: async () => w.core.getSite(site.id),
      urls: { live: () => '', preview: async () => '' },
    },
    'canon_propose',
    {
      facts: [
        { id: 'price.mug', type: 'price', label: 'Morning mug', value: '34', currency: 'EUR' },
        { id: 'price.bowl', type: 'price', label: 'Sage bowl', value: '42', currency: 'EUR' },
        { id: 'price.vase', type: 'price', label: 'Tall vase', value: '78', currency: 'EUR' },
        {
          id: 'hours',
          type: 'hours',
          label: 'Studio open',
          hours: { tue: '10-18', wed: '10-18', thu: '10-18', fri: '10-18', sat: '10-18' },
        },
      ],
      rules: [{ kind: 'ban', phrases: ['free shipping'], words: 'Never promise free shipping' }],
    },
  );
  await go(`${dash}/facts`);
  await shot('rules-ask', { fullPage: true });
  await box('rules.confirm', button('Confirm ticked'), true);
  await box('rules.row', p.getByText('Never promise free shipping').first(), true);
  await button('Confirm ticked').click();
  await settle(1500);
  await go(`${dash}/facts`);
  await shot('rules', { fullPage: true });
  await w.core.discardDraft(site.id).catch(() => {});
  await w.core.writeDraft(site.id, [
    put(
      'index.html',
      w.enc(
        new TextDecoder()
          .decode(await w.core.readFile(site.id, 'index.html', 'live'))
          .replace(
            'Stoneware thrown by hand, a few pieces at a time.',
            'Free shipping on every pot, anywhere in the world.',
          ),
      ),
    ),
  ]);
  await go(`${dash}/review`);
  await shot('blocked', { fullPage: true });
  await box('blocked.publish', button('Publish'), true);
  await box('blocked.finding', p.getByText('forbids').first(), true);
  if (await button('Computer').count()) {
    await button('Computer').click();
    await settle();
    await shot('blocked-computer', { fullPage: true });
    await box('blocked.publish2', button('Publish'), true);
    await box('blocked.finding2', p.getByText('forbids').first(), true);
  }
  await w.core.discardDraft(site.id);
}
if (want('history')) {
  await go(dash);
  await button('Site').click();
  await settle(700);
  await shot('history-0');
  const h = p.locator('dialog[open]').getByText('History', { exact: true }).first();
  await box('history.open', h);
  await h.click();
  await settle(900);
  await shot('history-1');
  await box(
    'history.restore',
    p.locator('#versions').getByRole('button', { name: 'Restore' }).last(),
  );
  await box(
    'history.first',
    p.locator('#versions').getByRole('button', { name: 'Restore' }).first(),
  );
}
if (want('doctor')) {
  const net = mock.healthyWorld(`${site.slug}.eolian.fyi`);
  const report = await diagnose(`${site.slug}.eolian.fyi`, {
    fetch: mock.makeFetch(net),
    now: () => new Date(),
  });
  await ctx.route('https://eolian.app/api/doctor', (r: any) =>
    r.fulfill({ json: { report, previous: null, cached: false } }),
  );
  await go('https://eolian.app/site-doctor');
  await shot('doctor-0');
  await box('doctor.input', p.locator('#domain'));
  const text = `${site.slug}.eolian.fyi`;
  await p.locator('#domain').click();
  for (let i = 1; i <= text.length; i++) {
    await p.keyboard.type(text[i - 1]!);
    await shot(`dt-${String(i).padStart(2, '0')}`);
  }
  await p.locator('#submit').click();
  await settle(3000);
  await shot('doctor-1');
  await shot('doctor-full', { fullPage: true });
}
await b.close();
if (want('book')) {
  const m = await open({
    viewport: { width: 390, height: 780 },
    deviceScaleFactor: Number(process.env.DSF ?? 3) * 1.34,
    isMobile: true,
    hasTouch: true,
  });
  const q: any = get();
  await go(live);
  await shot('m-full', { fullPage: true });
  await box('m.book', q.locator('.book'), true);
  const seen = async (n: string) => {
    await settle(700);
    await q
      .locator('.book')
      .evaluate((e: any) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 70));
    await q.waitForTimeout(200);
    await shot(n);
    console.log((await q.locator('.book').innerText()).slice(0, 600).replace(/\n+/g, ' / '));
  };
  await seen('b-0');
  const book = q.locator('.book');
  const press = async (l: any, n: string) => {
    await box(n + '.tap', l);
    await l.click();
    await settle(600);
    await shot(n);
  };
  await press(book.locator('button').filter({ hasText: /^\+$/ }).first(), 'b-1');
  await press(book.getByText('10:00', { exact: true }).first(), 'b-2');
  const y = await q.evaluate(() => scrollY);
  await q.evaluate((v: number) => window.scrollTo(0, v + 420), y);
  await settle(400);
  await shot('b-3');
  const type = async (label: string, text: string, n: string) => {
    const f = book.getByLabel(label);
    await box(n, f);
    await f.click();
    for (let i = 1; i <= text.length; i++) {
      await q.keyboard.type(text[i - 1]!);
      await shot(`${n}-${String(i).padStart(2, '0')}`);
    }
  };
  await type('Your name', 'Eva', 'bn');
  await type('Email', 'eva@example.com', 'be');
  const send = book.getByRole('button', { name: /^(Book|Send|Request)/ }).last();
  await box('b-4.tap', send);
  await send.click();
  await settle(1500);
  await q
    .locator('.book')
    .evaluate((e: any) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 70));
  await settle(300);
  await shot('b-4');
  console.log(outbox.map((m: any) => m.subject + ' -> ' + m.to).join(' | '));
  const url = outbox
    .at(-1)!
    .html.match(/https:\/\/[^"'<\s]*manage[^"'<\s]*|https:\/\/[^"'<\s]*#[^"'<\s]*/)?.[0]
    ?.replaceAll('&amp;', '&');
  console.log(url);
  if (url) {
    await go(url);
    await shot('b-5');
    await box('b-6.tap', q.getByRole('button', { name: /onfirm/ }).first());
    await q
      .getByRole('button', { name: /onfirm/ })
      .first()
      .click();
    await settle(1200);
    await shot('b-6');
  }
  await m.b.close();
  const d = await open({});
  await go(`https://eolian.app/dashboard/extensions/slot/${site.id}`);
  await shot('slot-owner', { fullPage: true });
  await box('slot.eva', get().getByText('Eva').first(), true);
  await d.b.close();
}
