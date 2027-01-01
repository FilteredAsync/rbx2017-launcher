'use strict';

// Converter. Steps (#games/converter[/<placeId>]): which built-in steps run
// (lib/convertsettings.js), the server's defaults and one game's own settings
// over them; each click is saved. Rules (#games/converter/rules): the host's
// own edits to place files, each a little script (lib/converterrules.js), for
// every game or some.
// A game gets both the next time it is converted (an upload, a new file or
// Convert again).

const conv = {
  steps: null,      // [{ key, group, label, hint }] from the server
  defaults: null,   // { key: true|false }
  rules: [],        // the host's own rules, in the order they run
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

// What a new rule starts from, and the "Examples" list.
const RULE_EXAMPLES = [
  ['A property in scripts', `Replacing = {".Enabled"}
From = {"Scripts*"}

-- 2017 scripts only have Disabled.
function (Input)
  if classOf(Input) == "Scripts*" then
    if setTo(Input) then
      return ".Disabled = not (" .. setTo(Input) .. ")"
    end
    return "not .Disabled"
  end
end`],
  ['Text in scripts', `Replacing = {"task.wait", "task.delay"}
From = {"Scripts*"}

function (Input)
  if Input == "task.wait" then
    return "wait"
  end
  return "delay"
end`],
  ['A property of objects', `Replacing = {".Transparency"}
From = {"Part*"}
Named = {"Window*"}

function (Input)
  if valueOf(Input) == 1 then
    return 0.5
  end
end`],
  ['An asset ID everywhere', `Replacing = {"1234567"}
From = {"*"}

function (Input)
  return "7654321"
end`],
  ['Change a class', `Replacing = {".ClassName"}
From = {"UnionOperation"}
Named = {"Door"}

function (Input)
  return "Part"
end`],
  ['Remove objects', `Replacing = {".Parent"}
From = {"Smoke", "Fire"}

function (Input)
  return ".Parent = nil"
end`],
  ['Add a script', `Adding = "Script"
Into = "ServerScriptService"
Name = "Hello"

function ()
  return [[
print("Hello")
]]
end`],
];
// The words a rule's code knows (lib/rulecode.js).
const RULE_WORDS = [
  ['At the top', [
    ['Replacing', 'what to look for: .Property, :Method() or any text'],
    ['From', 'the classes to look in; Part* also takes MeshPart and the like'],
    ['Named', 'only objects with these names'],
    ['After = true', 'run after the steps, not before'],
    ['Exact = true', 'match letter by letter, also inside words and strings'],
    ['Regex = true', 'regular expressions; groups follow Input'],
    ['Properties = true', 'a script’s properties, not its code'],
    ['Adding, Into, Name', 'adds a script instead of replacing'],
  ]],
  ['In the function', [
    ['classOf(Input)', 'the class it belongs to, nil if that is not clear'],
    ['valueOf(Input)', 'the property’s value in the game file'],
    ['setTo(Input)', 'what a script sets it to, nil if it only reads it'],
    ['objectOf(Input)', 'the code in front of it'],
    ['print(…)', 'shows up under Try'],
    ['return "…"', 'what goes there: text, a value, .Other or .Other = value'],
    ['no return', 'it stays as it is'],
  ]],
];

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
            h('td', {}, h('button', { type: 'button', class: 'linkish', text: rule.name, onclick: () => editRule(rule) }), rule.about && rule.about.slice(0, 60) !== rule.name ? h('small', { text: rule.about }) : null),
            h('td', { text: ruleGames(rule) }),
            h('td', { class: 'right' }, more));
        }))))
      : h('p', { class: 'empty', text: 'No rules yet.' }),
  ]);
}

// A box for code with its lines numbered: { node, area, mark(line) }.
function codeBox(value, label) {
  const numbers = h('pre', { class: 'mono', 'aria-hidden': 'true' });
  const area = h('textarea', { class: 'mono', value, rows: 18, wrap: 'off', spellcheck: false, autocapitalize: 'off', 'aria-label': label });
  const count = () => { numbers.textContent = Array.from({ length: area.value.split('\n').length }, (_, i) => i + 1).join('\n'); };
  const follow = () => { numbers.scrollTop = area.scrollTop; };
  area.addEventListener('input', count);
  area.addEventListener('scroll', follow);
  let leaving = false; // Escape, then Tab, leaves the box
  area.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !leaving) { leaving = true; event.preventDefault(); return; }
    if (event.key === 'Tab' && !leaving && !event.shiftKey) { event.preventDefault(); document.execCommand('insertText', false, '  '); }
    if (event.key === 'Enter' && !event.ctrlKey) {
      // The next line starts where this one does.
      const line = area.value.slice(area.value.lastIndexOf('\n', area.selectionStart - 1) + 1, area.selectionStart);
      event.preventDefault();
      document.execCommand('insertText', false, `\n${/^\s*/.exec(line)[0]}`);
    }
    if (event.key !== 'Shift') leaving = false;
  });
  count();
  return {
    node: h('div', { class: 'code-box' }, numbers, area),
    area,
    // Undo brings back what was there.
    fill(text) { area.focus(); area.select(); document.execCommand('insertText', false, text); area.setSelectionRange(0, 0); area.scrollTop = 0; },
    mark(line) {
      const lines = area.value.split('\n');
      const at = lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
      area.focus();
      area.setSelectionRange(at, at + (lines[line - 1] || '').length);
      area.scrollTop = Math.max(0, (line - 5) * (area.scrollHeight / lines.length));
      follow();
    },
  };
}

// The form for a new rule (null) or a changed one, with a try on a real game.
async function editRule(from) {
  const start = from || { id: 0, on: true, games: [], code: RULE_EXAMPLES[0][1] };
  const choose = (options, value, onchange) => { const node = h('select', { onchange }, options.map(([key, label]) => h('option', { value: key, text: label }))); node.value = value; return node; };
  const field = (label, node, note) => h('label', { class: 'field' }, h('span', {}, label, note && h('em', { text: note })), node);
  // A name made from the code follows it.
  const ownName = start.name && start.name !== (start.about || '').slice(0, 60) ? start.name : '';
  const name = h('input', { value: ownName, maxLength: 60, placeholder: 'Optional', spellcheck: false });
  const code = codeBox(start.code, 'Code');
  const examples = choose([['', 'Examples'], ...RULE_EXAMPLES.map(([label], i) => [String(i), label])], '', () => {
    if (examples.value !== '') code.fill(RULE_EXAMPLES[Number(examples.value)][1]);
    examples.value = '';
  });
  examples.setAttribute('aria-label', 'Examples');
  const games = data.places.slice().sort((a, b) => a.name.localeCompare(b.name));
  const which = choose([['all', 'Every game'], ['some', 'Only some']], start.games.length ? 'some' : 'all', () => { list.hidden = which.value === 'all'; });
  const ticks = games.map((place) => ({ id: place.placeId, node: h('input', { type: 'checkbox', checked: start.games.includes(place.placeId) }), name: place.name }));
  const list = h('div', { class: 'rule-games', hidden: !start.games.length }, ticks.map((tick) => h('label', { class: 'inline check' }, tick.node, tick.name)));
  const tryOn = choose(games.map((place) => [place.placeId, place.name]), start.games.find(placeById) || conv.placeId || (games[0] || {}).placeId || '');
  const outcome = h('div', { class: 'rule-try', role: 'status' });

  function rule() {
    const out = { id: start.id, on: start.on, name: name.value, code: code.area.value, kind: 'code', games: which.value === 'all' ? [] : ticks.filter((tick) => tick.node.checked).map((tick) => tick.id) };
    if (which.value === 'some' && !out.games.length) throw new Error('Pick the games.');
    return out;
  }
  // "Line 7: ..." shows that line.
  const showLine = (message) => { const at = /^line (\d+):/i.exec(message || ''); if (at) code.mark(Number(at[1])); };
  const sample = (one) => h('div', { class: 'rule-sample' },
    h('span', { class: 'path' }, h('span', { class: 'mono', text: one.line ? `${one.path}:${one.line}` : one.path }), one.target && h('em', { text: one.target }), one.why && h('em', { text: one.why })),
    one.before && h(one.after === undefined ? 'span' : 'del', { class: 'mono', text: one.before }), one.after !== undefined && h('ins', { class: 'mono', text: one.after || '(nothing)' }));
  function showTry(result) {
    const part = (title, nodes, open) => nodes.length > 0 && h('details', { open }, h('summary', { text: title }), nodes);
    const more = (total, shown) => (total > shown ? [h('p', { text: `and ${total - shown} more` })] : []);
    outcome.replaceChildren(...[
      result.error && h('b', { class: 'bad', text: result.error.replace(/^./, (c) => c.toUpperCase()) }),
      !result.error && !result.hits && h('b', { text: 'Nothing changed' }),
      part(plural(result.hits, 'change'), [...result.samples.map(sample), ...more(result.hits, result.samples.length)].slice(0, result.hits ? undefined : 0), true),
      part(`${result.left} left alone`, [...result.leftSamples.map(sample), ...more(result.left, result.leftSamples.length)].slice(0, result.left ? undefined : 0), !result.hits),
      part('Printed', result.printed.length ? [h('pre', { class: 'mono', text: result.printed.join('\n') })] : [], true),
    ].filter(Boolean));
    showLine(result.error);
  }
  const tryButton = btn('Try', '', async () => {
    tryButton.disabled = true;
    outcome.replaceChildren('Reading the game…');
    try {
      showTry(await change('POST', '/api/manage/converter/try', JSON.stringify({ rule: rule(), placeId: tryOn.value })));
    } catch (error) {
      outcome.replaceChildren(h('b', { class: 'bad', text: error.message }));
      showLine(error.message);
    }
    tryButton.disabled = false;
  });
  const saved = await openForm({
    title: start.id ? 'Edit rule' : 'New rule', size: 'code', ok: 'Save',
    body: [
      h('div', { class: 'rule-pair' }, field('Name', name), field('Games', which)), list,
      h('div', { class: 'rule-code' }, h('div', { class: 'rule-code-head' }, h('b', { text: 'Code' }), examples), code.node),
      h('details', { class: 'rule-words' }, h('summary', { text: 'Words you can use' }), h('dl', {}, RULE_WORDS.map(([title, words]) => [h('h3', { text: title }), words.map(([word, text]) => [h('dt', { class: 'mono', text: word }), h('dd', { text })])]))),
      games.length ? h('div', { class: 'rule-tryline' }, field('Try it on', tryOn), tryButton) : null, outcome,
    ],
    save: async () => {
      try { return await change('POST', '/api/manage/converter/rules', JSON.stringify({ rule: rule() })); } catch (error) { showLine(error.message); throw error; }
    },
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
