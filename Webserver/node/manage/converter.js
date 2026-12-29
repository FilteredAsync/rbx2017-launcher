'use strict';

// Converter. Steps (#games/converter[/<placeId>]): which built-in steps run
// (lib/convertsettings.js), the server's defaults and one game's own settings
// over them; each click is saved. Rules (#games/converter/rules): the host's
// own edits to place files (lib/converterrules.js), for every game or some.
// A game gets both the next time it is converted (an upload, a new file or
// Convert again).

const conv = {
  steps: null,      // [{ key, group, label, hint }] from the server
  defaults: null,   // { key: true|false }
  rules: [],        // the host's own rules, in the order they run
  parents: [],      // where a rule can add a script
  tab: 'steps',     // or 'rules'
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
    conv.rules = result.rules || [];
    conv.parents = result.parents || [];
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
  for (const box of [$('games-converter'), $('game-steps')]) if (box) box.dataset.sig = '';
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

// Steps | Rules, at the start of both toolbars.
function converterTabs() {
  const tab = (name, label, count) => h('button', { type: 'button', class: conv.tab === name ? 'active' : '', onclick: () => {
    if (conv.tab !== name) location.hash = name === 'rules' ? '#games/converter/rules' : '#games/converter';
  } }, label, count ? h('span', { class: 'n', text: String(count) }) : null);
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Converter' }, tab('steps', 'Steps'), tab('rules', 'Your rules', conv.rules.length));
}

function renderConverter() {
  if (view === 'game' && game.tab === 'files' && placeById(game.id)) { paintGameSteps(placeById(game.id)); return; }
  const pane = $('games-converter');
  if (view !== 'converter') return;
  if (!conv.steps) {
    if (!conv.loading && !conv.error) loadConverter();
    paint(pane, JSON.stringify(['wait', conv.error]), () => h('p', { class: 'empty', text: conv.error || 'Loading' }));
    return;
  }
  if (conv.tab === 'rules') { renderRules(pane); return; }
  const place = conv.placeId ? placeById(conv.placeId) : null;
  const ruled = data.places.filter((item) => item.converter && Object.keys(item.converter).length);
  const signature = JSON.stringify([conv.rules.length, conv.defaults, conv.placeId, place && [place.name, place.converter], data.places.map((item) => [item.placeId, item.name, item.converter])]);
  paint(pane, signature, () => {
    const byName = (a, b) => a.name.localeCompare(b.name);
    const option = (item) => h('option', { value: item.placeId, text: `${item.name} (${item.placeId})` });
    const others = data.places.filter((item) => !ruled.includes(item));
    const select = h('select', { 'aria-label': 'Game', onchange: (event) => pickRuleGame(event.target.value) },
      h('option', { value: '', text: 'Settings for one game' }),
      ruled.length ? h('optgroup', { label: 'Own settings' }, ruled.slice().sort(byName).map(option)) : null,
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
        converterTabs(),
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

// One game's own steps, on its File tab: only the choice, the defaults are the
// Converter page's.
function paintGameSteps(place) {
  const box = $('game-steps');
  if (!box) return;
  if (!conv.steps) { if (!conv.loading && !conv.error) loadConverter(); box.textContent = conv.error || 'Loading'; return; }
  const rule = ruleOf(place);
  const groups = [...new Set(conv.steps.map((step) => step.group))];
  paint(box, JSON.stringify([rule, conv.defaults, conv.steps.length]), () => groups.map((group) => h('div', { class: 'step-group' }, h('h3', { text: group }), conv.steps.filter((step) => step.group === group).map((step) => {
    const value = typeof rule[step.key] === 'boolean' ? rule[step.key] : null;
    const select = h('select', { 'aria-label': step.label }, h('option', { value: '', text: `Default (${conv.defaults[step.key] !== false ? 'on' : 'off'})` }), h('option', { value: 'on', text: 'On' }), h('option', { value: 'off', text: 'Off' }));
    select.value = value === null ? '' : value ? 'on' : 'off';
    select.addEventListener('change', () => setRule(place, step.key, select.value === '' ? null : select.value === 'on'));
    return h('label', { class: `step-line${value === null ? '' : ' set'}`, title: step.hint || null }, h('span', { text: step.label }), select);
  }))));
}

// --- the host's own rules --------------------------------------------------------------------

const RULE_KINDS = [['script', 'Replace text in scripts'], ['property', 'Set a property'], ['remove', 'Remove objects'], ['class', 'Change a class'], ['add', 'Add a script']];

// What a rule does, in a line.
function ruleLine(rule) {
  const short = (text) => { const first = text.trim().split('\n')[0]; return `“${first.length > 40 ? `${first.slice(0, 39)}…` : first}”`; };
  const what = [rule.className || 'Any object', rule.objectName && `named ${rule.objectName}`].filter(Boolean).join(' ');
  const text = {
    script: () => `${short(rule.find)} to ${rule.replace ? short(rule.replace) : 'nothing'}${rule.script ? ` in ${rule.script}` : ''}`,
    property: () => `${what}: ${rule.property} = ${rule.value}`,
    remove: () => `Removes ${what}`,
    class: () => `${what} to ${rule.newClass}`,
    add: () => `${rule.scriptClass} in ${rule.parent}`,
  }[rule.kind]();
  return rule.when === 'after' ? `${text}, after the steps` : text;
}
function ruleGames(rule) {
  if (!rule.games.length) return 'Every game';
  const names = rule.games.map((id) => (placeById(id) || { name: id }).name);
  return names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(', ');
}

async function saveRules(method, url, body, message, done) {
  const result = await act(() => change(method, `/api/manage/converter/rules${url}`, body === null ? null : JSON.stringify(body)), message, done);
  if (result) conv.rules = result.rules;
  renderConverter();
  return result;
}

function renderRules(pane) {
  paint(pane, JSON.stringify(['rules', conv.rules, data.places.map((item) => [item.placeId, item.name])]), () => [
    h('div', { class: 'toolbar' }, converterTabs(), h('span', { class: 'grow' }), btn('New rule', 'primary', () => editRule(null))),
    conv.rules.length
      ? h('div', { class: 'table-wrap' }, h('table', { class: 'table conv rules' },
        h('thead', {}, h('tr', {}, h('th', { text: 'On' }), h('th', { text: 'Rule' }), h('th', { text: 'Games' }), h('th', {}))),
        h('tbody', {}, conv.rules.map((rule, i) => {
          const more = iconBtn('more', `More for ${rule.name}`, () => openMenu(more, [
            { label: 'Edit', run: () => editRule(rule) },
            { label: 'Copy', run: () => editRule(Object.assign({}, rule, { id: 0, name: `${rule.name} copy`.slice(0, 60) })) },
            i > 0 && { label: 'Run earlier', run: () => saveRules('POST', `/${rule.id}/move`, { by: -1 }, 'Moving', 'Moved') },
            i < conv.rules.length - 1 && { label: 'Run later', run: () => saveRules('POST', `/${rule.id}/move`, { by: 1 }, 'Moving', 'Moved') },
            rule.games.length === 1 && placeById(rule.games[0]) && { label: `Convert ${placeById(rule.games[0]).name} again`, run: () => reconvert(placeById(rule.games[0])) },
            { label: 'Delete', danger: true, run: async () => { if (await ask(`Delete “${rule.name}”?`, '', 'Delete', true)) saveRules('DELETE', `/${rule.id}`, null, 'Deleting', 'Deleted'); } },
          ]));
          return h('tr', { class: rule.on ? '' : 'off' },
            h('td', {}, h('input', { type: 'checkbox', class: 'switch', checked: rule.on, 'aria-label': `${rule.name} is on`, onchange: (event) => saveRules('POST', '', { rule: Object.assign({}, rule, { on: event.target.checked }) }, 'Saving', 'Saved') })),
            h('td', {}, h('button', { type: 'button', class: 'linkish', text: rule.name, onclick: () => editRule(rule) }), h('small', { text: ruleLine(rule) })),
            h('td', { text: ruleGames(rule) }),
            h('td', { class: 'right' }, more));
        }))))
      : h('p', { class: 'empty', text: 'No rules yet.' }),
  ]);
}

// The form for a new rule (null) or a changed one, with a try on a real game.
async function editRule(from) {
  const start = from || { id: 0, kind: 'script', on: true, games: [], when: 'before' };
  const box = (value, extra) => h('input', Object.assign({ value: value || '', spellcheck: false }, extra));
  const area = (value, rows) => h('textarea', { value: value || '', rows, class: 'mono', spellcheck: false });
  const choose = (options, value, onchange) => { const node = h('select', { onchange }, options.map(([key, label]) => h('option', { value: key, text: label }))); node.value = value; return node; };
  const field = (label, node, note) => h('label', { class: 'field' }, h('span', {}, label, note && h('em', { text: note })), node);
  const pair = (...nodes) => h('div', { class: 'rule-pair' }, nodes);
  const at = {
    name: box(from && from.name, { maxLength: 60 }),
    kind: choose(RULE_KINDS, start.kind, () => draw()),
    when: choose([['before', 'Before the steps'], ['after', 'After the steps']], start.when),
    script: box(start.script, { placeholder: 'Every script' }), find: area(start.find, 3), replace: area(start.replace, 3),
    regex: h('input', { type: 'checkbox', checked: Boolean(start.regex) }),
    className: box(start.className, { placeholder: 'Part' }), objectName: box(start.objectName, { placeholder: 'Any name' }),
    property: box(start.property, { placeholder: 'Transparency' }), value: box(start.value), newClass: box(start.newClass),
    parent: choose(conv.parents.map((name) => [name, name]), start.parent || conv.parents[0]), scriptClass: choose(['Script', 'LocalScript', 'ModuleScript'].map((name) => [name, name]), start.scriptClass || 'Script'),
    scriptName: box(start.scriptName), source: area(start.source, 9),
  };
  const games = data.places.slice().sort((a, b) => a.name.localeCompare(b.name));
  const which = choose([['all', 'Every game'], ['some', 'Only some']], start.games.length ? 'some' : 'all', () => draw());
  const ticks = games.map((place) => ({ id: place.placeId, node: h('input', { type: 'checkbox', checked: start.games.includes(place.placeId) }), name: place.name }));
  const list = h('div', { class: 'rule-games' }, ticks.map((tick) => h('label', { class: 'inline check' }, tick.node, tick.name)));
  const fields = h('div', { class: 'rule-fields' });
  const tryOn = choose(games.map((place) => [place.placeId, place.name]), start.games.find(placeById) || conv.placeId || (games[0] || {}).placeId || '');
  const outcome = h('div', { class: 'rule-try', role: 'status' });
  const names = 'use * for any text, commas for several';

  function draw() {
    const object = pair(field('Class', at.className), field('Name', at.objectName, names));
    fields.replaceChildren(...{
      script: () => [field('Scripts', at.script, names), field('Find', at.find), field('Replace with', at.replace), h('label', { class: 'inline check' }, at.regex, 'Find is a regular expression')],
      property: () => [object, pair(field('Property', at.property), field('Value', at.value))],
      remove: () => [object],
      class: () => [object, field('New class', at.newClass)],
      add: () => [pair(field('Put it in', at.parent), field('Kind', at.scriptClass)), field('Script name', at.scriptName), field('Code', at.source)],
    }[at.kind.value]());
    list.hidden = which.value === 'all';
  }
  function rule() {
    const out = { id: start.id, on: start.on, games: which.value === 'all' ? [] : ticks.filter((tick) => tick.node.checked).map((tick) => tick.id) };
    for (const [key, node] of Object.entries(at)) out[key] = node.type === 'checkbox' ? node.checked : node.value;
    if (which.value === 'some' && !out.games.length) throw new Error('Pick the games.');
    return out;
  }
  const tryButton = btn('Try', '', async () => {
    tryButton.disabled = true;
    outcome.replaceChildren('Reading the game…');
    try {
      const result = await change('POST', '/api/manage/converter/try', JSON.stringify({ rule: rule(), placeId: tryOn.value }));
      outcome.replaceChildren(h('b', { text: result.error ? result.error.replace(/^./, (c) => c.toUpperCase()) : result.hits ? plural(result.hits, 'change') : 'Nothing to change' }),
        ...result.samples.map((sample) => h('div', { class: 'rule-sample' },
          h('span', { class: 'mono path', text: sample.line ? `${sample.path}:${sample.line}` : sample.path }),
          sample.before && h('del', { class: 'mono', text: sample.before }), sample.after && h('ins', { class: 'mono', text: sample.after }))));
    } catch (error) { outcome.replaceChildren(h('b', { text: error.message })); }
    tryButton.disabled = false;
  });
  draw();
  const saved = await openForm({
    title: start.id ? 'Edit rule' : 'New rule', size: 'large', ok: 'Save',
    body: [
      pair(field('Does', at.kind), field('Runs', at.when)), fields, field('Games', which), list, field('Rule name', at.name, 'optional'),
      games.length ? h('div', { class: 'rule-tryline' }, field('Try it on', tryOn), tryButton) : null, outcome,
    ],
    save: () => change('POST', '/api/manage/converter/rules', JSON.stringify({ rule: rule() })),
  });
  if (!saved) return;
  conv.rules = saved.rules;
  renderConverter();
  toast('Saved. Games get it when they are converted again.', 'good');
}

views.converter = {
  title: 'Converter',
  show(args) {
    conv.tab = args[0] === 'rules' ? 'rules' : 'steps';
    conv.placeId = args[0] && placeById(args[0]) ? args[0] : '';
    // The games may still be loading: the address keeps which one was asked for.
    conv.asked = conv.tab === 'steps' ? args[0] || '' : '';
    renderConverter();
    loadConverter();
  },
  render(what) {
    if (what !== 'places') return;
    if (conv.asked && !conv.placeId && placeById(conv.asked)) conv.placeId = conv.asked;
    renderConverter();
  },
};
