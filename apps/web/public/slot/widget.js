/*
 * Eolian Slot: the booking block on a site. Draws into any element with
 * data-eolian-booking="<site>" (new booking) or data-eolian-booking-manage (the page behind the
 * links in emails). Fonts and text colour come from the page; set --eol-slot-accent on the block
 * to colour the main button. Everything from the server is written as text, never as HTML.
 */
(function () {
  'use strict';
  if (window.__eolSlot) return;
  window.__eolSlot = true;

  var API = new URL('/api/slot/', document.currentScript.src).href;

  var CSS =
    ':host{display:block;font:inherit;color:inherit;text-align:left}' +
    '*{box-sizing:border-box}' +
    'h3{font:inherit;font-size:.75em;letter-spacing:.08em;text-transform:uppercase;opacity:.7;margin:1.4em 0 .6em}' +
    'p{margin:.6em 0}' +
    '.row{display:flex;flex-wrap:wrap;gap:.5em}' +
    '.days{display:flex;gap:.4em;overflow-x:auto;padding-bottom:.4em;scrollbar-width:thin}' +
    'button{font:inherit;color:inherit;background:transparent;cursor:pointer;min-height:44px;padding:.55em .9em;' +
    'border:1px solid color-mix(in srgb,currentColor 28%,transparent);border-radius:10px;line-height:1.25}' +
    'button:hover{border-color:currentColor}' +
    'button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid currentColor;outline-offset:2px}' +
    'button[aria-pressed=true]{border-color:currentColor;box-shadow:inset 0 0 0 1px currentColor;background:color-mix(in srgb,currentColor 12%,transparent)}' +
    'button small{display:block;opacity:.7;font-size:.8em}' +
    '.days button{flex:0 0 auto;min-width:4.6em;text-align:center}' +
    '.services button{text-align:left;flex:1 1 12em}' +
    'label{display:block;margin:.7em 0;font-size:.9em}' +
    'input,textarea{display:block;width:100%;margin-top:.25em;font:inherit;font-size:max(16px,1em);color:inherit;background:transparent;' +
    'border:1px solid color-mix(in srgb,currentColor 28%,transparent);border-radius:10px;padding:.6em .75em;min-height:44px}' +
    '.go{width:100%;margin-top:.6em;font-weight:600;border-color:currentColor;background:var(--eol-slot-accent,color-mix(in srgb,currentColor 14%,transparent));color:var(--eol-slot-accent-text,inherit)}' +
    '.go[disabled]{opacity:.5;cursor:default}' +
    '.items{list-style:none;margin:0;padding:0}' +
    '.items li{display:flex;gap:.8em;align-items:center;padding:.7em 0;border-bottom:1px solid color-mix(in srgb,currentColor 14%,transparent)}' +
    '.items img{width:64px;height:64px;object-fit:cover;border-radius:8px;flex:0 0 auto}' +
    '.what{flex:1;min-width:0;overflow-wrap:anywhere}' +
    '.what small{display:block;opacity:.7;font-size:.85em}' +
    '.count{display:flex;align-items:center;gap:.3em;flex:0 0 auto}' +
    '.count button{min-width:44px;padding:0}' +
    '.count output{min-width:1.8em;text-align:center}' +
    '.total{display:flex;justify-content:space-between;gap:1em;font-weight:600}' +
    '.hp{position:absolute;left:-9999px;width:1px;height:1px}' +
    '.msg{border:1px solid color-mix(in srgb,currentColor 35%,transparent);border-radius:10px;padding:.8em 1em}' +
    '.fine{font-size:.8em;opacity:.7}';

  /* The words, per language. {x} is filled in. */
  var WORDS = {
    en: {
      offline: 'No connection. Please try again.',
      loading: 'Loading…',
      loadingTimes: 'Loading times…',
      noTimes: 'No free times in these two weeks.',
      zone: 'Times are in {x}.',
      earlier: '← Earlier',
      later: 'Later dates →',
      day: 'Day',
      time: 'Time',
      name: 'Your name',
      email: 'Email',
      phone: 'Phone (optional)',
      note: 'Note (optional)',
      details: 'Your details',
      book: 'Book',
      forMembers: 'For members',
      signInFirst: 'This is for members. Sign in first.',
      signIn: 'Sign in',
      order: 'Order',
      fine: 'You confirm by email. {x} gets these details to arrange it; they are deleted 90 days after.',
      when: 'When',
      service: 'Service',
      with: 'With',
      anyone: 'Anyone',
      choose: 'Choose',
      people: 'How many people',
      total: 'To pay on the spot',
      soldOut: 'Sold out',
      allergens: 'Allergens: {x}',
      more: 'One more: {x}',
      less: 'One less: {x}',
      min: '{x} min',
      checkBooking:
        'Check your email. Press “Confirm booking” within 30 minutes to keep this time.',
      checkOrder:
        'Check your email. Press “Confirm order” within 30 minutes, or the order is dropped.',
      pending: 'Not booked yet. Confirm to keep this time.',
      confirmed: 'Booked.',
      cancelled: 'This booking is cancelled.',
      expired: 'This request has expired.',
      unsent: 'We could not send the email, so please note the time below.',
      pendingOrder: 'Not ordered yet. Confirm to place the order.',
      confirmedOrder: 'Ordered.',
      cancelledOrder: 'This order is cancelled.',
      cancelOrder: 'Cancel order',
      confirm: 'Confirm booking',
      confirmOrder: 'Confirm order',
      done: 'Done.',
      sent: 'We sent the details to your email.',
      movedDone: 'Moved.',
      sentTime: 'We sent the new time to your email.',
      cancelledDone: 'Cancelled.',
      calendar: 'Add to calendar',
      move: 'Move',
      moveHere: 'Move to this time',
      newTime: 'New time',
      cancel: 'Cancel booking',
      again: 'Press again to cancel',
      closed: 'Changes online close {x} hours before the time. Contact the business.',
      persons: '{x} people',
      openLink: 'Open this page with the link from your email.',
    },
    cs: {
      offline: 'Bez připojení. Zkuste to znovu.',
      loading: 'Načítání…',
      loadingTimes: 'Načítání termínů…',
      noTimes: 'V těchto dvou týdnech není volný termín.',
      zone: 'Časy jsou v pásmu {x}.',
      earlier: '← Dřívější',
      later: 'Pozdější dny →',
      day: 'Den',
      time: 'Čas',
      name: 'Vaše jméno',
      email: 'E-mail',
      phone: 'Telefon (nepovinný)',
      note: 'Poznámka (nepovinná)',
      details: 'Vaše údaje',
      book: 'Rezervovat',
      forMembers: 'Pro členy',
      signInFirst: 'Toto je jen pro členy. Nejdřív se přihlaste.',
      signIn: 'Přihlásit se',
      order: 'Objednat',
      fine: 'Potvrdíte e-mailem. {x} tyto údaje dostane, aby vše zařídil; po 90 dnech se smažou.',
      when: 'Kdy',
      service: 'Služba',
      with: 'U koho',
      anyone: 'Kdokoli',
      choose: 'Vyberte si',
      people: 'Počet osob',
      total: 'K zaplacení na místě',
      soldOut: 'Vyprodáno',
      allergens: 'Alergeny: {x}',
      more: 'Přidat: {x}',
      less: 'Ubrat: {x}',
      min: '{x} min',
      checkBooking:
        'Zkontrolujte e-mail. Do 30 minut stiskněte „Potvrdit rezervaci“, jinak termín propadne.',
      checkOrder:
        'Zkontrolujte e-mail. Do 30 minut stiskněte „Potvrdit objednávku“, jinak propadne.',
      pending: 'Ještě nerezervováno. Potvrďte, ať vám termín zůstane.',
      confirmed: 'Rezervováno.',
      cancelled: 'Tato rezervace je zrušená.',
      expired: 'Žádost vypršela.',
      unsent: 'E-mail se nepodařilo odeslat, poznamenejte si prosím termín níže.',
      pendingOrder: 'Ještě neobjednáno. Objednávka platí až po potvrzení.',
      confirmedOrder: 'Objednáno.',
      cancelledOrder: 'Tato objednávka je zrušená.',
      cancelOrder: 'Zrušit objednávku',
      confirm: 'Potvrdit rezervaci',
      confirmOrder: 'Potvrdit objednávku',
      done: 'Hotovo.',
      sent: 'Podrobnosti jsme poslali na váš e-mail.',
      movedDone: 'Přesunuto.',
      sentTime: 'Nový termín jsme poslali na váš e-mail.',
      cancelledDone: 'Zrušeno.',
      calendar: 'Přidat do kalendáře',
      move: 'Přesunout',
      moveHere: 'Přesunout na tento čas',
      newTime: 'Nový termín',
      cancel: 'Zrušit rezervaci',
      again: 'Stiskněte znovu pro zrušení',
      closed: 'Online lze měnit nejpozději {x} h předem. Ozvěte se provozovně.',
      persons: 'Počet osob: {x}',
      openLink: 'Otevřete tuto stránku odkazem z e-mailu.',
    },
    ru: {
      offline: 'Нет соединения. Попробуйте ещё раз.',
      loading: 'Загрузка…',
      loadingTimes: 'Загружаем время…',
      noTimes: 'В эти две недели свободного времени нет.',
      zone: 'Время указано по поясу {x}.',
      earlier: '← Раньше',
      later: 'Позже →',
      day: 'День',
      time: 'Время',
      name: 'Ваше имя',
      email: 'Почта',
      phone: 'Телефон (необязательно)',
      note: 'Комментарий (необязательно)',
      details: 'Ваши данные',
      book: 'Записаться',
      forMembers: 'Для своих',
      signInFirst: 'Это только для своих. Сначала войдите.',
      signIn: 'Войти',
      order: 'Заказать',
      fine: 'Подтверждение придёт по почте. {x} получит эти данные, чтобы всё организовать; через 90 дней они удаляются.',
      when: 'Когда',
      service: 'Услуга',
      with: 'К кому',
      anyone: 'Любой',
      choose: 'Выберите',
      people: 'Сколько человек',
      total: 'Оплата на месте',
      soldOut: 'Закончилось',
      allergens: 'Аллергены: {x}',
      more: 'Добавить: {x}',
      less: 'Убрать: {x}',
      min: '{x} мин',
      checkBooking:
        'Проверьте почту. Нажмите «Подтвердить запись» в течение 30 минут, иначе время освободится.',
      checkOrder:
        'Проверьте почту. Нажмите «Подтвердить заказ» в течение 30 минут, иначе заказ отменится.',
      pending: 'Ещё не записаны. Подтвердите, чтобы время осталось за вами.',
      confirmed: 'Записано.',
      cancelled: 'Эта запись отменена.',
      expired: 'Заявка истекла.',
      unsent: 'Письмо отправить не удалось, запишите время ниже.',
      pendingOrder: 'Ещё не заказано. Подтвердите, чтобы заказ приняли.',
      confirmedOrder: 'Заказано.',
      cancelledOrder: 'Этот заказ отменён.',
      cancelOrder: 'Отменить заказ',
      confirm: 'Подтвердить запись',
      confirmOrder: 'Подтвердить заказ',
      done: 'Готово.',
      sent: 'Подробности отправили на почту.',
      movedDone: 'Перенесено.',
      sentTime: 'Новое время отправили на почту.',
      cancelledDone: 'Отменено.',
      calendar: 'Добавить в календарь',
      move: 'Перенести',
      moveHere: 'Перенести на это время',
      newTime: 'Новое время',
      cancel: 'Отменить запись',
      again: 'Нажмите ещё раз, чтобы отменить',
      closed: 'Изменить онлайн можно не позже чем за {x} ч. Свяжитесь с заведением.',
      persons: 'Человек: {x}',
      openLink: 'Откройте эту страницу по ссылке из письма.',
    },
  };

  /* Returns the lookup for one language. */
  function words(lang) {
    var list = WORDS[lang] || WORDS.en;
    var t = function (key, x) {
      return list[key].replace('{x}', x === undefined ? '' : x);
    };
    t.lang = WORDS[lang] ? lang : 'en';
    /* English keeps the visitor's own way of writing dates. */
    t.locale = t.lang === 'en' ? undefined : t.lang;
    return t;
  }

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    for (var k in attrs || {}) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'text') n.textContent = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    (children || []).forEach(function (c) {
      if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return n;
  }

  function request(path, body, offline) {
    return fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'content-type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
    })
      .then(function (r) {
        return r.json().then(function (v) {
          v.status = r.status;
          return v;
        });
      })
      .catch(function () {
        return { ok: false, message: offline || WORDS.en.offline };
      });
  }

  function root(host) {
    var shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(el('style', { text: CSS }));
    var box = el('div', { 'aria-live': 'polite' });
    shadow.appendChild(box);
    return box;
  }

  function fill(node, children) {
    node.textContent = '';
    children.forEach(function (c) {
      if (c) node.appendChild(c);
    });
  }

  function today(zone) {
    var p = {};
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(new Date())
      .forEach(function (x) {
        p[x.type] = x.value;
      });
    return p.year + '-' + p.month + '-' + p.day;
  }

  /* Times are the business's local times, whatever the visitor's own zone is. */
  function formats(zone, locale) {
    var f = function (o) {
      o.timeZone = zone;
      return new Intl.DateTimeFormat(locale, o);
    };
    return {
      time: f({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      weekday: f({ weekday: 'short' }),
      day: f({ day: 'numeric', month: 'short' }),
      zone: zone.replace(/_/g, ' '),
      /* Today where the business is, YYYY-MM-DD: the server starts counting there. */
      today: today(zone),
    };
  }

  /* Days and times. `load(from)` asks the server; `pick(start)` reports the choice. */
  function picker(t, zone, horizon, load, pick) {
    var fmt = formats(zone, t.locale);
    var node = el('div');
    var from = '';
    var history = [];
    var ticket = 0;
    function show() {
      var mine = ++ticket;
      fill(node, [el('p', { class: 'fine', text: t('loadingTimes') })]);
      pick(null);
      load(from).then(function (res) {
        if (mine !== ticket) return;
        if (!res.ok) return fill(node, [el('p', { class: 'msg', text: res.message })]);
        var dates = Object.keys(res.days).sort();
        var days = el('div', { class: 'days', role: 'group', 'aria-label': t('day') });
        var times = el('div', { class: 'row', role: 'group', 'aria-label': t('time') });
        function openDay(date, btn) {
          Array.prototype.forEach.call(days.children, function (b) {
            b.setAttribute('aria-pressed', String(b === btn));
          });
          pick(null);
          fill(
            times,
            res.days[date].map(function (start) {
              return el('button', {
                type: 'button',
                'aria-pressed': 'false',
                text: fmt.time.format(start),
                onclick: function (e) {
                  Array.prototype.forEach.call(times.children, function (b) {
                    b.setAttribute('aria-pressed', String(b === e.currentTarget));
                  });
                  pick(start);
                },
              });
            }),
          );
        }
        dates.forEach(function (date) {
          var first = res.days[date][0];
          var btn = el('button', { type: 'button', 'aria-pressed': 'false' }, [
            el('small', { text: fmt.weekday.format(first) }),
            fmt.day.format(first),
          ]);
          btn.addEventListener('click', function () {
            openDay(date, btn);
          });
          days.appendChild(btn);
        });
        var base = from || fmt.today;
        var next = new Date(Date.parse(base + 'T00:00:00Z') + 14 * 86400000);
        var canNext = next.getTime() < Date.now() + (horizon || 180) * 86400000;
        fill(node, [
          dates.length ? days : el('p', { text: t('noTimes') }),
          dates.length ? times : null,
          el('p', { class: 'fine', text: t('zone', fmt.zone) }),
          el('div', { class: 'row' }, [
            history.length
              ? el('button', {
                  type: 'button',
                  text: t('earlier'),
                  onclick: function () {
                    from = history.pop();
                    show();
                  },
                })
              : null,
            canNext
              ? el('button', {
                  type: 'button',
                  text: t('later'),
                  onclick: function () {
                    history.push(from);
                    from = next.toISOString().slice(0, 10);
                    show();
                  },
                })
              : null,
          ]),
        ]);
        if (dates.length) openDay(dates[0], days.firstChild);
      });
    }
    show();
    return { node: node, reload: show };
  }

  function field(label, attrs) {
    var input = el(attrs.rows ? 'textarea' : 'input', attrs);
    return { node: el('label', {}, [label, input]), input: input };
  }

  /* A number with − and + around it. */
  function stepper(t, what, max, get, set) {
    var out = el('output', { text: String(get()) });
    var step = function (by) {
      var n = Math.min(max, Math.max(what.min, get() + by));
      if (n === get()) return;
      set(n);
      out.textContent = String(n);
    };
    return el('div', { class: 'count' }, [
      el('button', {
        type: 'button',
        'aria-label': t('less', what.name),
        text: '−',
        onclick: function () {
          step(-1);
        },
      }),
      out,
      el('button', {
        type: 'button',
        'aria-label': t('more', what.name),
        text: '+',
        onclick: function () {
          step(1);
        },
      }),
    ]);
  }

  function book(host) {
    var site = host.getAttribute('data-eolian-booking');
    if (!/^[a-z0-9-]{1,80}$/.test(site || '')) return;
    var asked = host.getAttribute('lang') || document.documentElement.lang || '';
    request(site + '?lang=' + encodeURIComponent(asked)).then(function (cfg) {
      // Switched off or unreachable: the page keeps the link it already has.
      if (!cfg.ok || !cfg.available || !host.attachShadow || host.shadowRoot) return;
      var t = words(cfg.lang);
      var box = root(host);
      var state = { service: null, staff: '', start: null, units: 1, order: {} };
      var services = el('div', {
        class: 'row services',
        role: 'group',
        'aria-label': t('service'),
      });
      var shelf = el('div');
      var party = el('div');
      var people = el('div');
      var when = el('div');
      var form = el('form', { novalidate: false });
      var status = el('p', { class: 'msg', role: 'status', hidden: true });

      var name = field(t('name'), {
        name: 'name',
        required: true,
        maxlength: 80,
        autocomplete: 'name',
      });
      var email = field(t('email'), {
        name: 'email',
        type: 'email',
        required: true,
        maxlength: 200,
        autocomplete: 'email',
      });
      var phone = field(t('phone'), {
        name: 'phone',
        type: 'tel',
        maxlength: 30,
        autocomplete: 'tel',
      });
      var note = field(t('note'), { name: 'note', rows: 2, maxlength: 500 });
      var trap = el('input', {
        class: 'hp',
        name: '_gotcha',
        tabindex: '-1',
        autocomplete: 'off',
        'aria-hidden': 'true',
      });
      var go = el('button', { type: 'submit', class: 'go', text: t('book'), disabled: true });
      fill(form, [
        el('h3', { text: t('details') }),
        name.node,
        email.node,
        phone.node,
        note.node,
        trap,
        go,
        el('p', { class: 'fine', text: t('fine', cfg.business) }),
      ]);

      function current() {
        return cfg.services.filter(function (s) {
          return s.id === state.service;
        })[0];
      }

      function chosen() {
        return Object.keys(state.order).map(function (id) {
          return { id: id, qty: state.order[id] };
        });
      }

      function ready() {
        go.disabled = state.start === null || (current().order && !chosen().length);
      }

      function money(value) {
        return new Intl.NumberFormat(t.locale, {
          style: 'currency',
          currency: cfg.currency,
          minimumFractionDigits: Math.round(value * 100) % 100 ? 2 : 0,
        }).format(value);
      }

      /* The list of a pre-order. The sum shown is for the eye; the server counts its own. */
      function stock() {
        if (!current().order) return fill(shelf, []);
        var total = el('p', { class: 'total', role: 'status' });
        function sum() {
          var cents = cfg.items.reduce(function (n, i) {
            return n + Math.round(i.price * 100) * (state.order[i.id] || 0);
          }, 0);
          fill(total, [el('span', { text: t('total') }), el('span', { text: money(cents / 100) })]);
          ready();
        }
        var list = el(
          'ul',
          { class: 'items' },
          cfg.items.map(function (i) {
            var small = [money(i.price), i.description, i.allergens && t('allergens', i.allergens)];
            return el('li', {}, [
              i.photo ? el('img', { src: i.photo, alt: '', loading: 'lazy' }) : null,
              el(
                'span',
                { class: 'what' },
                [i.name].concat(
                  small.filter(Boolean).map(function (line) {
                    return el('small', { text: line });
                  }),
                ),
              ),
              i.soldOut
                ? el('span', { class: 'fine', text: t('soldOut') })
                : stepper(
                    t,
                    { name: i.name, min: 0 },
                    20,
                    function () {
                      return state.order[i.id] || 0;
                    },
                    function (n) {
                      if (n) state.order[i.id] = n;
                      else delete state.order[i.id];
                      sum();
                    },
                  ),
            ]);
          }),
        );
        fill(shelf, [el('h3', { text: t('choose') }), list, total]);
        sum();
      }

      var waiting = 0;
      function guests() {
        clearTimeout(waiting);
        var max = current().maxPeople;
        state.units = 1;
        if (!(max > 1)) return fill(party, []);
        fill(party, [
          el('h3', { text: t('people') }),
          stepper(
            t,
            { name: t('people'), min: 1 },
            max,
            function () {
              return state.units;
            },
            function (n) {
              state.units = n;
              // The old choice may not fit any more; ask once the tapping stops.
              asking++;
              state.start = null;
              ready();
              clearTimeout(waiting);
              waiting = setTimeout(pickTimes, 350);
            },
          ),
        ]);
      }

      var times = null;
      var asking = 0;
      function pickTimes() {
        // An answer to an earlier question must not undo a choice made since.
        var mine = ++asking;
        times = picker(
          t,
          cfg.timezone,
          cfg.horizon,
          function (from) {
            return request(
              site +
                '/times?service=' +
                encodeURIComponent(state.service) +
                '&staff=' +
                encodeURIComponent(state.staff) +
                '&units=' +
                state.units +
                '&from=' +
                from +
                '&lang=' +
                t.lang,
              undefined,
              t('offline'),
            );
          },
          function (start) {
            if (mine !== asking) return;
            state.start = start;
            ready();
          },
        );
        fill(when, [el('h3', { text: t('when') }), times.node]);
      }

      function choosePeople() {
        var able = cfg.staff.filter(function (p) {
          return !p.services.length || p.services.indexOf(state.service) >= 0;
        });
        state.staff = '';
        if (able.length < 2) return fill(people, []);
        var row = el('div', { class: 'row', role: 'group', 'aria-label': t('with') });
        [{ id: '', name: t('anyone') }].concat(able).forEach(function (p) {
          row.appendChild(
            el('button', {
              type: 'button',
              text: p.name,
              'aria-pressed': String(p.id === ''),
              onclick: function (e) {
                Array.prototype.forEach.call(row.children, function (b) {
                  b.setAttribute('aria-pressed', String(b === e.currentTarget));
                });
                state.staff = p.id;
                pickTimes();
              },
            }),
          );
        });
        fill(people, [el('h3', { text: t('with') }), row]);
      }

      function chooseService(id) {
        state.service = id;
        Array.prototype.forEach.call(services.children, function (b) {
          b.setAttribute('aria-pressed', String(b.getAttribute('data-id') === id));
        });
        go.textContent = current().order ? t('order') : t('book');
        stock();
        guests();
        choosePeople();
        pickTimes();
      }

      cfg.services.forEach(function (s) {
        // A pre-order's "length" is the kitchen's business, not the visitor's.
        var small = [
          s.order ? '' : t('min', s.minutes),
          s.price,
          s.members ? t('forMembers') : '',
        ]
          .filter(Boolean)
          .join(' · ');
        services.appendChild(
          el(
            'button',
            {
              type: 'button',
              'data-id': s.id,
              'aria-pressed': 'false',
              onclick: function () {
                chooseService(s.id);
              },
            },
            [s.name, small ? el('small', { text: small }) : null],
          ),
        );
      });

      /* Something may have sold out or changed since the page was opened. */
      function restock() {
        request(site + '?lang=' + t.lang).then(function (fresh) {
          if (!fresh.ok) return;
          cfg.items = fresh.items;
          cfg.currency = fresh.currency;
          Object.keys(state.order).forEach(function (id) {
            var there = cfg.items.some(function (i) {
              return i.id === id && !i.soldOut;
            });
            if (!there) delete state.order[id];
          });
          stock();
        });
      }

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (go.disabled || !form.reportValidity()) return;
        go.disabled = true;
        status.hidden = true;
        var order = current().order;
        if (!current().members) return send(order);
        ticket().then(function (proof) {
          if (!proof) return signInFirst();
          send(order, proof);
        });
      });

      /* A members-only service needs a one-time proof from the site's own sign-in. */
      function ticket() {
        return fetch('/_circle/ticket', { method: 'POST', credentials: 'same-origin' })
          .then(function (r) {
            return r.ok ? r.json() : null;
          })
          .then(function (v) {
            return v && v.ok ? v.ticket : null;
          })
          .catch(function () {
            return null;
          });
      }

      function signInFirst() {
        fill(status, [
          document.createTextNode(t('signInFirst') + ' '),
          el('a', {
            href: '/_circle/signin?to=' + encodeURIComponent(location.pathname),
            text: t('signIn'),
          }),
        ]);
        status.hidden = false;
        ready();
      }

      function send(order, proof) {
        request(
          site + '/book',
          {
            ticket: proof,
            service: state.service,
            staff: state.staff,
            start: state.start,
            units: state.units,
            order: order ? chosen() : undefined,
            lang: t.lang,
            name: name.input.value,
            email: email.input.value,
            phone: phone.input.value,
            note: note.input.value,
            _gotcha: trap.value,
          },
          t('offline'),
        ).then(function (res) {
          if (res.ok) {
            fill(box, [
              el('p', {
                class: 'msg',
                tabindex: '-1',
                text: t(order ? 'checkOrder' : 'checkBooking'),
              }),
            ]);
            box.firstChild.focus();
            return;
          }
          status.textContent = res.message;
          status.hidden = false;
          ready();
          // Only a taken time needs a new choice; a typo in the phone number does not.
          if (res.status === 409) times.reload();
          if (order && (res.status === 409 || res.status === 400)) restock();
        });
      }

      fill(box, [
        // With one thing to book there is nothing to choose.
        cfg.services.length > 1
          ? el('div', {}, [el('h3', { text: t('service') }), services])
          : null,
        shelf,
        party,
        people,
        when,
        form,
        status,
      ]);
      chooseService(cfg.services[0].id);
    });
  }

  /* The page behind the email links. The token sits after "#", so no server log ever has it. */
  function manage(host) {
    var token = (location.hash.match(/[#&]t=([0-9a-f]{48})/) || [])[1];
    var box = root(host);
    var note = '';
    var t = words((location.search.match(/[?&]l=([a-z]{2})/) || [])[1]);
    function act(action, extra) {
      var body = { token: token, action: action, lang: t.lang };
      for (var k in extra || {}) body[k] = extra[k];
      return request('manage', body, t('offline'));
    }
    function draw(res) {
      if (!res.ok) return fill(box, [el('p', { class: 'msg', text: res.message })]);
      var b = res.booking;
      t = words(b.lang);
      var order = b.order && b.order.length;
      var error = el('p', { class: 'msg', role: 'alert', hidden: true });
      var area = el('div');
      /* `done` and `mail` are the two halves of the note: what happened, and the email. */
      function run(action, extra, done, mail) {
        error.hidden = true;
        act(action, extra).then(function (r) {
          if (!r.ok) {
            error.textContent = r.message;
            error.hidden = false;
            return;
          }
          var tail = r.mailed === false ? t('unsent') : mail ? t(mail) : '';
          note = t(done) + (tail ? ' ' + tail : '');
          draw(r);
        });
      }
      var buttons = [];
      if (b.status === 'pending') {
        buttons.push(
          el('button', {
            type: 'button',
            class: 'go',
            text: t(order ? 'confirmOrder' : 'confirm'),
            onclick: function () {
              run('confirm', null, 'done', 'sent');
            },
          }),
        );
      }
      if (b.status === 'confirmed') {
        buttons.push(
          el('button', {
            type: 'button',
            text: t('calendar'),
            onclick: function () {
              calendar(t, b);
            },
          }),
        );
        if (b.canChange && b.canMove) {
          buttons.push(
            el('button', {
              type: 'button',
              text: t('move'),
              onclick: function () {
                var chosen = null;
                var go = el('button', {
                  type: 'button',
                  class: 'go',
                  text: t('moveHere'),
                  disabled: true,
                  onclick: function () {
                    run('move', { start: chosen }, 'movedDone', 'sentTime');
                  },
                });
                var p = picker(
                  t,
                  b.timezone,
                  b.horizon,
                  function (from) {
                    return act('times', { from: from });
                  },
                  function (start) {
                    chosen = start;
                    go.disabled = start === null;
                  },
                );
                fill(area, [el('h3', { text: t('newTime') }), p.node, go]);
              },
            }),
          );
        }
        if (b.canChange) {
          buttons.push(
            el('button', {
              type: 'button',
              text: t(order ? 'cancelOrder' : 'cancel'),
              onclick: function (e) {
                if (e.currentTarget.getAttribute('data-sure'))
                  return run('cancel', null, 'cancelledDone');
                e.currentTarget.setAttribute('data-sure', '1');
                e.currentTarget.textContent = t('again');
              },
            }),
          );
        }
      }
      fill(box, [
        note ? el('p', { class: 'msg', role: 'status', text: note }) : null,
        el('p', {
          text:
            b.business +
            ': ' +
            b.service +
            (b.person ? ' · ' + b.person : '') +
            (b.people > 1 ? ' · ' + t('persons', b.people) : ''),
        }),
        order ? el('p', { text: b.order.join(', ') + ' · ' + t('total') + ': ' + b.total }) : null,
        el('p', { text: b.when }),
        el('p', { text: t(order && b.status !== 'expired' ? b.status + 'Order' : b.status) }),
        b.status === 'confirmed' && !b.canChange
          ? el('p', {
              class: 'fine',
              text: t('closed', b.cancelHours),
            })
          : null,
        el('div', { class: 'row' }, buttons),
        area,
        error,
      ]);
    }
    if (!token) return fill(box, [el('p', { class: 'msg', text: t('openLink') })]);
    fill(box, [el('p', { text: t('loading') })]);
    act('view').then(draw);
  }

  function calendar(t, b) {
    var stamp = function (ms) {
      return new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
    };
    var text = function (s) {
      return String(s)
        .replace(/([\\;,])/g, '\\$1')
        .replace(/\r?\n/g, '\\n');
    };
    var ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Eolian//Slot//EN',
      'BEGIN:VEVENT',
      'UID:' + b.uid + '@eolian.app',
      'SEQUENCE:' + b.revision,
      'DTSTAMP:' + stamp(Date.now()),
      'DTSTART:' + stamp(b.start),
      'DTEND:' + stamp(b.end),
      'SUMMARY:' + text(b.service + ' · ' + b.business),
      'DESCRIPTION:' +
        text(
          b.order && b.order.length
            ? b.order.join(', ')
            : b.person
              ? t('with') + ' ' + b.person
              : '',
        ),
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n');
    var a = el('a', {
      href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar' })),
      download: 'booking.ics',
    });
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  var seen = new WeakSet();
  function scan() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-eolian-booking]'), function (n) {
      if (seen.has(n)) return;
      seen.add(n);
      book(n);
    });
  }

  function start() {
    scan();
    var m = document.querySelector('[data-eolian-booking-manage]');
    if (m) manage(m);
    // Sites built with React and the like draw their pages, and this block, later.
    var queued = false;
    new MutationObserver(function () {
      if (queued) return;
      queued = true;
      setTimeout(function () {
        queued = false;
        scan();
      }, 100);
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
