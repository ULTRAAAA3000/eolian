/**
 * The draft card shown inside the chat (MCP Apps, https://github.com/modelcontextprotocol/ext-apps).
 * A client that supports it renders this page under draft_preview and publish: the before/after
 * picture, the changed files and buttons that open the preview and the review page.
 *
 * It cannot publish. Approval stays on /dashboard/<id>/review, behind the owner's sign-in: a
 * button in the chat could not prove that a person pressed it.
 *
 * Written against the protocol directly, without the SDK: it needs five messages, and the page
 * has to be one self-contained string with no outside requests.
 */

export const PREVIEW_APP_URI = 'ui://eolian/draft-card';
export const APP_MIME_TYPE = 'text/html;profile=mcp-app';
/** Key of the data for the card. `_meta` reaches the view and not the model. */
export const VIEW_KEY = 'eolian/view';

/** Tools whose result is drawn as the card. */
export const CARD_TOOLS = new Set(['draft_preview', 'publish']);

export interface DraftView {
  state: 'draft' | 'waiting' | 'published' | 'none';
  site: string;
  changes: { path: string; change: string }[];
  /** Changed files left out of the list above. */
  more: number;
  previewUrl?: string;
  reviewUrl?: string;
  liveUrl?: string;
}

const SCRIPT = `
'use strict';
var root = document.getElementById('card');
var host = window.parent;
var links = {};
var nextId = 0;
function send(message) { message.jsonrpc = '2.0'; host.postMessage(message, '*'); }
function request(method, params, done) {
  var id = ++nextId;
  links[id] = done || function () {};
  send({ id: id, method: method, params: params });
}
function el(tag, text, cls) {
  var node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function open(url) {
  request('ui/open-link', { url: url }, function (answer) {
    if (answer.error || (answer.result && answer.result.isError)) {
      var note = document.getElementById('note');
      if (note) note.textContent = 'The link did not open. Copy it: ' + url;
    }
  });
}
function button(label, url, main) {
  if (typeof url !== 'string' || !/^https:\\/\\//.test(url)) return null;
  var b = el('button', label, main ? 'main' : '');
  b.type = 'button';
  b.onclick = function () { open(url); };
  return b;
}
var TITLES = {
  draft: 'Draft, not published yet',
  waiting: 'Waiting for your OK',
  published: 'Published',
  none: 'Nothing to publish'
};
function draw(result) {
  var view = result && result._meta && result._meta['eolian/view'];
  var content = (result && result.content) || [];
  root.textContent = '';
  if (!view) {
    var first = content.filter(function (c) { return c.type === 'text'; })[0];
    root.appendChild(el('p', first ? first.text : 'Nothing to show.', 'plain'));
    return;
  }
  var head = el('header');
  head.appendChild(el('strong', view.site));
  head.appendChild(el('span', TITLES[view.state] || '', 'state ' + view.state));
  root.appendChild(head);
  content.forEach(function (c) {
    if (c.type !== 'image' || !/^image\\/(jpeg|png|webp)$/.test(c.mimeType)) return;
    var img = el('img');
    img.alt = 'Left: the site as it is now. Right: the draft.';
    img.src = 'data:' + c.mimeType + ';base64,' + c.data;
    root.appendChild(img);
  });
  if (view.changes.length) {
    var list = el('ul');
    view.changes.forEach(function (c) {
      var item = el('li');
      item.appendChild(el('span', c.change));
      item.appendChild(el('code', c.path));
      list.appendChild(item);
    });
    if (view.more) list.appendChild(el('li', 'and ' + view.more + ' more'));
    root.appendChild(list);
  }
  var row = el('div', '', 'buttons');
  [
    button(view.state === 'waiting' ? 'Review and publish' : 'Review on Eolian', view.reviewUrl, true),
    button('Open preview', view.previewUrl, !view.reviewUrl),
    button('Open live site', view.liveUrl, view.state === 'published')
  ].forEach(function (b) { if (b) row.appendChild(b); });
  if (row.firstChild) root.appendChild(row);
  if (view.reviewUrl) {
    root.appendChild(el('p', 'Publishing happens on the Eolian page, after you sign in.', 'hint'));
  }
  var note = el('p', '', 'hint');
  note.id = 'note';
  root.appendChild(note);
}
function theme(context) {
  if (context && context.theme) document.documentElement.dataset.theme = context.theme;
}
window.addEventListener('message', function (event) {
  if (event.source !== host) return;
  var message = event.data;
  if (!message || message.jsonrpc !== '2.0') return;
  if (message.method === undefined) {
    var done = links[message.id];
    delete links[message.id];
    if (done) done(message);
    return;
  }
  if (message.method === 'ui/notifications/tool-result') draw(message.params);
  else if (message.method === 'ui/notifications/host-context-changed') theme(message.params);
  else if (message.id !== undefined) send({ id: message.id, result: {} });
});
request(
  'ui/initialize',
  { protocolVersion: '2026-01-26', appInfo: { name: 'eolian-draft-card', version: '1.0.0' }, appCapabilities: {} },
  function (answer) {
    theme(answer.result && answer.result.hostContext);
    send({ method: 'ui/notifications/initialized', params: {} });
    new ResizeObserver(function () {
      send({
        method: 'ui/notifications/size-changed',
        params: { height: Math.ceil(document.documentElement.getBoundingClientRect().height) }
      });
    }).observe(document.documentElement);
  }
);
`;

const STYLE = `
:root{color-scheme:light dark;--ink:#14161a;--soft:#5d636d;--line:#dcdee3;--paper:#fff;--blue:#1f4fd8}
@media (prefers-color-scheme:dark){:root{--ink:#eceef2;--soft:#a3a9b3;--line:#363a42;--paper:#1c1e23;--blue:#7b9cff}}
:root[data-theme=light]{color-scheme:light;--ink:#14161a;--soft:#5d636d;--line:#dcdee3;--paper:#fff;--blue:#1f4fd8}
:root[data-theme=dark]{color-scheme:dark;--ink:#eceef2;--soft:#a3a9b3;--line:#363a42;--paper:#1c1e23;--blue:#7b9cff}
body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.45 system-ui,sans-serif}
main{display:flex;flex-direction:column;gap:12px;padding:14px}
header{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px}
header strong{font-size:16px;overflow-wrap:anywhere}
.state{color:var(--soft)}.state.waiting{color:var(--blue);font-weight:600}
img{display:block;max-width:100%;max-height:520px;margin:0 auto;border:1px solid var(--line);border-radius:8px}
ul{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}
li{display:flex;gap:10px;padding:6px 0;border-bottom:1px solid var(--line)}
li span{width:64px;flex:none;color:var(--soft)}code{overflow-wrap:anywhere}
.buttons{display:flex;flex-wrap:wrap;gap:8px}
button{min-height:44px;flex:1 1 150px;border:1px solid var(--line);border-radius:10px;background:transparent;color:inherit;font:600 14px system-ui,sans-serif;cursor:pointer}
button.main{background:var(--blue);border-color:var(--blue);color:var(--paper)}
p{margin:0}.plain{white-space:pre-wrap;overflow-wrap:anywhere}.hint{color:var(--soft);font-size:12px;overflow-wrap:anywhere}.hint:empty{display:none}
`;

export const PREVIEW_APP_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Eolian draft</title><style>${STYLE}</style></head><body><main id="card"><p class="hint">Loading the draft…</p></main><script>${SCRIPT}</script></body></html>`;
