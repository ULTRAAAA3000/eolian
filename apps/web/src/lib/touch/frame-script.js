/*
 * Runs inside the editing frame (sandboxed, no same-origin), placed in <head> so that in Design
 * mode it takes pointer events before the text editor does. It only reports what is under the
 * finger and shows styles; the page around it decides what to save.
 */
/* global addEventListener, parent, document, getComputedStyle, requestAnimationFrame, innerWidth */
(() => {
  const send = (type, data) => parent.postMessage({ touch: true, type, ...data }, '*');
  const PHONE = '(max-width: 640px)';
  const SKIP = /^(script|style|link|meta|template|noscript|br|head|title|base)$/;
  const PROPS = [
    'font-size',
    'padding-top',
    'padding-bottom',
    'border-radius',
    'text-align',
    'color',
    'background-color',
    'width',
  ];
  let on = false;
  let picked = null;
  let sheet = [];
  let live = null;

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
  const stylesOf = (el) => {
    const cs = getComputedStyle(el);
    return Object.fromEntries(PROPS.map((p) => [p, cs.getPropertyValue(p)]));
  };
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
      if (l.startsWith('@media')) phone = true;
      else if (l === '}') phone = false;
      else {
        const m = /^(.+?) \{ (.*) \}$/.exec(l);
        if (!m) continue;
        const set = {};
        for (const d of m[2].split(';')) {
          const v = /^\s*([a-z-]+): (.+?) !important\s*$/.exec(d);
          if (v) set[v[1]] = v[2];
        }
        sheet.push({ target: m[1], phone, set });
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
    const css = (r) =>
      r.target +
      '{' +
      Object.entries(r.set)
        .map(([p, v]) => p + ':' + v + ' !important')
        .join(';') +
      '}';
    live.textContent =
      sheet
        .filter((r) => !r.phone)
        .map(css)
        .join('') +
      '@media ' +
      PHONE +
      '{' +
      sheet
        .filter((r) => r.phone)
        .map(css)
        .join('') +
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
    live = document.createElement('style');
    document.documentElement.appendChild(live);
    paint();
    send('ready', { palette: palette() });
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
    if (m.type === 'mode') {
      on = !!m.on;
      document.documentElement.style.cursor = on ? 'crosshair' : '';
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
