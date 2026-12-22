/*
 * Runs inside the editing frame (sandboxed, no same-origin), placed in <head> so that in Design
 * mode it takes pointer events before the text editor does. It only reports what is under the
 * finger and shows styles; the page around it decides what to save.
 */
/* global addEventListener, parent, document, getComputedStyle, requestAnimationFrame, innerWidth, ResizeObserver */
(() => {
  const send = (type, data) => parent.postMessage({ touch: true, type, ...data }, '*');
  const PHONE = '(max-width: 640px)';
  const WIDE = '(min-width: 641px)';
  // The same split as core/touch/style.ts, so the preview is what gets saved.
  const WIDE_ONLY =
    /^(?:(?:font-size|letter-spacing|width|max-width|height|min-height|padding|margin|gap|row-gap|column-gap|grid-template-columns|grid-column|flex-direction)(?:-|$)|(?:flex|box-sizing|aspect-ratio)$)/;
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
    'background-image',
    'line-height',
    'gap',
    'width',
    'display',
  ];
  const INLINE = /^(a|span|strong|em|b|i|small|mark|br|sup|sub|u|s|code|time|abbr|svg)$/;
  const isPress = (el) => /^(a|button)$/.test(tag(el));
  // Words of its own (not only inside blocks): then "size" means the size of the text.
  const hasText = (el) =>
    !/^(img|video|svg|input|select|textarea)$/.test(tag(el)) &&
    [...el.children].every((c) => INLINE.test(tag(c))) &&
    (isPress(el)
      ? !!el.textContent.trim()
      : [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  let on = false;
  let picked = null;
  let sheet = [];
  let live = null;
  let calm = {};
  // Targets that got a lasting name (data-eolian) since the page was opened.
  let names = {};

  const tag = (el) => el.tagName.toLowerCase();
  function targetOf(el) {
    if (el === document.body) return 'body';
    if (/^[a-z0-9]{1,12}$/.test(el.dataset.eolian || ''))
      return '[data-eolian="' + el.dataset.eolian + '"]';
    if (/^[A-Za-z][\w-]{0,63}$/.test(el.id) && document.querySelectorAll('#' + el.id).length === 1)
      return '#' + el.id;
    // The number of the element in the source; script-made elements have none.
    if (el.dataset.eolAt) return '[data-eol-at="' + el.dataset.eolAt + '"]';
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
  /* A neighbour to swap with: both must be in the source of the page. */
  function swapWith(el, step) {
    const s = el !== document.body && el.dataset.eolAt ? peer(el, step) : null;
    return s && s.dataset.eolAt ? targetOf(s) : null;
  }
  /* A tap on a word means the headline, a tap on a label means its button. */
  function whole(el) {
    let n = el;
    while (n.parentElement && INLINE.test(tag(n)) && !isPress(n) && hasText(n.parentElement))
      n = n.parentElement;
    return n;
  }

  /* Tries styles on an element, measures, and leaves no trace. */
  function trying(el, set, measure) {
    const before = el.getAttribute('style');
    for (const [p, v] of Object.entries(set)) el.style.setProperty(p, v, 'important');
    const result = measure();
    if (before === null) el.removeAttribute('style');
    else el.setAttribute('style', before);
    return result;
  }
  /*
   * What a width means here depends on the layout around the element (grid cell, flex row, padding,
   * centring), so it is measured: `full` is the width at 100%, `follow` is how much the right edge
   * moves when the width grows by one pixel (1 from the left, 0.5 centred, 0 from the right).
   */
  function sizing(el) {
    const cs = getComputedStyle(el);
    const around = el.parentElement ? getComputedStyle(el.parentElement) : cs;
    const inRow = /flex$/.test(around.display) && /^row/.test(around.flexDirection);
    const fix = { 'max-width': '100%', 'box-sizing': 'border-box' };
    if (cs.display === 'inline') fix.display = 'inline-block';
    if (inRow) fix.flex = '0 1 auto';
    if (/^(img|video)$/.test(tag(el))) {
      const r = el.getBoundingClientRect();
      fix.height = 'auto';
      fix['aspect-ratio'] = Math.round(r.width) + ' / ' + Math.round(r.height);
    }
    const probe = { ...fix, transition: 'none', ...(inRow ? { flex: '0 0 auto' } : {}) };
    const at = (width) =>
      trying(el, { ...probe, width }, () => {
        const r = el.getBoundingClientRect();
        return { w: r.width, right: r.right };
      });
    const full = at('100%').w || 1;
    const [a, b] = [at('40%'), at('50%')];
    const follow = b.w > a.w ? (b.right - a.right) / (b.w - a.w) : 1;
    const size = parseFloat(cs.fontSize);
    // A line height in pixels would let bigger text run into itself, so it becomes a ratio.
    const grown = trying(
      el,
      { transition: 'none', 'font-size': size * 2 + 'px' },
      () => getComputedStyle(el).lineHeight,
    );
    const line = parseFloat(cs.lineHeight);
    return {
      full,
      follow: follow > 0.8 ? 1 : follow > 0.2 ? 0.5 : 0,
      fix,
      line: line && grown === cs.lineHeight ? String(Math.round((line / size) * 100) / 100) : null,
    };
  }
  /* What else has to change for a colour to be seen: gradients lie over plain colours. */
  function colouring(el) {
    const cs = getComputedStyle(el);
    const gradient = /gradient\(/.test(cs.backgroundImage) && !/url\(/.test(cs.backgroundImage);
    const clipped = cs.webkitTextFillColor !== cs.color;
    return { gradient: gradient && !clipped, clipped };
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
    if (picked && !picked.isConnected) picked = find(targetOf(picked));
    watch();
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
        size: sizing(picked),
        colour: colouring(picked),
        styles: stylesOf(picked),
        text: hasText(picked),
        crumbs: crumbs.slice(-4),
        around,
        up: swapWith(picked, 'previousElementSibling'),
        down: swapWith(picked, 'nextElementSibling'),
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
    // Pages from before lasting names: speak of those elements the way `targetOf` does.
    for (const r of sheet) {
      const el = find(r.target);
      if (el) r.target = targetOf(el);
    }
  }
  function apply(rules) {
    for (const rule of rules) {
      const target = names[rule.target] || rule.target;
      let at = sheet.find((r) => r.target === target && r.phone === !!rule.phone);
      if (!at) sheet.push((at = { target, phone: !!rule.phone, set: {} }));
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

  /* The save gave elements their lasting names. */
  function rename(anchors) {
    for (const [from, to] of Object.entries(anchors)) {
      const el = find(from);
      if (el) el.dataset.eolian = to.slice(14, -2);
      names[from] = to;
    }
    const old = sheet;
    sheet = [];
    apply(old);
  }
  /* The swap is saved: do the same here, and give elements their new numbers. */
  function swap(a, b, order, regions) {
    const [one, two] = [find(a), find(b)];
    if (one && two) {
      const spot = document.createTextNode('');
      one.before(spot);
      two.before(one);
      spot.replaceWith(two);
    }
    const renumber = (key, list) => {
      const place = new Map(list.map((old, now) => [String(old), String(now)]));
      for (const el of document.querySelectorAll(key === 'eol' ? '[data-eol]' : '[data-eol-at]'))
        el.dataset[key] = place.get(el.dataset[key]) || '';
    };
    renumber('eol', regions);
    renumber('eolAt', order);
    names = {};
    report('update');
    if (picked) picked.scrollIntoView({ block: 'nearest' });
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

  // Pictures that load, fonts and scripts move things: the outline has to stay on its element.
  const sizes = new ResizeObserver(() => follow());
  function watch() {
    sizes.disconnect();
    if (!on || !picked) return;
    sizes.observe(picked);
    sizes.observe(document.documentElement);
  }
  const ready = () => send('ready', { palette: palette(), fonts: fonts(), sheet });

  addEventListener('DOMContentLoaded', () => {
    readSheet();
    calm = document.createElement('style');
    calm.textContent =
      '[data-eol]{outline-color:transparent!important;cursor:crosshair!important}' +
      // Changes show at once, and a long press selects a block, not its words.
      '*,*::before,*::after{transition:none!important;scroll-behavior:auto!important;' +
      '-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none}';
    document.documentElement.appendChild(calm);
    calm.disabled = !on;
    live = document.createElement('style');
    document.documentElement.appendChild(live);
    paint();
    ready();
  });
  for (const type of ['mousedown', 'click', 'dblclick', 'submit', 'input']) {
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
        // The whole headline or button first; a second tap on the same place goes inside it.
        const outer = whole(el);
        picked = outer === picked ? el : outer;
        report();
      },
      true,
    );
  }
  addEventListener(
    'keydown',
    (e) => {
      if (!on) return;
      e.stopImmediatePropagation();
      const undo = (e.metaKey || e.ctrlKey) && !e.shiftKey && e.code === 'KeyZ';
      if (undo) e.preventDefault();
      if (undo || e.key === 'Escape') send(undo ? 'undo' : 'escape');
    },
    true,
  );
  addEventListener('scroll', follow, true);
  addEventListener('resize', () => on && picked && report('update'));
  addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== parent || !m || !m.touch) return;
    // The frame can load before the page around it listens, so it is asked again.
    if (m.type === 'hello' && live) ready();
    if (m.type === 'mode') {
      on = !!m.on;
      document.documentElement.style.cursor = on ? 'crosshair' : '';
      // The text editor's dashed boxes would compete with the selection.
      calm.disabled = !on;
      if (on) {
        if (document.activeElement) document.activeElement.blur();
        for (const el of document.querySelectorAll('[contenteditable=true]'))
          el.removeAttribute('contenteditable');
      }
      if (!on) {
        picked = null;
        report();
      }
    }
    if (m.type === 'pick') {
      picked = m.target ? find(m.target) : null;
      report();
    }
    if (m.type === 'apply') {
      apply(m.rules);
      // While a handle or slider moves only the outline is needed; the rest would fight the hand.
      if (m.quiet) follow();
      else if (picked) requestAnimationFrame(() => report('update'));
    }
    if (m.type === 'named') {
      rename(m.anchors);
      if (picked) report('update');
    }
    if (m.type === 'moved') swap(m.target, m.other, m.order, m.regions);
  });
})();
