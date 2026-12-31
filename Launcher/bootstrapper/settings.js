'use strict';

const $ = (id) => document.getElementById(id);
const CHOICES = {
  rate: [[60, '60'], [120, '120'], [144, '144'], [240, '240'], [0, T('Unlimited')]],
  cacheGB: [['auto', T('Automatic')], [1, '1 GB'], [2, '2 GB'], [5, '5 GB'], [10, '10 GB'], ['none', T('No limit')]],
  mode: [['standalone', T('Standalone')], ['launcher', T('Launcher')]],
};

function fill(id, choices) {
  if ($(id).options.length) return;
  for (const [value, label] of choices) $(id).add(new Option(T(label), String(value)));
}

function draw(now) {
  fill('graphics', now.levels);
  for (const id of Object.keys(CHOICES)) fill(id, CHOICES[id]);
  for (const id of ['graphics', 'rate', 'cacheGB', 'mode']) $(id).value = String(now[id]);
  $('graphics').parentElement.hidden = !now.levels.length;
  $('rate').parentElement.hidden = now.rate === null; // older game files have no limit to change
  $('sendLogs').checked = now.sendLogs;
  $('version').textContent = `Radon Player ${now.version}`;
  $('said').textContent = T.server(now.note || '');
}

async function save(change) {
  try {
    draw(await window.radon.set(change));
  } catch (error) {
    draw(await window.radon.get());
    $('said').textContent = error.message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
  }
}

$('graphics').addEventListener('change', () => save({ graphics: $('graphics').value }));
$('rate').addEventListener('change', () => save({ rate: Number($('rate').value) }));
$('cacheGB').addEventListener('change', () => save({ cacheGB: CHOICES.cacheGB.find(([value]) => String(value) === $('cacheGB').value)[0] }));
$('sendLogs').addEventListener('change', () => save({ sendLogs: $('sendLogs').checked }));
$('mode').addEventListener('change', () => save({ mode: $('mode').value }));
$('log').addEventListener('click', () => window.radon.openLog());
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') window.close(); });

Lang.page(document.body);
window.radon.get().then(draw);
