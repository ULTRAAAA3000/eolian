/*
 * Runs inside the editing frame (sandboxed, no same-origin), placed in <head> so that in Design
 * mode it takes pointer events before the text editor does. It only reports what is under the
 * finger and shows styles; the page around it decides what to save.
 */
/* global addEventListener, parent, document, getComputedStyle, requestAnimationFrame, innerWidth */
(() => {
  const send = (type, data) => parent.postMessage({ touch: true, type, ...data }, '*');
  const PHONE = '(max-width: 640px)';
  const WIDE = '(min-width: 641px)';
  // The same split as core/touch/style.ts, so the preview is what gets saved.
  const WIDE_ONLY =
    /^(font-size|letter-spacing|width|max-width|height|min-height|padding|margin|gap|row-gap|column-gap|grid-template-columns|grid-column|flex-direction)(-|$)/;
  const SKIP = /^(script|style|link|meta|template|noscript|br|head|title|base)$/;
  const PROPS = [
    'font-family',
    'font-size',
    'font-weight',
    'padding-top',
    'padding-bottom',
    'border-radius',
    'text-align',
    'color',
    'background-color',
    'width',
    'display',
  ];
  // Words of its own (not only inside children): then the corner handle sizes the text.
  const INLINE = /^(a|span|strong|em|b|i|small|mark|br|sup|sub|u|code)$/;
  const hasText = (el) =>
    !/^(img|video|svg|input|select|textarea)$/.test(el.tagName.toLowerCase()) &&
    [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) &&
    [...el.children].every((c) => INLINE.test(c.tagName.toLowerCase()));
  let on = false;
  let picked = null;
  let sheet = [];
  let live = null;
  let calm = {};

  const tag = (el) => el.tagName.toLowerCase();
  function targetOf(el) {
    if (/^[A-Za-z][\w-]{0,63}$/.test(el.id) && document.querySelectorAll('#' + el.id).length === 1)
      return '#' + el.id;
    const steps = [];
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      let i = 1;
      for (let s = n.previousElementSibling; s; s = s.previousElementSibling)
        if (s.tagName === n.tagName) i++;
      steps.unshift(tag(n) + ':nth-of-type(' + i + ')');
    }
    return ['body', ...steps].join(' > ');
  }
  const find = (target) => {
    try {
      return document.querySelector(target);
    } catch {
      return null;
    }
  };
  const NAMES = {
    a: 'Link',
    button: 'Button',
    img: 'Picture',
    h1: 'Headline',
    h2: 'Heading',
    h3: 'Heading',
    p: 'Text',
    ul: 'List',
    ol: 'List',
    li: 'List item',
    nav: 'Menu',
    header: 'Header',
    footer: 'Footer',
    section: 'Section',
    form: 'Form',
    main: 'Page',
    body: 'Page',
  };
  const nameOf = (el) => NAMES[tag(el)] || (el.children.length ? 'Block' : 'Text');
  const visible = (el) => el && !SKIP.test(tag(el)) && el.getClientRects().length > 0;
  function peer(el, step) {
    let s = el[step];
    while (s && !visible(s)) s = s[step];
    return s;
  }
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  };
  // Quotes are not allowed in saved values, and CSS does not need them around font names.
  const bare = (v) => v.replace(/["']/g, '');
  const stylesOf = (el) => {
    const cs = getComputedStyle(el);
    return Object.fromEntries(PROPS.map((p) => [p, bare(cs.getPropertyValue(p))]));
  };
  /* The typefaces this page already uses, the most used first. */
  function fonts() {
    const seen = new Map();
    for (const el of [document.body, ...document.querySelectorAll('body *')].slice(0, 400)) {
      const f = bare(getComputedStyle(el).fontFamily);
      if (f.length <= 160 && /^[A-Za-z0-9 ,_-]+$/.test(f)) seen.set(f, (seen.get(f) || 0) + 1);
    }
    return [...seen]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([f]) => f);
  }
  const brief = (el) => ({
    target: targetOf(el),
    tag: tag(el),
    text: el.children.length > 3 ? '' : (el.textContent || el.alt || '').trim().slice(0, 80),
    styles: stylesOf(el),
  });
  function palette() {
    const seen = new Map();
    for (const el of [document.body, ...document.querySelectorAll('body *')].slice(0, 400)) {
      const cs = getComputedStyle(el);
      for (const c of [cs.color, cs.backgroundColor]) {
        if (!/^rgb\(/.test(c)) continue;
        seen.set(c, (seen.get(c) || 0) + 1);
      }
    }
    return [...seen]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 7)
      .map(([c]) => c);
  }

  function report(type = 'select') {
    if (!picked) return send('select', { el: null });
    const crumbs = [];
    for (let n = picked; n && n !== document.documentElement; n = n.parentElement)
      crumbs.unshift({ target: targetOf(n), label: nameOf(n) });
    const around = [
      picked,
      picked.parentElement,
      peer(picked, 'previousElementSibling'),
      peer(picked, 'nextElementSibling'),
      ...[...picked.querySelectorAll('*')].slice(0, 24),
    ]
      .filter((e, i, all) => e && visible(e) && all.indexOf(e) === i)
      .map(brief);
    const target = targetOf(picked);
    send(type, {
      el: {
        target,
        tag: tag(picked),
        label: nameOf(picked),
        rect: rectOf(picked),
        parentWidth: picked.parentElement ? picked.parentElement.clientWidth : innerWidth,
        styles: stylesOf(picked),
        text: hasText(picked),
        values: Object.fromEntries(
          sheet.filter((r) => r.target === target).map((r) => [r.phone ? 'phone' : 'all', r.set]),
        ),
        crumbs: crumbs.slice(-4),
        around,
        canUp: picked !== document.body && !!peer(picked, 'previousElementSibling'),
        canDown: picked !== document.body && !!peer(picked, 'nextElementSibling'),
      },
      viewport: innerWidth,
    });
  }

  /* The page's own Touch block is taken over, so that removing a value shows at once. */
  function readSheet() {
    const block = document.querySelector('style[data-eolian-touch]');
    let phone = false;
    for (const line of (block ? block.textContent : '').split('\n')) {
      const l = line.trim();
      if (l.startsWith('@media')) phone = l.includes(PHONE);
      else if (l === '}') phone = false;
      else {
        const m = /^(.+?) \{ (.*) \}$/.exec(l);
        if (!m) continue;
        const set = {};
        for (const d of m[2].split(';')) {
          const v = /^\s*([a-z-]+): (.+?) !important\s*$/.exec(d);
          if (v) set[v[1]] = v[2];
        }
        const at = sheet.find((r) => r.target === m[1] && r.phone === phone);
        if (at) Object.assign(at.set, set);
        else sheet.push({ target: m[1], phone, set });
      }
    }
    if (block) block.remove();
  }
  function apply(rules) {
    for (const rule of rules) {
      let at = sheet.find((r) => r.target === rule.target && r.phone === !!rule.phone);
      if (!at) sheet.push((at = { target: rule.target, phone: !!rule.phone, set: {} }));
      for (const [p, v] of Object.entries(rule.set)) {
        if (v === null) delete at.set[p];
        else at.set[p] = v;
      }
    }
    paint();
  }
  function paint() {
    const css = (phone, wants) =>
      sheet
        .filter((r) => r.phone === phone)
        .map(
          (r) =>
            r.target +
            '{' +
            Object.entries(r.set)
              .filter(([p]) => wants(p))
              .map(([p, v]) => p + ':' + v + ' !important')
              .join(';') +
            '}',
        )
        .join('');
    live.textContent =
      css(false, (p) => !WIDE_ONLY.test(p)) +
      '@media ' +
      WIDE +
      '{' +
      css(false, (p) => WIDE_ONLY.test(p)) +
      '}' +
      '@media ' +
      PHONE +
      '{' +
      css(true, () => true) +
      '}';
  }

  let queued = false;
  const follow = () => {
    if (queued || !on || !picked) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (picked) send('rect', { rect: rectOf(picked) });
    });
  };

  addEventListener('DOMContentLoaded', () => {
    readSheet();
    calm = document.createElement('style');
    calm.textContent = '[data-eol]{outline-color:transparent!important;cursor:crosshair!important}';
    document.documentElement.appendChild(calm);
    calm.disabled = !on;
    live = document.createElement('style');
    document.documentElement.appendChild(live);
    paint();
    send('ready', { palette: palette(), fonts: fonts() });
  });
  for (const type of ['click', 'dblclick', 'submit', 'keydown', 'input']) {
    addEventListener(
      type,
      (e) => {
        if (!on) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (type !== 'click') return;
        let el = e.target;
        while (el && (el.ownerSVGElement || !visible(el)))
          el = el.parentElement || el.ownerSVGElement;
        if (!el || el === document.documentElement) return;
        picked = el;
        report();
      },
      true,
    );
  }
  addEventListener('scroll', follow, true);
  addEventListener('resize', () => on && picked && report('update'));
  addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== parent || !m || !m.touch) return;
    // The frame can load before the page around it listens, so it is asked again.
    if (m.type === 'hello' && live) send('ready', { palette: palette(), fonts: fonts() });
    if (m.type === 'mode') {
      on = !!m.on;
      document.documentElement.style.cursor = on ? 'crosshair' : '';
      // The text editor's dashed boxes would compete with the selection.
      calm.disabled = !on;
      if (on && document.activeElement) document.activeElement.blur();
      if (!on) {
        picked = null;
        report();
      }
    }
    if (m.type === 'pick') {
      picked = find(m.target);
      report();
    }
    if (m.type === 'apply') {
      apply(m.rules);
      if (picked) requestAnimationFrame(() => report('update'));
    }
  });
})();
