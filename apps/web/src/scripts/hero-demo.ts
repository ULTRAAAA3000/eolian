// Scripted, offline demo: no network, no AI. State in, DOM out, so it is easy to extend.
interface State {
  theme: 'light' | 'dark';
  pricing: boolean;
  lang: 'en' | 'de';
  hours: 'a' | 'b';
}
interface Scenario {
  prompt: string;
  tool: string;
  result: string;
  apply: (s: State) => State;
}

const EN: Record<string, string> = {
  nav: 'Bread · Visit · Contact',
  kicker: 'Small-batch bakery',
  title: 'Bread that takes its time.',
  lead: 'Sourdough, rye and morning pastries, baked in Brno since 2016.',
  cta: 'Order for tomorrow',
  pricesTitle: "Today's prices",
  p1: 'Sourdough loaf',
  p2: 'Rye, seeded',
  p3: 'Butter croissant',
  hoursLabel: 'Open',
};
const DE: Record<string, string> = {
  nav: 'Brot · Besuch · Kontakt',
  kicker: 'Kleine Backstube',
  title: 'Brot, das sich Zeit nimmt.',
  lead: 'Sauerteig, Roggen und Frühstücksgebäck, seit 2016 in Brünn gebacken.',
  cta: 'Für morgen bestellen',
  pricesTitle: 'Preise heute',
  p1: 'Sauerteigbrot',
  p2: 'Roggen mit Körnern',
  p3: 'Butter-Croissant',
  hoursLabel: 'Geöffnet',
};
const HOURS = {
  en: { a: 'Mon–Sat 7:00–18:00', b: 'Mon–Thu 9:00–17:00' },
  de: { a: 'Mo–Sa 7:00–18:00', b: 'Mo–Do 9:00–17:00' },
};

const scenarios: Record<string, Scenario> = {
  dark: {
    prompt: 'Make the site dark and bold, like a night bakery.',
    tool: 'edit_theme  →  styles/theme.json',
    result: 'Theme switched to “night”.',
    apply: (s) => ({ ...s, theme: s.theme === 'dark' ? 'light' : 'dark' }),
  },
  pricing: {
    prompt: 'Add today’s price list under the intro.',
    tool: 'add_section  →  content/home.json',
    result: 'Added “prices” with 3 items.',
    apply: (s) => ({ ...s, pricing: !s.pricing }),
  },
  german: {
    prompt: 'Translate the whole site to German.',
    tool: 'translate_site  →  14 strings, de',
    result: 'German version published.',
    apply: (s) => ({ ...s, lang: s.lang === 'de' ? 'en' : 'de' }),
  },
  hours: {
    prompt: 'We now open 9 to 5, and we are closed on Fridays.',
    tool: 'edit_content  →  content/contact.json',
    result: 'Opening hours updated.',
    apply: (s) => ({ ...s, hours: s.hours === 'a' ? 'b' : 'a' }),
  },
};

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T | null;
const site = $('#site');
const promptEl = $('#demo-prompt');
const toolEl = $('#demo-tool');
const resultEl = $('#demo-result');
const statusEl = $('#demo-status');
const undoBtn = $<HTMLButtonElement>('#demo-undo');
const logEl = $('#demo-log');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

if (site && promptEl && toolEl && resultEl && statusEl && undoBtn && logEl) {
  let state: State = { theme: 'light', pricing: false, lang: 'en', hours: 'a' };
  const history: { state: State; hash: string; msg: string }[] = [];
  let busy = false;
  let userTouched = false;
  let autoplay: number | undefined;

  const hash = () => Math.random().toString(16).slice(2, 9);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, reduce ? 0 : ms));

  function render(s: State, changed?: string) {
    const dict = s.lang === 'de' ? DE : EN;
    site!.dataset.theme = s.theme;
    site!.dataset.pricing = s.pricing ? 'on' : 'off';
    site!.querySelectorAll<HTMLElement>('[data-k]').forEach((el) => {
      const k = el.dataset.k!;
      const next = k === 'hours' ? HOURS[s.lang][s.hours] : dict[k];
      if (next && el.textContent !== next) {
        el.textContent = next;
        if (!reduce && changed !== 'dark') {
          el.classList.remove('flash');
          void el.offsetWidth;
          el.classList.add('flash');
        }
      }
    });
  }

  function paintLog() {
    logEl!.innerHTML = history
      .slice(-4)
      .reverse()
      .map(
        (h, i) =>
          `<li class="${i === 0 ? 'text-paper' : ''}"><span class="text-brand">${h.hash}</span> ${h.msg}</li>`,
      )
      .join('');
    undoBtn!.disabled = history.length === 0 || busy;
  }

  async function typeInto(el: HTMLElement, text: string) {
    el.textContent = '';
    if (reduce) {
      el.textContent = text;
      return;
    }
    for (const ch of text) {
      el.textContent += ch;
      await sleep(18);
    }
  }

  async function run(id: string) {
    const sc = scenarios[id];
    if (!sc || busy) return;
    busy = true;
    undoBtn!.disabled = true;
    statusEl!.textContent = 'working…';
    toolEl!.textContent = '';
    resultEl!.textContent = '';
    await typeInto(promptEl!, '› ' + sc.prompt);
    await sleep(350);
    toolEl!.textContent = sc.tool;
    await sleep(500);
    state = sc.apply(state);
    render(state, id);
    const h = hash();
    history.push({ state, hash: h, msg: sc.result });
    resultEl!.textContent = `✓ ${sc.result} Commit ${h}.`;
    statusEl!.textContent = 'published';
    busy = false;
    paintLog();
  }

  function undo() {
    if (busy || history.length === 0) return;
    history.pop();
    const prev = history.at(-1)?.state ?? {
      theme: 'light',
      pricing: false,
      lang: 'en',
      hours: 'a',
    };
    state = prev as State;
    render(state);
    promptEl!.textContent = '› Undo the last change.';
    toolEl!.textContent = 'rollback  →  new commit';
    resultEl!.textContent = '✓ Rolled back. History stays intact.';
    statusEl!.textContent = 'rolled back';
    paintLog();
  }

  document.querySelectorAll<HTMLButtonElement>('[data-demo]').forEach((b) =>
    b.addEventListener('click', () => {
      userTouched = true;
      window.clearInterval(autoplay);
      run(b.dataset.demo!);
    }),
  );
  undoBtn.addEventListener('click', () => {
    userTouched = true;
    window.clearInterval(autoplay);
    undo();
  });

  // Gentle autoplay once on screen, so the page is alive before anyone clicks. Stops on first touch.
  const order = ['dark', 'pricing', 'german', 'hours'];
  let step = 0;
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries[0].isIntersecting || userTouched || reduce) return;
      io.disconnect();
      autoplay = window.setInterval(() => {
        if (userTouched || step >= order.length) return window.clearInterval(autoplay);
        run(order[step++]);
      }, 5200);
      setTimeout(() => !userTouched && step === 0 && run(order[step++]), 1200);
    },
    { threshold: 0.4 },
  );
  io.observe(site);
  paintLog();
}
