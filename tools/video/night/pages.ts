// The made-up boat trips to a lighthouse, in English and in Czech.
export const ZONE = 'Europe/Oslo';
type Lang = 'en' | 'cs';
const T = {
  en: {
    title: 'Skerry Light. Boat trips to the lighthouse',
    description: 'Small boat trips to the lighthouse on the skerry. Six seats, every evening.',
    nav: ['Trips', 'The light', 'Book'],
    h1: 'Out to<br>the light.',
    lede: 'Six seats, one old wooden boat and a lighthouse that never sleeps.',
    cta: 'Book a seat',
    trips: 'Two trips, every evening',
    rows: [
      ['Evening trip', 'Around the skerry while the lamp warms up. Tea on board.', '€35'],
      [
        'Stars and lighthouse',
        'Up the stairs, next to the turning glass. Then home under the stars.',
        '€42',
      ],
    ],
    lens: 'The glass has turned since 1894.',
    lensText:
      'Eight panels, one lamp. You can stand right next to it and watch the beam leave for the sea.',
    book: 'Take a seat',
    bookText: 'Every trip leaves from Harbour Pier 2. You pay on the boat.',
    foot: 'Harbour Pier 2 · Every evening from 17:00',
  },
  cs: {
    title: 'Skerry Light. Lodí k majáku',
    description: 'Malé výlety lodí k majáku na skalisku. Šest míst, každý večer.',
    nav: ['Výlety', 'Maják', 'Rezervace'],
    h1: 'Lodí<br>k majáku.',
    lede: 'Šest míst, jedna stará dřevěná loď a maják, který nikdy nespí.',
    cta: 'Rezervovat místo',
    trips: 'Dva výlety, každý večer',
    rows: [
      ['Večerní plavba', 'Kolem skaliska, než se lampa rozehřeje. Na palubě je čaj.', '35 €'],
      ['Hvězdy a maják', 'Po schodech až ke skleněné čočce. A domů pod hvězdami.', '42 €'],
    ],
    lens: 'Sklo se otáčí od roku 1894.',
    lensText:
      'Osm panelů, jedna lampa. Můžete stát hned vedle a sledovat, jak paprsek míří na moře.',
    book: 'Vyberte si místo',
    bookText: 'Vyplouváme od přístavního mola 2. Platí se na lodi.',
    foot: 'Přístavní molo 2 · Každý večer od 17:00',
  },
} as const;

export const CSS = `
@font-face{font-family:D;src:url(/display.woff2);font-weight:100 900;unicode-range:U+0000-00FF,U+2000-206F,U+20AC}
@font-face{font-family:D;src:url(/display-ext.woff2);font-weight:100 900;unicode-range:U+0100-02BA}
@font-face{font-family:T;src:url(/text.woff2);font-weight:300 900;unicode-range:U+0000-00FF,U+2000-206F,U+20AC}
@font-face{font-family:T;src:url(/text-ext.woff2);font-weight:300 900;unicode-range:U+0100-02BA}
*{box-sizing:border-box}body{margin:0;font:400 17px/1.55 T,sans-serif;background:#f4eee4;color:#13202e}
img{display:block;width:100%;height:100%;object-fit:cover}a{color:inherit;text-decoration:none}
h1,h2,h3{font-family:D;font-weight:800;text-transform:uppercase;line-height:.92;margin:0;letter-spacing:-.005em}
.hero{position:relative;height:800px;color:#fff;overflow:hidden}
.hero>img{position:absolute;inset:0;object-position:72% 60%}
.hero:after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgba(15,18,38,.55),rgba(15,18,38,0) 58%),linear-gradient(rgba(15,18,38,.35),rgba(15,18,38,0) 22%)}
.hero>*{z-index:1}
nav{position:relative;display:flex;align-items:center;gap:34px;padding:28px 56px;font-weight:500;font-size:15px}
nav b{font:800 27px D;text-transform:uppercase;letter-spacing:.02em;margin-right:auto}
nav .lang{display:flex;gap:4px;border:1px solid rgba(255,255,255,.55);border-radius:99px;padding:3px}
nav .lang a{padding:4px 12px;border-radius:99px;font-size:13px;font-weight:600}nav .lang .on{background:#fff;color:#13202e}
.say{position:absolute;left:56px;bottom:112px;width:560px}
.say h1{font-size:138px}.say p{font-size:20px;line-height:1.45;margin:22px 0 28px;max-width:400px}
.cta{display:inline-block;background:#d2432a;color:#fff;font-weight:600;padding:15px 26px;border-radius:4px}
.trips{padding:84px 56px 76px;display:grid;grid-template-columns:400px 1fr;gap:56px}
.trips h2{font-size:64px}.row{display:grid;grid-template-columns:1fr auto;gap:6px 24px;border-top:2px solid #13202e;padding:20px 0 26px}
.row h3{font-size:34px}.row span{font:800 34px/.92 D}.row p{margin:0;color:#4c5a68;max-width:440px}
.lens{display:grid;grid-template-columns:1.25fr 1fr;background:#0d1826;color:#f4eee4}.lens figure{margin:0;height:520px}
.lens div{padding:64px 56px;align-self:end}.lens h2{font-size:62px}.lens p{color:#b6c0cb;margin:20px 0 0}
.book{padding:84px 56px;display:grid;grid-template-columns:400px 1fr;gap:56px}.book h2{font-size:64px}.book p{color:#4c5a68}
[data-eolian-booking]{--eol-slot-accent:#d2432a;--eol-slot-accent-text:#fff;background:#fff;border-radius:8px;padding:10px 26px 26px}
footer{background:#0d1826;color:#b6c0cb;padding:34px 56px;display:flex;justify-content:space-between;font-size:15px}footer b{font:800 24px D;color:#fff;text-transform:uppercase}
@media(max-width:700px){.hero{height:700px}nav{padding:20px 22px;gap:14px}nav .n{display:none}.hero{background:#6b7391}.hero>img{top:262px;height:438px;object-position:75% 50%;-webkit-mask-image:linear-gradient(transparent,#000 26%)}
.say{left:22px;right:22px;width:auto;bottom:auto;top:92px}.say h1{font-size:88px}.say p{font-size:17px;margin:14px 0 18px;max-width:270px}
.hero:after{background:linear-gradient(rgba(30,38,66,.75),rgba(15,18,38,0) 62%)}
.trips,.book,.lens{display:block;padding:44px 22px}.trips h2,.book h2{font-size:52px;margin-bottom:22px}.lens{padding:0}.lens figure{height:300px}.lens div{padding:32px 22px 44px}.lens h2{font-size:46px}
.book{padding:40px 14px}.book h2,.book>div>p{padding:0 8px}.book h2{margin-bottom:8px}[data-eolian-booking]{padding:4px 16px 18px}footer{display:block;padding:28px 22px}footer b{display:block;margin-bottom:8px}}
`;

export function page(lang: Lang, slug: string): string {
  const t = T[lang];
  const at = (l: Lang) => (l === 'en' ? '/' : '/cs/');
  const lang2 = (['en', 'cs'] as const)
    .map(
      (l) => `<a href="${at(l)}"${l === lang ? ' class="on"' : ''}>${l === 'en' ? 'EN' : 'CZ'}</a>`,
    )
    .join('');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${t.title}</title><meta name="description" content="${t.description}"><link rel="stylesheet" href="/style.css"></head><body>
<header class="hero"><img src="/hero.webp" alt=""><nav><b>Skerry Light</b><a class="n" href="#trips">${t.nav[0]}</a><a class="n" href="#lens">${t.nav[1]}</a><a class="n" href="#book">${t.nav[2]}</a><span class="lang">${lang2}</span></nav>
<div class="say"><h1>${t.h1}</h1><p>${t.lede}</p><a class="cta" href="#book">${t.cta}</a></div></header>
<main><section class="trips" id="trips"><h2>${t.trips}</h2><div>${t.rows.map(([a, b, c]) => `<div class="row"><h3>${a}</h3><span>${c}</span><p>${b}</p></div>`).join('')}</div></section>
<section class="lens" id="lens"><figure><img src="/lens.webp" alt=""></figure><div><h2>${t.lens}</h2><p>${t.lensText}</p></div></section>
<section class="book" id="book"><div><h2>${t.book}</h2><p>${t.bookText}</p></div><div data-eolian-booking="${slug}"></div></section></main>
<footer><b>Skerry Light</b><span>${t.foot}</span></footer></body></html>`;
}
