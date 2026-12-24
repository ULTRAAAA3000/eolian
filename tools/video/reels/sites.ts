// The made-up businesses of the reels. Drawings are generated, so nothing is borrowed.

/** A fern: a curved stem with leaflets that shrink towards the tip. */
export function fern(w: number, h: number, bend: number, leaves: number, color: string, width = 2) {
  const at = (k: number) => {
    const y = h * (0.98 - 0.94 * k);
    return [w / 2 + Math.sin(k * 2.2) * bend * k, y] as const;
  };
  let d = `M${at(0).join(' ')}`;
  for (let i = 1; i <= 40; i++)
    d += `L${at(i / 40)
      .map((v) => v.toFixed(1))
      .join(' ')}`;
  const blades: string[] = [];
  for (let i = 1; i < leaves; i++) {
    const k = i / leaves;
    const [x, y] = at(k);
    const long = w * 0.5 * Math.pow(Math.sin(Math.PI * Math.pow(k, 0.62)), 0.9);
    for (const side of [-1, 1]) {
      const tx = x + side * long;
      const ty = y - long * 0.55;
      const fat = long * 0.16;
      blades.push(
        `M${x.toFixed(1)} ${y.toFixed(1)}Q${(x + side * long * 0.4).toFixed(1)} ${(y - long * 0.05 - fat).toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}Q${(x + side * long * 0.62).toFixed(1)} ${(y - long * 0.02 + fat * 0.3).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`,
      );
      for (let n = 1; n < 5; n++) {
        const a = n / 5;
        blades.push(
          `M${(x + side * long * a).toFixed(1)} ${(y - long * 0.5 * a * a - fat * 0.25).toFixed(1)}l${(side * long * 0.05).toFixed(1)} ${(-fat * 0.7).toFixed(1)}`,
        );
      }
    }
  }
  return `<svg viewBox="0 0 ${w} ${h}" overflow="visible" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Fern drawing"><path pathLength="1" stroke-width="${width * 1.5}" d="${d}"/><path pathLength="1" d="${blades.join('')}"/></svg>`;
}

const fonts = `@font-face{font-family:Fernwood;src:url(/serif.woff2)}@font-face{font-family:Fernwood;font-style:italic;src:url(/serif-italic.woff2)}@font-face{font-family:Geist;font-weight:100 900;src:url(/geist.woff2)}`;
const page = (title: string, description: string, css: string, body: string) =>
  `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><meta name="description" content="${description}"><style>${fonts}*{margin:0;box-sizing:border-box}${css}</style></head><body>${body}</body></html>`;

/** Reel 1: a tattoo studio. */
export const tattoo = page(
  'Black Fern Tattoo',
  'Fine line tattoos, drawn by hand.',
  `body{background:#12110f;color:#ece5d8;font-family:Geist,sans-serif}
header{display:flex;justify-content:space-between;align-items:center;padding:18px 24px 14px;font-size:13px;color:#a39b8c}
header b{font:italic 24px Fernwood;color:#ece5d8}header i,.price i{font-style:normal;color:#e5482d}
.hero{padding:10px 24px 26px}
h1{font:400 34px/1 Fernwood;letter-spacing:-.01em;width:fit-content}
.hero p{margin:12px 0 18px;color:#a39b8c;font-size:16px;line-height:1.45}
.cta{display:block;width:fit-content;background:#2b2925;color:#ece5d8;border-radius:4px;padding:15px 26px;font-size:17px;font-weight:600}
.hero svg{display:block;height:330px;margin:34px auto 0}
.hero path{stroke-dasharray:1;animation:ink 2.6s cubic-bezier(.5,0,.2,1) both}.hero path+path{animation-delay:.35s}
@keyframes ink{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
.row{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:0 24px 26px}
.row div{border:1px solid #2f2c27;border-radius:14px;padding:16px 8px 12px;text-align:center;font-size:13px;color:#a39b8c}.row svg{height:130px;display:block;margin:0 auto 10px}
.price{margin:0 24px 26px;border-top:1px solid #2f2c27}.price div{display:flex;justify-content:space-between;padding:15px 0;border-bottom:1px solid #2f2c27}
footer{padding:20px 24px 60px;color:#a39b8c;font-size:13px}`,
  `<header><b>Black Fern</b><span>Work · <i>Book</i></span></header>
<section class="hero"><h1>Ink that<br>grows with you.</h1><p>Fine line tattoos, drawn by hand.</p><a class="cta">Book a sitting</a>${fern(220, 300, 30, 19, '#ece5d8', 1.3)}</section>
<section class="row"><div>${fern(150, 220, -24, 12, '#ece5d8', 1.4)}Fern, forearm</div><div>${fern(150, 220, 26, 9, '#ece5d8', 1.4)}Bracken, ribs</div></section>
<section class="price"><div><span>Small piece</span><i>€90</i></div><div><span>Half day</span><i>€260</i></div><div><span>Full day</span><i>€480</i></div></section>
<footer>Black Fern Tattoo, by appointment</footer>`,
);

/** Reel 2: a barbershop, seen at night. */
export const barber = page(
  'Corner Chair Barbers',
  'Haircuts and shaves, by appointment.',
  `body{background:#0f1220;color:#f4ead8;font-family:Geist,sans-serif}
header{display:flex;justify-content:space-between;align-items:center;padding:18px 22px;font-size:13px;color:#8e93a8}header b{font:400 25px Fernwood;color:#f4ead8}
.hero{position:relative;height:330px;margin:0 14px;border-radius:26px;overflow:hidden;background:linear-gradient(#1b2142,#2a2140 60%,#40263a)}
.pole{position:absolute;right:42px;top:46px;width:62px;height:238px;border-radius:31px;overflow:hidden;background:repeating-linear-gradient(-38deg,#f4ead8 0 18px,#e0503a 18px 36px,#f4ead8 36px 54px,#3f63c8 54px 72px);background-size:100% 91.4px;animation:turn 2.4s linear infinite;box-shadow:0 0 60px rgba(255,170,90,.45),inset 12px 0 16px rgba(0,0,0,.35),inset -12px 0 16px rgba(0,0,0,.35)}
.pole:before,.cap{content:'';position:absolute}
.cap{right:36px;width:74px;height:20px;border-radius:9px;background:linear-gradient(90deg,#6d6a72,#f0ebe0 45%,#6d6a72)}.cap.a{top:32px}.cap.b{top:278px}
@keyframes turn{to{background-position:0 91.4px}}
h1{position:absolute;left:22px;bottom:24px;font:400 50px/.95 Fernwood;letter-spacing:-.01em}
.open{position:absolute;left:22px;top:24px;font-size:13px;border:1px solid #ffffff3a;border-radius:99px;padding:7px 13px;color:#f4ead8}
.book{padding:26px 22px 60px;--eol-slot-accent:#f0a04b;--eol-slot-accent-text:#1a1206}.book h2{font:400 32px Fernwood;margin-bottom:4px}
footer{padding:20px 22px 70px;color:#8e93a8;font-size:13px}`,
  `<header><b>Corner Chair</b><span>Cuts · Visit</span></header><section class="hero"><span class="open">Opens 9:00</span><i class="cap a"></i><i class="pole"></i><i class="cap b"></i><h1>Sit down<br>sharp.</h1></section><section class="book">BOOKING</section><footer>Corner Chair Barbers, 4 Mill Street</footer>`,
);

/** Reel 3: a flower shop as its website looked in 2009, four pages of tables. */
const oldPage = (title: string, here: string, body: string) => `<html>
<head>
<meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<title>${title}</title>
<meta name="description" content="Rosalinda Flowers, fresh flowers every morning.">
<style>
body { background: #f7c9dc url(images/paper.png); font-family: "Times New Roman", "Liberation Serif", serif; font-size: 19px; color: #5a0033; margin: 22px 0 }
a { color: #0000ee } td { vertical-align: top }
.frame { background: #fffdf0; border: 7px ridge #e889b0 }
.top { background: #d6246e; color: #fff200; text-align: center; padding: 14px 0 }
.top b { font-size: 54px; font-style: italic; text-shadow: 3px 3px 0 #7a0038 }
.menu td { background: #ffe14d; border: 3px outset #ffe14d; text-align: center; font-weight: bold; padding: 8px 4px }
h2 { color: #d6246e; text-align: center; font-size: 31px; margin: 20px 0 10px }
.pic { border: 4px ridge #e889b0 } .new { background: #ff0000; color: #ffff00; font: bold 15px Arial, sans-serif; padding: 2px 6px }
.price { color: #d60000; font-weight: bold } .foot { font-size: 14px; text-align: center; color: #7a5566 }
.count { background: #000; color: #35ff35; font: bold 20px "Courier New", monospace; padding: 2px 8px; letter-spacing: 4px }
</style>
</head>
<body>
<table class="frame" width="740" align="center" cellspacing="0" cellpadding="0">
<tr><td class="top"><b>Rosalinda Flowers</b><br>* * * Fresh flowers every morning * * *</td></tr>
<tr><td><table class="menu" width="100%" cellspacing="2"><tr>${[
  ['Home', 'index.html'],
  ['Bouquets', 'bouquets.html'],
  ['Weddings', 'weddings.html'],
  ['Find us', 'find-us.html'],
]
  .map(([n, f]) => `<td>${f === here ? n : `<a href="${f}">${n}</a>`}</td>`)
  .join('')}</tr></table></td></tr>
<tr><td style="padding: 6px 26px 24px">${body}</td></tr>
<tr><td class="foot"><hr>You are visitor number <span class="count">0048173</span><br><br>Best viewed in 800 x 600. Last updated: 14 May 2009<br><br></td></tr>
</table>
</body>
</html>`;
const goods = [
  ['peony', 'Pink Peony', '18'],
  ['dahlia', 'Red Dahlia', '16'],
  ['daisy', 'Big Daisy', '9'],
  ['anemone', 'Blue Anemone', '14'],
  ['ranunculus', 'Yellow Ranunculus', '15'],
] as const;
const shelf = (some: readonly (readonly [string, string, string])[]) =>
  `<table width="100%" cellpadding="8"><tr>${some
    .map(
      ([f, n, p]) =>
        `<td align="center" width="33%"><img class="pic" src="images/${f}.jpg" width="190" height="190" alt="${n}"><br><b>${n}</b><br><span class="price">&euro; ${p}</span></td>`,
    )
    .join('')}</tr></table>`;
export const oldShop: Record<string, string> = {
  'index.html': oldPage(
    'Rosalinda Flowers',
    'index.html',
    `<h2>Welcome to our Website!!!</h2><p align="center">We are a small family shop. <b>Fresh flowers every morning</b>, tied by hand.</p>${shelf(goods.slice(0, 3))}<p align="center"><span class="new">NEW!</span> We now have a <a href="bouquets.html">price list</a> on the Internet.</p><h2>Flowers of the season</h2>${shelf(goods.slice(3))}<p align="center">Call us or come by. 12 Harbour Lane.</p>`,
  ),
  'bouquets.html': oldPage(
    'Bouquets and prices',
    'bouquets.html',
    `<h2>Bouquets and prices</h2>${shelf(goods.slice(0, 3))}${shelf(goods.slice(3))}`,
  ),
  'weddings.html': oldPage(
    'Weddings',
    'weddings.html',
    `<h2>Weddings</h2><p align="center">Flowers for the whole day, from the first pin to the last table.</p>${shelf([goods[0], goods[2]])}`,
  ),
  'find-us.html': oldPage(
    'Find us',
    'find-us.html',
    `<h2>Find us</h2><p align="center">12 Harbour Lane, next to the bridge. Open 8 to 18, closed on Monday.</p>${shelf([goods[4]])}`,
  ),
};

/** The same shop today: the same words, flowers and prices. */
export const newShop = page(
  'Rosalinda Flowers',
  'Rosalinda Flowers, fresh flowers every morning.',
  `body{background:#f4eee2;color:#17392a;font-family:Geist,sans-serif;overflow-x:hidden}
header{display:flex;justify-content:space-between;align-items:center;padding:20px 24px;font-size:14px;position:relative;z-index:3}header b{font:400 27px Fernwood}
.hero{position:relative;height:min(136vw,980px);overflow:hidden}
h1{position:relative;z-index:2;text-align:center;font:400 clamp(66px,17.4vw,140px)/.86 Fernwood;letter-spacing:-.025em;padding-top:12px}
h1 span{display:block;overflow:hidden;padding-bottom:.24em;margin-bottom:-.24em}h1 span>*{display:inline-block;animation:rise 1s cubic-bezier(.2,.8,.2,1) both}h1 span:nth-child(2)>*{animation-delay:.1s}
@keyframes rise{from{transform:translateY(110%)}}
.hero img{position:absolute;animation:bloom 1.5s cubic-bezier(.2,1.1,.3,1) both;filter:drop-shadow(0 18px 22px rgba(30,50,30,.28))}
@keyframes bloom{from{transform:scale(0) rotate(-120deg)}}
.f1{width:84%;left:8%;top:36%;z-index:1;animation-delay:.1s!important}.f2{width:50%;left:-13%;top:30%;animation-delay:.3s!important}.f3{width:48%;right:-12%;top:33%;animation-delay:.4s!important}.f4{width:46%;left:-9%;top:70%;z-index:2;animation-delay:.5s!important}.f5{width:47%;right:-9%;top:69%;z-index:2;animation-delay:.6s!important}
.list{background:#17392a;color:#f4eee2;border-radius:34px 34px 0 0;padding:34px 24px 60px;position:relative;z-index:3}.list h2{font:400 44px Fernwood;margin-bottom:12px}
.row{display:flex;align-items:center;gap:16px;border-top:1px solid #ffffff26;padding:10px 0;font-size:19px}.row img{width:74px}.row b{margin-left:auto;font:400 30px Fernwood}`,
  `<header><b>Rosalinda</b><span>Bouquets &nbsp; Weddings &nbsp; Find us</span></header><section class="hero"><h1><span><em style="font-style:normal">Fresh flowers</em></span><span><i>every morning.</i></span></h1>${['peony', 'dahlia', 'anemone', 'daisy', 'ranunculus'].map((f, i) => `<img class="f${i + 1}" src="/images/${f}.webp" alt="">`).join('')}</section><section class="list"><h2>Tied by hand</h2>${goods.map(([f, n, p]) => `<div class="row"><img src="/images/${f}.webp" alt=""><span>${n}</span><b>€${p}</b></div>`).join('')}</section>`,
);
