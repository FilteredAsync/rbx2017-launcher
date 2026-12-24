'use strict';

// Converter (#games/converter[/<placeId>]): which steps of the place
// converter run (lib/convertsettings.js). The server's defaults, and one
// game's own rule over them. Each click is saved; a game gets the settings
// the next time it is converted (an upload, a new file or Convert again).

const conv = {
  steps: null,      // [{ key, group, label, hint }] from the server
  defaults: null,   // { key: true|false }
  error: null,
  loading: false,
  placeId: '',      // the game whose rule shows, or ''
  asked: '',        // the game in the address, until the games are loaded
};

async function loadConverter() {
  if (conv.loading) return;
  conv.loading = true;
  try {
    const result = await getJson('/api/manage/converter');
    conv.steps = result.steps;
    conv.defaults = result.defaults;
    conv.error = null;
  } catch (error) {
    conv.error = error.message;
  }
  conv.loading = false;
  renderConverter();
}

const ruleOf = (place) => (place && place.converter) || {};

async function setDefault(key, on) {
  const result = await act(() => change('POST', '/api/manage/converter', JSON.stringify({ defaults: { [key]: on } })), 'Saving', 'Saved');
  if (result) conv.defaults = result.defaults;
  $('games-converter').dataset.sig = '';
  renderConverter();
}

// value: true, false, or null for the default.
async function setRule(place, key, value) {
  const rule = Object.assign({}, ruleOf(place));
  if (value === null) delete rule[key];
  else rule[key] = value;
  await act(() => change('POST', `/api/places/${place.placeId}`, JSON.stringify({ converter: Object.keys(rule).length ? rule : null })), 'Saving', 'Saved');
  $('games-converter').dataset.sig = '';
  renderConverter();
}

async function clearRule(place) {
  if (!await ask(`Use the defaults for ${place.name}?`, 'Its own settings are removed.', 'Use defaults')) return;
  await act(() => change('POST', `/api/places/${place.placeId}`, JSON.stringify({ converter: null })), 'Saving', 'Saved');
  $('games-converter').dataset.sig = '';
  renderConverter();
}

function pickRuleGame(id) {
  conv.placeId = id && placeById(id) ? id : '';
  conv.asked = '';
  shownHash = conv.placeId ? `#games/converter/${conv.placeId}` : '#games/converter';
  history.replaceState(null, '', shownHash);
  renderConverter();
}

function renderConverter() {
  const pane = $('games-converter');
  if (view !== 'converter') return;
  if (!conv.steps) {
    if (!conv.loading && !conv.error) loadConverter();
    paint(pane, JSON.stringify(['wait', conv.error]), () => h('p', { class: 'empty', text: conv.error || 'Loading' }));
    return;
  }
  const place = conv.placeId ? placeById(conv.placeId) : null;
  const ruled = data.places.filter((item) => item.converter && Object.keys(item.converter).length);
  const signature = JSON.stringify([conv.defaults, conv.placeId, place && [place.name, place.converter], data.places.map((item) => [item.placeId, item.name, item.converter])]);
  paint(pane, signature, () => {
    const byName = (a, b) => a.name.localeCompare(b.name);
    const option = (item) => h('option', { value: item.placeId, text: `${item.name} (${item.placeId})` });
    const others = data.places.filter((item) => !ruled.includes(item));
    const select = h('select', { 'aria-label': 'Game', onchange: (event) => pickRuleGame(event.target.value) },
      h('option', { value: '', text: 'A game\'s own rule' }),
      ruled.length ? h('optgroup', { label: 'Own rule' }, ruled.slice().sort(byName).map(option)) : null,
      others.length ? h('optgroup', { label: ruled.length ? 'Defaults' : 'Games' }, others.slice().sort(byName).map(option)) : null);
    select.value = place ? place.placeId : '';

    const rule = ruleOf(place);
    const rows = [];
    let group = null;
    for (const step of conv.steps) {
      if (step.group !== group) {
        group = step.group;
        rows.push(h('tr', { class: 'group' }, h('td', { colSpan: place ? 3 : 2, text: group })));
      }
      const on = conv.defaults[step.key] !== false;
      const cells = [
        h('td', {}, h('b', { text: step.label }), step.hint && h('small', { text: step.hint })),
        h('td', { class: 'center' }, h('input', {
          type: 'checkbox', class: 'switch', checked: on, 'aria-label': `${step.label}, default`,
          onchange: (event) => setDefault(step.key, event.target.checked),
        })),
      ];
      if (place) {
        const value = typeof rule[step.key] === 'boolean' ? rule[step.key] : null;
        const choice = (label, to) => h('button', {
          type: 'button', class: value === to ? 'active' : '', text: label,
          onclick: () => { if (value !== to) setRule(place, step.key, to); },
        });
        cells.push(h('td', { class: 'right' }, h('div', { class: 'seg', role: 'group', 'aria-label': `${step.label} for ${place.name}` },
          choice('Default', null), choice('On', true), choice('Off', false))));
      }
      rows.push(h('tr', { class: place && typeof rule[step.key] === 'boolean' ? 'set' : '' }, cells));
    }
    return [
      h('div', { class: 'toolbar' },
        select,
        place && Object.keys(rule).length ? btn('Use defaults', 'quiet', () => clearRule(place)) : null,
        h('span', { class: 'grow' }),
        place ? btn('Convert again', '', () => reconvert(place), { title: `Converts ${place.name} with these settings` }) : null),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table conv' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Step' }), h('th', { class: 'center', text: 'Default' }), place ? h('th', { class: 'right', text: place.name }) : null)),
        h('tbody', {}, rows))),
    ];
  });
}

views.converter = {
  title: 'Converter',
  show(args) {
    conv.placeId = args[0] && placeById(args[0]) ? args[0] : '';
    // The games may still be loading: the address keeps which one was asked for.
    conv.asked = args[0] || '';
    renderConverter();
    loadConverter();
  },
  render(what) {
    if (what !== 'places') return;
    if (conv.asked && !conv.placeId && placeById(conv.asked)) conv.placeId = conv.asked;
    renderConverter();
  },
};
