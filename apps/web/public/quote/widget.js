/*
 * Eolian Quote: the price form on a site and the client's quote page. Draws into any element with
 * data-eolian-quote="<site>" (the form) or data-eolian-quote-view (the page behind the links in
 * emails). Fonts and text colour come from the page; set --eol-quote-accent on the block to colour
 * the main button. Everything from the server is written as text, never as HTML.
 */
(function () {
  'use strict';
  if (window.__eolQuote) return;
  window.__eolQuote = true;

  var API = new URL('/api/quote/', document.currentScript.src).href;

  var CSS =
    ':host{display:block;font:inherit;color:inherit;text-align:left}' +
    '*{box-sizing:border-box}' +
    'h3{font:inherit;font-size:.75em;letter-spacing:.08em;text-transform:uppercase;opacity:.7;margin:1.6em 0 .6em}' +
    'p{margin:.6em 0;overflow-wrap:anywhere}' +
    '.row{display:flex;flex-wrap:wrap;gap:.5em}' +
    'button{font:inherit;color:inherit;background:transparent;cursor:pointer;min-height:44px;padding:.55em .9em;' +
    'border:1px solid color-mix(in srgb,currentColor 28%,transparent);border-radius:10px;line-height:1.25}' +
    'button:hover{border-color:currentColor}' +
    'button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid currentColor;outline-offset:2px}' +
    'button[aria-pressed=true]{border-color:currentColor;box-shadow:inset 0 0 0 1px currentColor;background:color-mix(in srgb,currentColor 12%,transparent)}' +
    '.jobs button{text-align:left;flex:1 1 12em}' +
    'button small{display:block;opacity:.7;font-size:.8em;margin-top:.2em}' +
    'label{display:block;margin:.7em 0;font-size:.9em}' +
    'input,textarea{display:block;width:100%;margin-top:.25em;font:inherit;font-size:max(16px,1em);color:inherit;background:transparent;' +
    'border:1px solid color-mix(in srgb,currentColor 28%,transparent);border-radius:10px;padding:.6em .75em;min-height:44px}' +
    'input[type=checkbox]{display:inline;width:auto;min-height:0;margin:0 .5em 0 0}' +
    'input[type=file]{font-size:16px}' +
    '.tick{display:flex;align-items:center;min-height:44px}' +
    '.go{font-weight:600;border-color:currentColor;background:var(--eol-quote-accent,color-mix(in srgb,currentColor 14%,transparent));color:var(--eol-quote-accent-text,inherit)}' +
    '.wide{width:100%;margin-top:.6em}' +
    'button[disabled]{opacity:.5;cursor:default}' +
    '.range{border:1px solid color-mix(in srgb,currentColor 35%,transparent);border-radius:14px;padding:1em 1.1em;margin:1.4em 0}' +
    '.range strong{display:block;font-size:1.6em;line-height:1.2}' +
    '.range small,.fine{display:block;font-size:.8em;opacity:.7}' +
    '.thumbs{display:flex;flex-wrap:wrap;gap:.5em}' +
    '.thumbs img{width:72px;height:72px;object-fit:cover;border-radius:8px}' +
    '.hp{position:absolute;left:-9999px;width:1px;height:1px}' +
    '.msg{border:1px solid color-mix(in srgb,currentColor 35%,transparent);border-radius:10px;padding:.8em 1em}' +
    'table{width:100%;border-collapse:collapse;margin:.8em 0}' +
    'td{padding:.6em 0;border-bottom:1px solid color-mix(in srgb,currentColor 16%,transparent);vertical-align:top;overflow-wrap:anywhere}' +
    'td+td{text-align:right;white-space:nowrap;padding-left:.8em}' +
    'td small{display:block;opacity:.7;font-size:.85em}' +
    'tr.total td{font-weight:700;font-size:1.15em;border-bottom:0}' +
    '.qr{display:block;width:min(15em,100%);height:auto;background:#fff;border-radius:10px;margin:.8em 0}' +
    'dl{display:grid;grid-template-columns:auto 1fr;gap:.3em 1em;margin:.6em 0}dt{opacity:.7}dd{margin:0;overflow-wrap:anywhere}' +
    '.pre{white-space:pre-wrap}' +
    '@media print{button,textarea,label,.noprint{display:none!important}.qr{width:11em}}';

  var WORDS = {
    en: {
      offline: 'No connection. Please try again.',
      loading: 'Loading…',
      what: 'What needs doing',
      size: 'How much ({x})',
      sizeRange: '{x}',
      extras: 'Extras',
      preliminary: 'Estimate, not a final price',
      onRequest: 'Price on request',
      onRequestNote: 'Describe the job and add photos; you get the price back.',
      fill: 'Choose and fill in the size to see a range.',
      details: 'Tell them more',
      description: 'Describe the job (optional)',
      photos: 'Photos (optional, up to {x})',
      name: 'Your name',
      email: 'Email',
      phone: 'Phone (optional)',
      send: 'Ask for the exact price',
      sending: 'Sending…',
      fine: 'You confirm by email. {x} gets what you typed and your photos to prepare the offer.',
      check: 'Check your email and press “Confirm request”. The link works for 24 hours.',
      photoFail: 'Some photos could not be added. You can send them by replying to the business.',
      openLink: 'Open this page with the link from your email.',
      number: 'Request {x}',
      pending: 'Not sent yet. Confirm to send it to the business.',
      confirm: 'Confirm request',
      expiredRequest: 'This request has expired. Please ask again.',
      waiting: 'Your request was sent. You get an email when the quote is ready.',
      estimate: 'First estimate: {x}',
      quote: 'Quote',
      total: 'Total',
      validUntil: 'Valid until {x}.',
      expired: 'This quote is past its date. Ask the business for a new one.',
      accept: 'Accept',
      decline: 'Decline',
      again: 'Press again to confirm',
      accepted: 'You accepted this quote.',
      declined: 'You declined this quote.',
      done: 'The work is done.',
      ask: 'Have a question?',
      question: 'Your message',
      sendQuestion: 'Send',
      sent: 'Sent. The answer comes by email.',
      you: 'You',
      them: 'Business',
      payment: 'Payment',
      paid: 'paid',
      paidAll: 'All payments are marked as received.',
      payee: 'To',
      account: 'IBAN',
      amount: 'Amount',
      reference: 'Reference',
      scan: 'Scan with your banking app. The money goes straight to the business; Eolian is not part of the payment. Check the name before you pay.',
      pdf: 'Save as PDF or print',
      review: 'How did it go?',
      stars: '{x} of 5',
      reviewText: 'A few words (optional)',
      reviewPublic: 'The business may quote this on its website',
      reviewSend: 'Send rating',
      thanks: 'Thank you.',
    },
    cs: {
      offline: 'Bez připojení. Zkuste to znovu.',
      loading: 'Načítání…',
      what: 'Co potřebujete',
      size: 'Rozsah ({x})',
      sizeRange: '{x}',
      extras: 'Příplatky',
      preliminary: 'Orientační odhad, ne konečná cena',
      onRequest: 'Cena na dotaz',
      onRequestNote: 'Popište zakázku a přidejte fotky, cenu vám pošlou.',
      fill: 'Vyberte a doplňte rozsah, ukáže se rozpětí.',
      details: 'Napište víc',
      description: 'Popis zakázky (nepovinný)',
      photos: 'Fotky (nepovinné, nejvýše {x})',
      name: 'Vaše jméno',
      email: 'E-mail',
      phone: 'Telefon (nepovinný)',
      send: 'Poptat přesnou cenu',
      sending: 'Odesílání…',
      fine: 'Potvrdíte e-mailem. {x} dostane, co jste napsali, a vaše fotky, aby připravili nabídku.',
      check: 'Zkontrolujte e-mail a stiskněte „Potvrdit poptávku“. Odkaz platí 24 hodin.',
      photoFail: 'Některé fotky se nepodařilo přidat. Pošlete je provozovně e-mailem.',
      openLink: 'Otevřete tuto stránku odkazem z e-mailu.',
      number: 'Poptávka {x}',
      pending: 'Ještě neodesláno. Potvrďte, ať ji provozovna dostane.',
      confirm: 'Potvrdit poptávku',
      expiredRequest: 'Poptávka vypršela. Zadejte ji prosím znovu.',
      waiting: 'Poptávka odešla. Až bude nabídka hotová, přijde e-mail.',
      estimate: 'První odhad: {x}',
      quote: 'Nabídka',
      total: 'Celkem',
      validUntil: 'Platí do {x}.',
      expired: 'Nabídka už neplatí. Požádejte o novou.',
      accept: 'Přijmout',
      decline: 'Odmítnout',
      again: 'Stiskněte znovu pro potvrzení',
      accepted: 'Nabídku jste přijali.',
      declined: 'Nabídku jste odmítli.',
      done: 'Zakázka je hotová.',
      ask: 'Máte dotaz?',
      question: 'Vaše zpráva',
      sendQuestion: 'Odeslat',
      sent: 'Odesláno. Odpověď přijde e-mailem.',
      you: 'Vy',
      them: 'Provozovna',
      payment: 'Platba',
      paid: 'zaplaceno',
      paidAll: 'Všechny platby jsou označené jako přijaté.',
      payee: 'Příjemce',
      account: 'IBAN',
      amount: 'Částka',
      reference: 'Variabilní symbol',
      scan: 'Naskenujte v bankovní aplikaci. Peníze jdou přímo provozovně, Eolian se platby neúčastní. Před zaplacením zkontrolujte jméno.',
      pdf: 'Uložit jako PDF nebo vytisknout',
      review: 'Jak to dopadlo?',
      stars: '{x} z 5',
      reviewText: 'Pár slov (nepovinné)',
      reviewPublic: 'Provozovna to smí citovat na svém webu',
      reviewSend: 'Odeslat hodnocení',
      thanks: 'Děkujeme.',
    },
    ru: {
      offline: 'Нет соединения. Попробуйте ещё раз.',
      loading: 'Загрузка…',
      what: 'Что нужно сделать',
      size: 'Объём ({x})',
      sizeRange: '{x}',
      extras: 'Дополнительно',
      preliminary: 'Предварительная оценка, не окончательная цена',
      onRequest: 'Цена по запросу',
      onRequestNote: 'Опишите задачу и приложите фото, цену пришлют.',
      fill: 'Выберите и укажите объём, появится вилка.',
      details: 'Расскажите подробнее',
      description: 'Описание задачи (необязательно)',
      photos: 'Фото (необязательно, до {x})',
      name: 'Ваше имя',
      email: 'Почта',
      phone: 'Телефон (необязательно)',
      send: 'Узнать точную цену',
      sending: 'Отправляем…',
      fine: 'Подтверждение придёт по почте. {x} получит ваш текст и фото, чтобы подготовить предложение.',
      check: 'Проверьте почту и нажмите «Подтвердить заявку». Ссылка действует 24 часа.',
      photoFail: 'Часть фото добавить не удалось. Их можно отправить исполнителю письмом.',
      openLink: 'Откройте эту страницу по ссылке из письма.',
      number: 'Заявка {x}',
      pending: 'Ещё не отправлена. Подтвердите, чтобы исполнитель её получил.',
      confirm: 'Подтвердить заявку',
      expiredRequest: 'Заявка истекла. Отправьте её ещё раз.',
      waiting: 'Заявка отправлена. Когда предложение будет готово, придёт письмо.',
      estimate: 'Первая оценка: {x}',
      quote: 'Предложение',
      total: 'Итого',
      validUntil: 'Действует до {x}.',
      expired: 'Срок предложения прошёл. Попросите новое.',
      accept: 'Согласен',
      decline: 'Отказаться',
      again: 'Нажмите ещё раз для подтверждения',
      accepted: 'Вы приняли это предложение.',
      declined: 'Вы отказались от этого предложения.',
      done: 'Работа выполнена.',
      ask: 'Есть вопрос?',
      question: 'Ваше сообщение',
      sendQuestion: 'Отправить',
      sent: 'Отправлено. Ответ придёт на почту.',
      you: 'Вы',
      them: 'Исполнитель',
      payment: 'Оплата',
      paid: 'оплачено',
      paidAll: 'Все платежи отмечены как полученные.',
      payee: 'Получатель',
      account: 'IBAN',
      amount: 'Сумма',
      reference: 'Номер платежа',
      scan: 'Отсканируйте в банковском приложении. Деньги идут напрямую исполнителю, Eolian в оплате не участвует. Перед оплатой проверьте имя.',
      pdf: 'Сохранить в PDF или напечатать',
      review: 'Как всё прошло?',
      stars: '{x} из 5',
      reviewText: 'Пара слов (необязательно)',
      reviewPublic: 'Исполнитель может процитировать это на сайте',
      reviewSend: 'Отправить оценку',
      thanks: 'Спасибо.',
    },
  };

  function words(lang) {
    var list = WORDS[lang] || WORDS.en;
    var t = function (key, x) {
      return list[key].replace('{x}', x === undefined ? '' : x);
    };
    t.lang = WORDS[lang] ? lang : 'en';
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

  function fill(node, children) {
    node.textContent = '';
    children.forEach(function (c) {
      if (c) node.appendChild(c);
    });
  }

  function call(path, init, offline) {
    init = init || {};
    init.credentials = 'omit';
    return fetch(API + path, init)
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

  function post(path, body, offline) {
    return call(
      path,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      offline,
    );
  }

  function root(host) {
    var shadow = host.attachShadow({ mode: 'open' });
    shadow.appendChild(el('style', { text: CSS }));
    var box = el('div');
    shadow.appendChild(box);
    return box;
  }

  function field(label, input) {
    return el('label', {}, [label, input]);
  }

  /* Draws the photo again, smaller: less to send, and the place it was taken is not kept. */
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(
          function (blob) {
            if (blob) resolve(blob);
            else reject(new Error('photo'));
          },
          'image/jpeg',
          0.82,
        );
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('photo'));
      };
      img.src = url;
    });
  }

  // ---- the form on a site --------------------------------------------------------------------

  function form(host) {
    var slug = host.getAttribute('data-eolian-quote');
    var page = document.documentElement.lang || '';
    var t = words(page.slice(0, 2));
    var fallback = Array.prototype.slice.call(host.childNodes);
    var box = root(host);
    box.appendChild(el('p', { class: 'fine', text: t('loading') }));

    call(encodeURIComponent(slug) + '?lang=' + encodeURIComponent(page), {}, t('offline')).then(
      function (info) {
        if (!info.ok || !info.available) {
          if (info.status !== 404 && info.message) {
            return fill(box, [el('p', { class: 'msg', text: info.message })]);
          }
          host.shadowRoot.textContent = '';
          host.shadowRoot.appendChild(el('slot'));
          fallback.forEach(function (n) {
            if (n.nodeType === 1) n.hidden = true;
          });
          return;
        }
        t = words(info.lang);
        draw(info);
      },
    );

    function draw(info) {
      var job = info.jobs.length === 1 ? info.jobs[0] : null;
      var picked = {};
      var ticket = 0;
      var timer = 0;

      var jobs = el('div', { class: 'row jobs', role: 'group', 'aria-label': t('what') });
      var measure = el('div');
      var range = el('div', { class: 'range', 'aria-live': 'polite' });
      var size = el('input', { type: 'number', inputmode: 'decimal', step: 'any' });
      size.addEventListener('input', later);

      info.jobs.forEach(function (j) {
        var b = el(
          'button',
          {
            type: 'button',
            'aria-pressed': String(j === job),
            onclick: function (e) {
              job = j;
              picked = {};
              size.value = '';
              Array.prototype.forEach.call(jobs.children, function (x) {
                x.setAttribute('aria-pressed', String(x === e.currentTarget));
              });
              shape();
            },
          },
          [j.name, j.description ? el('small', { text: j.description }) : null],
        );
        jobs.appendChild(b);
      });

      function shape() {
        var parts = [];
        if (job && job.unit) {
          size.min = job.minSize;
          size.max = job.maxSize;
          parts.push(field(t('size', job.unit), size));
          parts.push(
            el('small', {
              class: 'fine',
              text: t('sizeRange', job.minSize + '–' + job.maxSize + ' ' + job.unit),
            }),
          );
        }
        if (job && job.options.length) {
          parts.push(el('h3', { text: t('extras') }));
          job.options.forEach(function (o) {
            var tick = el('input', { type: 'checkbox' });
            tick.addEventListener('change', function () {
              picked[o.id] = tick.checked;
              later();
            });
            parts.push(el('label', { class: 'tick' }, [tick, o.name]));
          });
        }
        fill(measure, parts);
        count();
      }

      function options() {
        return Object.keys(picked).filter(function (k) {
          return picked[k];
        });
      }

      function later() {
        clearTimeout(timer);
        timer = setTimeout(count, 350);
      }

      function say(title, text) {
        fill(range, [
          el('small', { text: title }),
          el(text.length > 40 ? 'span' : 'strong', { text: text }),
        ]);
      }

      function count() {
        var mine = ++ticket;
        if (!job) return say(t('preliminary'), t('fill'));
        if (job.onRequest) {
          return fill(range, [
            el('strong', { text: t('onRequest') }),
            el('small', { text: t('onRequestNote') }),
          ]);
        }
        if (job.unit && !size.value) return say(t('preliminary'), t('fill'));
        var q = new URLSearchParams({
          job: job.id,
          size: size.value,
          options: options().join(','),
          lang: t.lang,
        });
        call(encodeURIComponent(slug) + '/estimate?' + q, {}, t('offline')).then(function (res) {
          if (mine !== ticket) return;
          say(t('preliminary'), res.ok ? res.range || t('onRequest') : res.message);
        });
      }

      var files = el('input', { type: 'file', accept: 'image/*', multiple: true });
      var thumbs = el('div', { class: 'thumbs' });
      files.addEventListener('change', function () {
        var chosen = Array.prototype.slice.call(files.files, 0, info.maxPhotos);
        fill(
          thumbs,
          chosen.map(function (f) {
            return el('img', { src: URL.createObjectURL(f), alt: f.name });
          }),
        );
      });
      var description = el('textarea', { rows: '4', maxlength: '2000' });
      var name = el('input', { required: true, maxlength: '80', autocomplete: 'name' });
      var email = el('input', {
        type: 'email',
        required: true,
        maxlength: '200',
        autocomplete: 'email',
      });
      var phone = el('input', { type: 'tel', maxlength: '30', autocomplete: 'tel' });
      var trap = el('input', { class: 'hp', tabindex: '-1', autocomplete: 'off', name: '_gotcha' });
      var note = el('p', { class: 'msg', role: 'alert', hidden: true });
      var go = el('button', { type: 'submit', class: 'go wide', text: t('send') });

      var f = el('form', {}, [
        el('h3', { text: t('what') }),
        jobs,
        measure,
        range,
        el('h3', { text: t('details') }),
        field(t('description'), description),
        field(t('photos', info.maxPhotos), files),
        thumbs,
        field(t('name'), name),
        field(t('email'), email),
        field(t('phone'), phone),
        trap,
        note,
        go,
        el('p', { class: 'fine', text: t('fine', info.business) }),
      ]);
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!job) {
          note.hidden = false;
          note.textContent = t('what');
          return;
        }
        go.disabled = true;
        go.textContent = t('sending');
        note.hidden = true;
        var photos = Array.prototype.slice.call(files.files, 0, info.maxPhotos);
        post(
          encodeURIComponent(slug) + '/request',
          {
            job: job.id,
            size: size.value,
            options: options(),
            name: name.value,
            email: email.value,
            phone: phone.value,
            description: description.value,
            lang: t.lang,
            _gotcha: trap.value,
          },
          t('offline'),
        ).then(function (res) {
          if (!res.ok) {
            go.disabled = false;
            go.textContent = t('send');
            note.hidden = false;
            note.textContent = res.message;
            return;
          }
          var failed = false;
          var queue = Promise.resolve();
          photos.forEach(function (photo) {
            queue = queue
              .then(function () {
                return shrink(photo);
              })
              .then(function (blob) {
                return call(encodeURIComponent(slug) + '/photo?lang=' + t.lang, {
                  method: 'POST',
                  headers: { 'content-type': 'image/jpeg', 'x-upload-key': res.upload || '' },
                  body: blob,
                });
              })
              .then(function (r) {
                if (!r.ok) failed = true;
              })
              .catch(function () {
                failed = true;
              });
          });
          queue.then(function () {
            fill(box, [
              el('p', { class: 'msg', role: 'status', text: t('check') }),
              failed ? el('p', { class: 'fine', text: t('photoFail') }) : null,
            ]);
          });
        });
      });
      fill(box, [f]);
      shape();
    }
  }

  // ---- the client's quote --------------------------------------------------------------------

  /* A button that asks to be pressed twice, for what cannot be taken back. */
  function sure(t, label, cls, act) {
    var armed = false;
    var b = el('button', { type: 'button', class: cls, text: label });
    b.addEventListener('click', function () {
      if (!armed) {
        armed = true;
        b.textContent = t('again');
        setTimeout(function () {
          armed = false;
          b.textContent = label;
        }, 4000);
        return;
      }
      b.disabled = true;
      act();
    });
    return b;
  }

  function code(rows) {
    var n = rows.length;
    var quiet = 4;
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + (n + 2 * quiet) + ' ' + (n + 2 * quiet));
    svg.setAttribute('class', 'qr');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'QR');
    svg.setAttribute('shape-rendering', 'crispEdges');
    var d = '';
    rows.forEach(function (row, y) {
      for (var x = 0; x < n; x++)
        if (row[x] === '1') d += 'M' + (x + quiet) + ' ' + (y + quiet) + 'h1v1h-1z';
    });
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', '#000');
    svg.appendChild(path);
    return svg;
  }

  function view(host) {
    var token = new URLSearchParams(location.hash.slice(1)).get('t') || '';
    var page = new URLSearchParams(location.search).get('l') || navigator.language || '';
    var t = words(page.slice(0, 2));
    var box = root(host);
    if (!token) return fill(box, [el('p', { class: 'msg', text: t('openLink') })]);
    fill(box, [el('p', { class: 'fine', text: t('loading') })]);

    function act(body, after) {
      body.token = token;
      body.lang = t.lang;
      post('view', body, t('offline')).then(function (res) {
        if (res.ok) {
          t = words(res.lang);
          draw(res.request);
          if (after) box.appendChild(el('p', { class: 'msg', role: 'status', text: after }));
          return;
        }
        /* A quote that changed meanwhile is read again, with the reason on top. */
        if (res.status === 409 && body.action !== 'view') {
          post('view', { action: 'view', token: token, lang: t.lang }).then(function (fresh) {
            if (fresh.ok) draw(fresh.request);
            box.insertBefore(el('p', { class: 'msg', text: res.message }), box.firstChild);
          });
          return;
        }
        fill(box, [el('p', { class: 'msg', text: res.message })]);
      });
    }

    function draw(r) {
      var out = [el('p', { class: 'fine', text: r.business + ' · ' + t('number', r.number) })];
      var q = r.quote;
      var what = [r.work, r.size].concat(r.options).filter(Boolean).join(' · ');
      out.push(el('p', { text: what }));

      if (r.status === 'pending') {
        out.push(el('p', { class: 'msg', text: t('pending') }));
        out.push(
          el('button', {
            type: 'button',
            class: 'go wide',
            text: t('confirm'),
            onclick: function (e) {
              e.currentTarget.disabled = true;
              act({ action: 'confirm' });
            },
          }),
        );
        return fill(box, out);
      }
      if (r.status === 'expired') {
        out.push(el('p', { class: 'msg', text: t('expiredRequest') }));
        return fill(box, out);
      }
      if (r.status === 'new') {
        out.push(el('p', { class: 'msg', text: t('waiting') }));
        if (r.range) out.push(el('p', { class: 'fine', text: t('estimate', r.range) }));
      }
      var state = { accepted: 'accepted', declined: 'declined', done: 'done' }[r.status];
      if (state) out.push(el('p', { class: 'msg', role: 'status', text: t(state) }));

      if (q) {
        out.push(el('h3', { text: t('quote') }));
        var rows = q.lines.map(function (l) {
          return el('tr', {}, [
            el('td', {}, [l.label, l.qty ? el('small', { text: l.qty }) : null]),
            el('td', { text: l.total }),
          ]);
        });
        rows.push(
          el('tr', { class: 'total' }, [
            el('td', { text: t('total') }),
            el('td', { text: q.total }),
          ]),
        );
        out.push(el('table', {}, [el('tbody', {}, rows)]));
        if (q.note) out.push(el('p', { class: 'pre', text: q.note }));
        if (q.stages.length) {
          out.push(
            el(
              'dl',
              {},
              q.stages.reduce(function (all, s) {
                return all.concat(
                  el('dt', { text: s.name }),
                  el('dd', { text: s.amount + (s.paid ? ' · ' + t('paid') : '') }),
                );
              }, []),
            ),
          );
        }
        if (r.status === 'sent') {
          out.push(
            el('p', {
              class: q.expired ? 'msg' : 'fine',
              text: q.expired ? t('expired') : t('validUntil', q.validUntil),
            }),
          );
          if (!q.expired) {
            out.push(
              el('div', { class: 'row noprint' }, [
                sure(t, t('accept'), 'go', function () {
                  act({ action: 'accept', revision: r.revision });
                }),
                sure(t, t('decline'), '', function () {
                  act({ action: 'decline', revision: r.revision });
                }),
              ]),
            );
          }
        }
      }

      if (r.pay) {
        out.push(el('h3', { text: t('payment') }));
        if (r.pay.qr) out.push(code(r.pay.qr));
        out.push(
          el(
            'dl',
            {},
            [
              ['payee', r.pay.payee],
              ['account', r.pay.iban],
              ['amount', r.pay.amount],
              ['reference', r.pay.reference],
            ].reduce(function (all, p) {
              return all.concat(el('dt', { text: t(p[0]) }), el('dd', { text: p[1] }));
            }, []),
          ),
        );
        out.push(el('p', { class: 'fine', text: t('scan') }));
      }
      if (r.paidAll) out.push(el('p', { class: 'fine', text: t('paidAll') }));

      if (r.canReview) out.push(review());
      if (r.reviewed) out.push(el('p', { class: 'fine', text: t('thanks') }));

      if (r.messages.length) {
        r.messages.forEach(function (m) {
          out.push(
            el('p', { class: 'msg pre' }, [
              el('small', { class: 'fine', text: t(m.from === 'client' ? 'you' : 'them') }),
              m.text,
            ]),
          );
        });
      }
      var text = el('textarea', { rows: '3', maxlength: '1000' });
      out.push(el('h3', { class: 'noprint', text: t('ask') }));
      out.push(field(t('question'), text));
      out.push(
        el('button', {
          type: 'button',
          text: t('sendQuestion'),
          onclick: function () {
            if (text.value.trim()) act({ action: 'question', text: text.value }, t('sent'));
          },
        }),
      );
      if (q) {
        out.push(
          el('p', {}, [
            el('button', {
              type: 'button',
              text: t('pdf'),
              onclick: function () {
                window.print();
              },
            }),
          ]),
        );
      }
      fill(box, out);
    }

    function review() {
      var rating = 0;
      var stars = el('div', { class: 'row', role: 'group', 'aria-label': t('review') });
      [1, 2, 3, 4, 5].forEach(function (n) {
        stars.appendChild(
          el('button', {
            type: 'button',
            'aria-pressed': 'false',
            'aria-label': t('stars', n),
            text: n + ' ★',
            onclick: function () {
              rating = n;
              Array.prototype.forEach.call(stars.children, function (b, i) {
                b.setAttribute('aria-pressed', String(i === n - 1));
              });
              send.disabled = false;
            },
          }),
        );
      });
      var words_ = el('textarea', { rows: '3', maxlength: '1000' });
      var open = el('input', { type: 'checkbox' });
      var send = el('button', {
        type: 'button',
        class: 'go',
        text: t('reviewSend'),
        disabled: true,
        onclick: function () {
          act({ action: 'review', rating: rating, text: words_.value, public: open.checked });
        },
      });
      return el('div', { class: 'noprint' }, [
        el('h3', { text: t('review') }),
        stars,
        field(t('reviewText'), words_),
        el('label', { class: 'tick' }, [open, t('reviewPublic')]),
        send,
      ]);
    }

    act({ action: 'view' });
    window.addEventListener('hashchange', function () {
      location.reload();
    });
  }

  var seen = new WeakSet();
  function scan() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-eolian-quote]'), function (n) {
      if (seen.has(n)) return;
      seen.add(n);
      form(n);
    });
  }

  function start() {
    scan();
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
    var page = document.querySelector('[data-eolian-quote-view]');
    if (page) view(page);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
