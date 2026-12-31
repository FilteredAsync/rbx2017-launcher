'use strict';

const $ = (id) => document.getElementById(id);
let shown = '';

function button(id, label, main) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = label;
  if (main) el.className = 'main';
  el.addEventListener('click', () => window.boot.pick(id));
  return el;
}

// view: { text, detail, value, buttons, cancel } (Launcher/bootstrapper.js).
// value: 0 to 1, null while there is nothing to count, undefined for a question.
window.boot.onView((view) => {
  const asking = view.buttons.length > 0;
  $('text').textContent = T.server(view.text);
  $('detail').textContent = T.server(view.detail || '');
  const bar = $('bar');
  const waiting = view.value === null || view.value === undefined;
  bar.className = asking ? 'gone' : waiting ? 'waiting' : 'counting';
  bar.firstElementChild.style.width = waiting ? '' : `${Math.round(view.value * 1000) / 10}%`;
  if (waiting) bar.removeAttribute('aria-valuenow');
  else bar.setAttribute('aria-valuenow', String(Math.round(view.value * 100)));
  // Buttons are made again only when they change, so the focus stays put.
  const key = JSON.stringify([view.buttons, view.cancel]);
  if (key === shown) return;
  shown = key;
  $('buttons').textContent = '';
  $('buttons').append(
    ...view.buttons.map((item, at) => button(item.id, T.server(item.label), at === 0)),
    ...(view.cancel ? [button('cancel', T('Cancel'), false)] : []),
  );
  if (asking) $('buttons').firstElementChild.focus();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') window.boot.pick('cancel');
});

Lang.page(document.body);
window.boot.pick('ready');
