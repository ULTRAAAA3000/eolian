// The made-up watch repair shop: its site from 2012, and the same words in a new design.
const G = 'Europe/Prague';
export const HOST = 'www.adler-watches.example';
export const ZONE = G;

const HOURS_OLD = 'Tue-Fri 9:00-17:00';
const PRICES: [string, string, string][] = [
  ['service', 'Full service of a mechanical watch', '€120'],
  ['glass', 'New glass', '€35'],
  ['polish', 'Polishing the case', '€60'],
  ['battery', 'New battery', '€12'],
];
const SERVICES: [string, string][] = [
  ['Full service', 'We take the movement apart, clean it, oil it and set it.'],
  ['Glass and hands', 'Scratched glass, loose hands, worn crowns. Mostly the same day.'],
  ['Old family watches', 'If the part is no longer made, we make it.'],
];
const QUESTIONS: [string, string][] = [
  ['How long does a service take?', 'About two weeks. Older watches can take longer.'],
  ['Do you give a guarantee?', 'Yes, one year on every service.'],
  ['Can I send my watch by post?', 'Yes. Write to us first and we tell you how to pack it.'],
];
const ABOUT = [
  'Karl Adler opened this workshop in 1978. Today his daughter Ida sits at the same bench.',
  'We repair mechanical watches of any age, and we tell you honestly when a repair is not worth it.',
];

export const PATHS = [
  '/',
  '/services.html',
  '/prices.html',
  '/about.html',
  '/questions.html',
  '/contact.html',
];
const NAMES = ['Home', 'Services', 'Prices', 'About us', 'Questions', 'Contact'];
const TITLES = [
  'Your watch, running again.',
  'What we do',
  'Prices',
  'The workshop',
  'Questions',
  'Write to us',
];

// ---------------------------------------------------------------- 2012
export const OLD_CSS = `
body{margin:0;background:#7d8a99 url(/tile.png);font:13px/1.5 Verdana,"DejaVu Sans",sans-serif;color:#333}
#box{width:900px;margin:18px auto;background:#fff;border:3px double #5a4a2a}
#top{height:120px;background:linear-gradient(#e9d9a8,#b8923f);border-bottom:2px solid #5a4a2a;position:relative}
#top b{position:absolute;left:24px;top:22px;font:bold italic 40px "Times New Roman","Liberation Serif",serif;color:#5a1a10;text-shadow:2px 2px 2px #fff}
#top i{position:absolute;left:28px;top:78px;color:#4a3a1a}
#top img{position:absolute;right:14px;top:8px;height:104px;border:2px outset #ccc}
#nav{background:linear-gradient(#6b7f9c,#33455e);padding:0;height:34px;border-bottom:1px solid #1d2a3d}
#nav a{float:left;color:#fff;font-weight:bold;font-size:12px;text-decoration:none;padding:8px 20px;border-right:1px solid #8c9cb5;text-shadow:0 1px 1px #000}
#nav a.on{background:#b8923f}
#side{float:right;width:200px;margin:18px;background:#f6efd9;border:1px solid #c9b47a;padding:10px;font-size:11px}
#side h4{margin:0 0 6px;color:#5a1a10;border-bottom:1px dotted #c9b47a}
#main{margin:0 246px 0 24px;padding:10px 0 24px;min-height:430px}
h1{font:bold 24px "Times New Roman","Liberation Serif",serif;color:#8a1a10;border-bottom:1px solid #c9b47a;padding-bottom:6px}
#main img{border:1px solid #999;padding:4px;background:#fff;margin:4px 0}
td,th{border:1px solid #c9b47a;padding:7px 12px}table{border-collapse:collapse}th{background:#f1e5c0;text-align:left}
#foot{clear:both;background:#33455e;color:#cdd6e2;text-align:center;font-size:10px;padding:10px}
#count{display:inline-block;background:#000;color:#3f3;font:bold 13px "Courier New","Liberation Mono",monospace;letter-spacing:3px;padding:2px 6px}
label{display:block;margin:8px 0 2px}input,textarea{width:320px;border:2px inset #ddd}
button{margin-top:10px;font:bold 12px Verdana,"DejaVu Sans",sans-serif;padding:5px 16px}
`;
export function oldPage(i: number, meta = ''): string {
  const body = [
    `<p>${SERVICES[0]![1]}</p><img src="/movement.jpg" width="560" height="314" alt="A watch movement"><p>${ABOUT[1]}</p><p>${SERVICES[2]![1]}</p>`,
    SERVICES.map(([a, b]) => `<p><b>${a}</b><br>${b}</p>`).join('') +
      '<img src="/bench.jpg" width="400" height="274" alt="A watch on the bench">',
    `<table><tr><th>Work</th><th>Price</th></tr>${PRICES.map(([, a, p]) => `<tr><td>${a}</td><td>${p}</td></tr>`).join('')}</table>`,
    ABOUT.map((p) => `<p>${p}</p>`).join('') +
      '<img src="/watch.jpg" width="400" height="274" alt="A wrist watch">',
    QUESTIONS.map(([a, b]) => `<p><b>${a}</b><br>${b}</p>`).join(''),
    '<form action="/send.php" method="post"><label for="n">Your name</label><input id="n" name="name"><label for="e">Email</label><input id="e" name="email" type="email"><label for="m">About your watch</label><textarea id="m" name="message" rows="5"></textarea><br><button>Send</button></form>',
  ][i];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${meta}<title>${i ? NAMES[i] + ' - ' : ''}Adler Watch Repair</title><meta name="description" content="Repair of mechanical watches since 1978."><link rel="stylesheet" href="/style.css"></head><body><div id="box"><div id="top"><b>Adler Watch Repair</b><i>Repair of mechanical watches since 1978</i><img src="/watch.jpg" alt=""></div><div id="nav">${PATHS.map((p, n) => `<a href="${p}"${n === i ? ' class="on"' : ''}>${NAMES[n]}</a>`).join('')}</div><div id="side"><h4>Open</h4><p>${HOURS_OLD}</p><h4>Find us</h4><p>Tower Street 4<br>+420 555 010 478</p><h4>Visitors</h4><span id="count">004812</span><p>Last update: 14.03.2012</p></div><div id="main"><h1>${TITLES[i]}</h1>${body}</div><div id="foot">Copyright 2012 Adler Watch Repair</div></div></body></html>`;
}

// ---------------------------------------------------------------- now
export const NEW_CSS = `
@font-face{font-family:Display;font-weight:400 900;src:url(/display.woff2)}
@font-face{font-family:Display;font-style:italic;font-weight:400 900;src:url(/display-italic.woff2)}
@font-face{font-family:Text;font-weight:100 900;src:url(/text.woff2)}
*{margin:0;box-sizing:border-box}
body{font:400 17px/1.6 Text,sans-serif;background:#efebe3;color:#14241f}
a{color:inherit;text-decoration:none}
nav{position:absolute;inset:0 0 auto;z-index:2;display:flex;justify-content:space-between;align-items:center;height:92px;padding:0 5vw;font-size:15px}
nav b{font:500 27px Display;letter-spacing:-.01em}
nav span a{margin-left:32px}
.hero{position:relative;height:700px;background:#d8d0c2;overflow:hidden}
.hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:78% 40%}
.hero div{position:absolute;left:5vw;bottom:92px;max-width:480px}
h1{font:400 74px/1 Display;letter-spacing:-.03em}
h1 i,h2 i{font-style:italic}
.hero p{margin-top:22px;max-width:400px;font-size:18px}
.go{display:inline-block;margin-top:28px;background:#14241f;color:#f3efe7;border-radius:4px;padding:15px 26px;font-weight:500}
section{padding:96px 5vw}
.trio{display:grid;grid-template-columns:repeat(3,1fr);gap:34px;border-top:1px solid #c9c1b2;padding-top:30px}
h3{font:500 25px/1.2 Display}
.trio p{margin-top:10px;color:#51605a}
.dark{background:#0f1f1a;color:#eae4d8;display:grid;grid-template-columns:1fr 1.1fr;padding:0}
.dark img{width:100%;height:100%;min-height:440px;object-fit:cover;display:block}
.dark div{padding:88px 5vw 88px 5vw;align-self:center}
h2{font:400 52px/1.04 Display;letter-spacing:-.02em}
.dark p{margin-top:18px;color:#b4beb7;max-width:420px}
.list{max-width:760px}
.list li{display:flex;justify-content:space-between;gap:20px;list-style:none;border-top:1px solid #c9c1b2;padding:20px 0;font-size:20px}
.list ul{padding:0;margin-top:34px}.list li b{font:500 24px Display}
.top{padding-top:172px}
.qa{max-width:760px}.qa p{color:#51605a;margin:6px 0 30px}
.ask>div{max-width:560px;--eol-quote-accent:#14241f;--eol-quote-accent-text:#f3efe7}
form{max-width:480px;margin-top:30px}label{display:block;margin:16px 0 6px;font-weight:500}
input,textarea{width:100%;font:inherit;border:1px solid #b9b1a2;border-radius:4px;background:#fbf9f5;padding:12px}
button{font:inherit}form>button{margin-top:18px;background:#14241f;color:#fff;border:0;border-radius:4px;padding:14px 26px}
.photo{display:block;width:100%;max-width:760px;height:420px;object-fit:cover;border-radius:6px;margin-top:40px}
footer{background:#0f1f1a;color:#cfd6cf;padding:54px 5vw;display:flex;justify-content:space-between;gap:40px;font-size:16px}
footer b{font:500 24px Display;color:#f3efe7;display:block;margin-bottom:8px}
footer .open{font:500 22px Display;color:#e3b873}
@media(max-width:700px){nav{height:72px}nav span{display:none}.hero{height:auto;background:none}.hero img{position:static;display:block;height:330px;object-position:82% 50%}.hero div{position:static;padding:26px 5vw 40px}.hero p{margin-top:14px}.go{margin-top:20px}h1{font-size:46px}h2{font-size:38px}section{padding:56px 5vw}.top{padding-top:110px}.trio,.dark{grid-template-columns:1fr}.dark div{padding:44px 5vw}footer{display:block}footer div+div{margin-top:24px}}
`;
const hours = '<span data-fact="hours">Tue-Fri 9:00-17:00</span>';
export function newPage(i: number, o: { quote?: string } = {}): string {
  const form =
    '<form action="/send.php" method="post"><label for="n">Your name</label><input id="n" name="name"><label for="e">Email</label><input id="e" name="email" type="email"><label for="m">About your watch</label><textarea id="m" name="message" rows="5"></textarea><button>Send</button></form>';
  const head = (t: string) => `<section class="top"><h1>${t}</h1>`;
  const body = [
    `<header class="hero"><img src="/hero.webp" alt="A watch with a green dial"><div><h1>Your watch, <i>running again.</i></h1><p>${SERVICES[0]![1]}</p><a class="go" href="/prices.html">Prices</a></div></header>
<section><div class="trio">${SERVICES.map(([a, b]) => `<div><h3>${a}</h3><p>${b}</p></div>`).join('')}</div></section>
<section class="dark"><div><h2>Since <i>1978</i></h2><p>${ABOUT[0]}</p><p>${ABOUT[1]}</p></div><img src="/movement.webp" alt="A watch movement"></section>`,
    `${head('What <i>we do</i>')}</section><section style="padding-top:0"><div class="trio">${SERVICES.map(([a, b]) => `<div><h3>${a}</h3><p>${b}</p></div>`).join('')}</div><img class="photo" src="/bench.webp" alt="A watch on the bench"></section>`,
    `${head('<i>Prices</i>')}<div class="list"><ul>${PRICES.map(([id, a, p]) => `<li>${a}<b data-fact="price.${id}">${p}</b></li>`).join('')}</ul></div></section>${o.quote ? `<section class="ask" style="padding-top:0"><h2>What will <i>yours</i> cost?</h2><div data-eolian-quote="${o.quote}"></div></section>` : ''}`,
    `${head('The <i>workshop</i>')}<div class="qa" style="margin-top:28px">${ABOUT.map((p) => `<p>${p}</p>`).join('')}</div><img class="photo" src="/movement.webp" alt="A watch movement"></section>`,
    `${head('<i>Questions</i>')}<div class="qa" style="margin-top:34px">${QUESTIONS.map(([a, b]) => `<h3>${a}</h3><p>${b}</p>`).join('')}</div></section>`,
    `${head('Write <i>to us</i>')}${form}</section>`,
  ][i];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${i ? NAMES[i] + ', ' : ''}Adler Watch Repair</title><meta name="description" content="Repair of mechanical watches since 1978."><link rel="stylesheet" href="/new.css"></head><body><nav><b><a href="/">Adler</a></b><span>${PATHS.slice(
    1,
  )
    .map((p, n) => `<a href="${p}">${NAMES[n + 1]}</a>`)
    .join(
      '',
    )}</span></nav>${body}<footer><div><b>Adler Watch Repair</b>Tower Street 4<br>+420 555 010 478</div><div>Open<br><span class="open">${hours}</span></div></footer></body></html>`;
}
