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
    '.hp{position:absolute;left:-9999px;width:1px;height:1px}' +
    '.msg{border:1px solid color-mix(in srgb,currentColor 35%,transparent);border-radius:10px;padding:.8em 1em}' +
    '.fine{font-size:.8em;opacity:.7}';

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

  function request(path, body) {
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
        return { ok: false, message: 'No connection. Please try again.' };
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
  function formats(zone) {
    var f = function (o) {
      o.timeZone = zone;
      return new Intl.DateTimeFormat(undefined, o);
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
  function picker(zone, horizon, load, pick) {
    var fmt = formats(zone);
    var node = el('div');
    var from = '';
    var history = [];
    var ticket = 0;
    function show() {
      var mine = ++ticket;
      fill(node, [el('p', { class: 'fine', text: 'Loading times…' })]);
      pick(null);
      load(from).then(function (res) {
        if (mine !== ticket) return;
        if (!res.ok) return fill(node, [el('p', { class: 'msg', text: res.message })]);
        var dates = Object.keys(res.days).sort();
        var days = el('div', { class: 'days', role: 'group', 'aria-label': 'Day' });
        var times = el('div', { class: 'row', role: 'group', 'aria-label': 'Time' });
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
          dates.length ? days : el('p', { text: 'No free times in these two weeks.' }),
          dates.length ? times : null,
          el('p', { class: 'fine', text: 'Times are in ' + fmt.zone + '.' }),
          el('div', { class: 'row' }, [
            history.length
              ? el('button', {
                  type: 'button',
                  text: '← Earlier',
                  onclick: function () {
                    from = history.pop();
                    show();
                  },
                })
              : null,
            canNext
              ? el('button', {
                  type: 'button',
                  text: 'Later dates →',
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

  function book(host) {
    var site = host.getAttribute('data-eolian-booking');
    if (!/^[a-z0-9-]{1,80}$/.test(site || '')) return;
    request(site).then(function (cfg) {
      // Switched off or unreachable: the page keeps the link it already has.
      if (!cfg.ok || !cfg.available || !host.attachShadow || host.shadowRoot) return;
      var box = root(host);
      var state = { service: null, staff: '', start: null };
      var services = el('div', { class: 'row services', role: 'group', 'aria-label': 'Service' });
      var people = el('div');
      var when = el('div');
      var form = el('form', { novalidate: false });
      var status = el('p', { class: 'msg', role: 'status', hidden: true });

      var name = field('Your name', {
        name: 'name',
        required: true,
        maxlength: 80,
        autocomplete: 'name',
      });
      var email = field('Email', {
        name: 'email',
        type: 'email',
        required: true,
        maxlength: 200,
        autocomplete: 'email',
      });
      var phone = field('Phone (optional)', {
        name: 'phone',
        type: 'tel',
        maxlength: 30,
        autocomplete: 'tel',
      });
      var note = field('Note (optional)', { name: 'note', rows: 2, maxlength: 500 });
      var trap = el('input', {
        class: 'hp',
        name: '_gotcha',
        tabindex: '-1',
        autocomplete: 'off',
        'aria-hidden': 'true',
      });
      var go = el('button', { type: 'submit', class: 'go', text: 'Book', disabled: true });
      fill(form, [
        el('h3', { text: 'Your details' }),
        name.node,
        email.node,
        phone.node,
        note.node,
        trap,
        go,
        el('p', {
          class: 'fine',
          text:
            'You confirm by email. ' +
            cfg.business +
            ' gets these details to arrange the visit; they are deleted 90 days after it.',
        }),
      ]);

      var times = null;
      function pickTimes() {
        times = picker(
          cfg.timezone,
          cfg.horizon,
          function (from) {
            return request(
              site +
                '/times?service=' +
                encodeURIComponent(state.service) +
                '&staff=' +
                encodeURIComponent(state.staff) +
                '&from=' +
                from,
            );
          },
          function (start) {
            state.start = start;
            go.disabled = start === null;
          },
        );
        fill(when, [el('h3', { text: 'When' }), times.node]);
      }

      function choosePeople() {
        var able = cfg.staff.filter(function (p) {
          return !p.services.length || p.services.indexOf(state.service) >= 0;
        });
        state.staff = '';
        if (able.length < 2) return fill(people, []);
        var row = el('div', { class: 'row', role: 'group', 'aria-label': 'With' });
        [{ id: '', name: 'Anyone' }].concat(able).forEach(function (p) {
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
        fill(people, [el('h3', { text: 'With' }), row]);
      }

      function chooseService(id) {
        state.service = id;
        Array.prototype.forEach.call(services.children, function (b) {
          b.setAttribute('aria-pressed', String(b.getAttribute('data-id') === id));
        });
        choosePeople();
        pickTimes();
      }

      cfg.services.forEach(function (s) {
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
            [s.name, el('small', { text: s.minutes + ' min' + (s.price ? ' · ' + s.price : '') })],
          ),
        );
      });

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (state.start === null || !form.reportValidity()) return;
        go.disabled = true;
        status.hidden = true;
        request(site + '/book', {
          service: state.service,
          staff: state.staff,
          start: state.start,
          name: name.input.value,
          email: email.input.value,
          phone: phone.input.value,
          note: note.input.value,
          _gotcha: trap.value,
        }).then(function (res) {
          if (res.ok) {
            fill(box, [
              el('p', {
                class: 'msg',
                tabindex: '-1',
                text: 'Check your email. Press “Confirm booking” within 30 minutes to keep this time.',
              }),
            ]);
            box.firstChild.focus();
            return;
          }
          status.textContent = res.message;
          status.hidden = false;
          go.disabled = false;
          // Only a taken time needs a new choice; a typo in the phone number does not.
          if (res.status === 409) times.reload();
        });
      });

      fill(box, [
        el('div', {}, [el('h3', { text: 'Service' }), services]),
        people,
        when,
        form,
        status,
      ]);
      chooseService(cfg.services[0].id);
    });
  }

  var UNSENT = ' We could not send the email, so please note the time below.';

  /* The page behind the email links. The token sits after "#", so no server log ever has it. */
  function manage(host) {
    var token = (location.hash.match(/[#&]t=([0-9a-f]{48})/) || [])[1];
    var box = root(host);
    var note = '';
    function act(action, extra) {
      var body = { token: token, action: action };
      for (var k in extra || {}) body[k] = extra[k];
      return request('manage', body);
    }
    function draw(res) {
      if (!res.ok) return fill(box, [el('p', { class: 'msg', text: res.message })]);
      var b = res.booking;
      var words = {
        pending: 'Not booked yet. Confirm to keep this time.',
        confirmed: 'Booked.',
        cancelled: 'This booking is cancelled.',
        expired: 'This request has expired.',
      };
      var error = el('p', { class: 'msg', role: 'alert', hidden: true });
      var area = el('div');
      function run(action, extra, done) {
        error.hidden = true;
        act(action, extra).then(function (r) {
          if (!r.ok) {
            error.textContent = r.message;
            error.hidden = false;
            return;
          }
          note = r.mailed === false ? done.replace(/ We sent.*/, '') + UNSENT : done;
          draw(r);
        });
      }
      var buttons = [];
      if (b.status === 'pending') {
        buttons.push(
          el('button', {
            type: 'button',
            class: 'go',
            text: 'Confirm booking',
            onclick: function () {
              run('confirm', null, 'Done. We sent the details to your email.');
            },
          }),
        );
      }
      if (b.status === 'confirmed') {
        buttons.push(
          el('button', {
            type: 'button',
            text: 'Add to calendar',
            onclick: function () {
              calendar(b);
            },
          }),
        );
        if (b.canChange && b.canMove) {
          buttons.push(
            el('button', {
              type: 'button',
              text: 'Move',
              onclick: function () {
                var chosen = null;
                var go = el('button', {
                  type: 'button',
                  class: 'go',
                  text: 'Move to this time',
                  disabled: true,
                  onclick: function () {
                    run('move', { start: chosen }, 'Moved. We sent the new time to your email.');
                  },
                });
                var p = picker(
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
                fill(area, [el('h3', { text: 'New time' }), p.node, go]);
              },
            }),
          );
        }
        if (b.canChange) {
          buttons.push(
            el('button', {
              type: 'button',
              text: 'Cancel booking',
              onclick: function (e) {
                if (e.currentTarget.getAttribute('data-sure'))
                  return run('cancel', null, 'Cancelled.');
                e.currentTarget.setAttribute('data-sure', '1');
                e.currentTarget.textContent = 'Press again to cancel';
              },
            }),
          );
        }
      }
      fill(box, [
        note ? el('p', { class: 'msg', role: 'status', text: note }) : null,
        el('p', { text: b.business + ': ' + b.service + ' with ' + b.person }),
        el('p', { text: b.when }),
        el('p', { text: words[b.status] }),
        b.status === 'confirmed' && !b.canChange
          ? el('p', {
              class: 'fine',
              text:
                'Changes online close ' +
                b.cancelHours +
                ' hours before the visit. Contact the business.',
            })
          : null,
        el('div', { class: 'row' }, buttons),
        area,
        error,
      ]);
    }
    if (!token)
      return fill(box, [
        el('p', { class: 'msg', text: 'Open this page with the link from your email.' }),
      ]);
    fill(box, [el('p', { text: 'Loading…' })]);
    act('view').then(draw);
  }

  function calendar(b) {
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
      'DESCRIPTION:' + text('With ' + b.person),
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
