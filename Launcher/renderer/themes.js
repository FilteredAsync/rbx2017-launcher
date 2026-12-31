'use strict';

// Settings > Theme. theme.js put the saved look on <html> before the window
// drew. The built-in looks (Dark, the default, and Light) are theme-web.css;
// theme packs (themepack.js), imported or made below, are kept by the main
// process in the launcher's app data and never sent anywhere.
const Themes = window.LauncherThemes;
let customThemes = []; // checked packs, oldest first

const themePanel = settingsPanel('theme', T('Theme'), { show: () => { showTheme(); showGraphics(); } });
const themeBox = settingsPart(themePanel, T('Theme'));
const themeGrid = themeBox.appendChild(el('div', 'theme-grid'));
themeGrid.setAttribute('role', 'group');
themeGrid.setAttribute('aria-label', T('Theme'));
{
  const status = el('span', 'status');
  status.id = 'theme-status';
  themeBox.append(add(el('div', 'button-row'), button(T('Make Your Own'), 'btn-primary btn-sm', () => openThemeEditor(null)),
    button(T('Import a Theme'), 'btn-secondary btn-sm', importTheme), status));
}
const themeMaker = themePanel.appendChild(el('section', 'section hidden'));

function themeKey() {
  const root = document.documentElement;
  return root.dataset.custom ? Themes.CUSTOM + root.dataset.custom : root.dataset.theme;
}

// --- the gallery ----------------------------------------------------------------------------

// A small picture of a look, drawn from its own colors (data-family and
// data-theme give it the base's, theme-web.css).
function themePreview(base, compiled, picture) {
  const box = el('span', 'theme-preview');
  box.setAttribute('aria-hidden', 'true');
  box.dataset.family = 'web';
  box.dataset.theme = base.id;
  if (picture) {
    const img = el('img');
    img.alt = '';
    img.src = picture;
    return add(box, img);
  }
  if (compiled) for (const name of Object.keys(compiled.vars)) box.style.setProperty(name, compiled.vars[name]);
  const card = () => add(el('span', 'tp-card'), el('b'), el('i'), el('s'));
  return add(box, add(el('span', 'tp-hdr'), el('i'), el('i'), el('i')), add(el('span', 'tp-side'), el('i'), el('i'), el('i'), el('i')),
    add(el('span', 'tp-main'), el('span', 'tp-title'), add(el('span', 'tp-cards'), card(), card(), card())));
}

function themeCard(key, name, note, preview, actions) {
  const pick = add(el('button', 'theme-pick'), preview, el('span', 'theme-card-name', name), note ? el('span', 'theme-card-note', note) : null);
  pick.type = 'button';
  pick.dataset.key = key;
  pick.addEventListener('click', () => setTheme(key));
  return add(el('div', 'theme-card'), pick, actions ? add(el('div', 'theme-card-actions'), ...actions.map(([label, run]) => button(label, 'btn-secondary btn-xs', run))) : null);
}

function renderThemes() {
  const focused = document.activeElement && document.activeElement.classList.contains('theme-pick') ? document.activeElement.dataset.key : null;
  themeGrid.replaceChildren(
    ...Themes.BUILTIN.map((theme) => themeCard(theme.id, T(theme.name), theme.id === Themes.DEFAULT ? T('Default') : '', themePreview(theme))),
    ...customThemes.map((pack) => themeCard(Themes.CUSTOM + pack.id, pack.name, pack.author ? T('By {0}', pack.author) : '',
      themePreview(Themes.under(pack), ThemePack.compile(pack), pack.preview ? pack.assets[pack.preview] : null),
      [[T('Edit'), () => openThemeEditor(pack)], [T('Export'), () => exportTheme(pack, 'theme-status')], [T('Remove'), () => removeTheme(pack)]])),
  );
  showTheme();
  const again = focused && [...themeGrid.querySelectorAll('.theme-pick')].find((pick) => pick.dataset.key === focused);
  if (again) again.focus({ preventScroll: true });
}

function showTheme() {
  const on = themeKey();
  themeGrid.querySelectorAll('.theme-pick').forEach((pick) => pick.setAttribute('aria-pressed', String(pick.dataset.key === on)));
}

// --- choosing one ------------------------------------------------------------------------------

// Remembers the compiled pack so theme.js can put it on before the next paint.
// A pack too big for localStorage keeps its colors there; its CSS comes once
// the main process has sent the packs (loadThemes).
function cachePack(compiled) {
  try {
    localStorage.setItem('themePack', JSON.stringify(compiled));
  } catch (error) {
    try { localStorage.setItem('themePack', JSON.stringify(Object.assign({}, compiled, { css: '' }))); } catch (again) { /* storage blocked */ }
  }
}

function setTheme(key) {
  const pack = String(key).startsWith(Themes.CUSTOM) ? customThemes.find((entry) => Themes.CUSTOM + entry.id === key) : null;
  if (pack) {
    const compiled = ThemePack.compile(pack);
    Themes.apply(compiled);
    storage('theme', key);
    cachePack(compiled);
  } else {
    const theme = Themes.find(key) || Themes.find(Themes.DEFAULT);
    Themes.apply(theme.id);
    storage('theme', theme.id);
    try { localStorage.removeItem('themePack'); } catch (error) { /* storage blocked */ }
  }
  showTheme();
}

async function loadThemes() {
  const got = await ask(api.themes());
  customThemes = got.ok && Array.isArray(got.data) ? got.data : [];
  // The saved pack again, in full (the cache may hold only its colors), or
  // the default when it was removed.
  if (document.documentElement.dataset.custom) setTheme(themeKey());
  renderThemes();
}

async function removeTheme(pack) {
  if (!await UI.confirmBox({ title: T('Remove Theme'), text: T('Remove “{0}” from this PC?', pack.name), yes: T('Remove'), className: 'btn-primary' })) return;
  const removed = await ask(api.removeTheme(pack.id));
  if (!removed.ok) { setStatus('theme-status', removed.error, 'error'); return; }
  if (themeEditor && themeEditor.id === pack.id) closeThemeEditor(true);
  const wasOn = themeKey() === Themes.CUSTOM + pack.id;
  customThemes = customThemes.filter((entry) => entry.id !== pack.id);
  if (wasOn) setTheme(Themes.DEFAULT);
  renderThemes();
  setStatus('theme-status', T('Removed {0}.', pack.name));
}

async function exportTheme(pack, statusId) {
  setStatus(statusId, '');
  const saved = await ask(api.exportTheme(pack));
  if (!saved.ok) setStatus(statusId, saved.error, 'error');
  else if (saved.data && saved.data.file) setStatus(statusId, T('Saved {0}.', saved.data.file), 'good');
}

async function importTheme() {
  setStatus('theme-status', '');
  const got = await ask(api.importTheme());
  if (!got.ok) { setStatus('theme-status', got.error, 'error'); return; }
  const theme = got.data && got.data.theme;
  if (!theme) return;
  if (themeEditor) closeThemeEditor(true);
  customThemes = customThemes.filter((entry) => entry.id !== theme.id).concat([theme]);
  setTheme(Themes.CUSTOM + theme.id);
  renderThemes();
  setStatus('theme-status', T('{0} is on.', T(theme.name)), 'good');
}

// --- the maker -------------------------------------------------------------------------------------
// Colors, font, corners and dark, shown on the whole launcher as you go. It
// saves a theme pack like any other (the website's maker writes the same), so
// it can be exported and used on the site too. Leaving Settings keeps the
// draft on, to see it on other pages; Cancel puts the old look back.
const THEME_COLORS = [
  ['--hdr', T('Header')], ['--hdr-text', T('Header text')], ['--page', T('Page')], ['--card', T('Cards')],
  ['--text', T('Text')], ['--muted', T('Second text')], ['--link', T('Links')], ['--accent', T('Blue buttons')],
  ['--play', T('Green buttons')], ['--side', T('Left column')], ['--side-text', T('Left column text')], ['--side-on-line', T('Chosen line')],
];
const THEME_FONTS = [
  ['Arial', 'Arial, Helvetica, sans-serif'],
  ['Helvetica', '"Helvetica Neue", Helvetica, Arial, sans-serif'],
  ['Segoe UI', '"Segoe UI", Tahoma, sans-serif'],
  ['Verdana', 'Verdana, Geneva, sans-serif'],
  ['Tahoma', 'Tahoma, Verdana, sans-serif'],
  ['Trebuchet', '"Trebuchet MS", Helvetica, sans-serif'],
  ['Georgia', 'Georgia, "Times New Roman", serif'],
  ['Comic Sans', '"Comic Sans MS", "Comic Sans", cursive'],
  ['Courier', '"Courier New", Courier, monospace'],
];
let themeEditor = null; // { id (the pack being edited, or null), before (the look to go back to) }

// Any CSS color as #rrggbb, for <input type="color">.
function hexColor(value) {
  const probe = el('span');
  probe.style.display = 'none';
  probe.style.color = value;
  document.body.append(probe);
  const rgb = /(\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(probe).color);
  probe.remove();
  return rgb ? `#${[rgb[1], rgb[2], rgb[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : '#000000';
}

// A color a fifth of the way to white (hover shades).
function lighterColor(hex) {
  const n = parseInt(hex.slice(1), 16);
  return `#${[16, 8, 0].map((shift) => {
    const c = (n >> shift) & 255;
    return Math.round(c + (255 - c) * 0.2).toString(16).padStart(2, '0');
  }).join('')}`;
}

// A built-in look's own values, whatever is on <html> now.
function baseThemeValues(id) {
  const probe = el('span');
  probe.dataset.family = 'web';
  probe.dataset.theme = id;
  probe.style.display = 'none';
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const out = { colors: {} };
  for (const [name] of THEME_COLORS) out.colors[name] = hexColor(style.getPropertyValue(name).trim());
  out.font = style.getPropertyValue('--font').trim();
  out.radius = parseInt(style.getPropertyValue('--r'), 10) || 0;
  probe.remove();
  return out;
}

function closeThemeEditor(restore) {
  if (!themeEditor) return;
  const { before } = themeEditor;
  themeEditor = null;
  themeMaker.classList.add('hidden');
  themeMaker.replaceChildren();
  if (restore) setTheme(before);
}

function openThemeEditor(start) {
  if (themeEditor) closeThemeEditor(true);
  setStatus('theme-status', '');
  themeEditor = { id: start ? start.id : null, before: themeKey() };
  // It starts from the pack's look when editing, else from the one on now.
  const baseTheme = start ? Themes.under(start) : Themes.find(document.documentElement.dataset.theme);
  let base = baseThemeValues(baseTheme.id);
  const startVars = (start && start.vars) || {};
  const startCompiled = start ? ThemePack.compile(start) : null;

  const form = el('div', 'theme-editor');
  const row = (text, control, wide) => {
    form.append(add(el('label', wide ? 'wide' : null), el('span', null, text), control));
    return control;
  };
  const range = (max, value) => {
    const node = el('input');
    node.type = 'range';
    [node.min, node.max] = ['0', String(max)];
    node.value = String(value);
    return node;
  };
  const name = row(T('Name'), UI.input({ max: 40, value: start ? start.name : T('My theme') }), true);
  const from = row(T('Starts from'), UI.select(Themes.BUILTIN.map((theme) => [theme.id, T(theme.name)]), baseTheme.id));
  const fonts = [[T('Default'), base.font], ...THEME_FONTS];
  const startFont = startVars['--font'];
  if (startFont && !fonts.some(([, value]) => value === startFont)) fonts.unshift([T('The theme’s own'), startFont]);
  const font = row(T('Font'), UI.select(fonts.map(([label, value]) => [value, label]), startFont || base.font));
  const colors = {};
  for (const [key, label] of THEME_COLORS) {
    const input = el('input');
    input.type = 'color';
    input.value = startVars[key] ? hexColor(startVars[key]) : base.colors[key];
    colors[key] = row(label, input);
  }
  const radius = row(T('Corners'), range(12, startVars['--r'] ? parseInt(startVars['--r'], 10) || 0 : base.radius));
  const dark = el('input');
  dark.type = 'checkbox';
  dark.checked = start && typeof start.dark === 'boolean' ? start.dark : Boolean(baseTheme.dark);
  row(T('Dark'), dark);

  // The colors the maker sets (on top of the pack's own when editing one).
  const makerVars = () => {
    const vars = {};
    for (const [key] of THEME_COLORS) vars[key] = colors[key].value;
    vars['--hdr-img'] = 'none';
    vars['--font'] = font.value;
    vars['--r'] = `${radius.value}px`;
    vars['--r-btn'] = `${radius.value}px`;
    vars['--r-btn-big'] = `${radius.value}px`;
    vars['--accent-hover'] = lighterColor(colors['--accent'].value);
    vars['--play-hover'] = lighterColor(colors['--play'].value);
    vars['--side-on-icon'] = colors['--side-on-line'].value;
    vars['--select'] = colors['--accent'].value;
    vars['--rbx-text'] = colors['--play'].value;
    return vars;
  };
  const draft = () => {
    const pack = {
      rbx2017Theme: 1, name: name.value.trim() || T('My theme'), base: from.value, dark: dark.checked,
      targets: ['launcher', 'site'], vars: Object.assign({}, startVars, makerVars()),
    };
    if (start) {
      for (const key of ['targets', 'css', 'assets', 'preview', 'author', 'description', 'year']) if (start[key]) pack[key] = start[key];
    }
    return pack;
  };
  const preview = () => {
    Themes.apply({
      id: 'editing', base: from.value, dark: dark.checked,
      vars: Object.assign({}, startCompiled ? startCompiled.vars : {}, makerVars()),
      css: startCompiled ? startCompiled.css : '',
    });
    showTheme();
  };
  // Another starting look: its colors and dark, then the preview.
  from.addEventListener('change', (event) => {
    event.stopPropagation();
    base = baseThemeValues(from.value);
    for (const [key] of THEME_COLORS) colors[key].value = base.colors[key];
    dark.checked = Boolean((Themes.find(from.value) || {}).dark);
    preview();
  });
  form.addEventListener('input', preview);
  form.addEventListener('change', preview);

  const note = el('span', 'status');
  note.id = 'theme-editor-status';
  const save = button(T('Save'), 'btn-primary btn-sm', async () => {
    save.disabled = true;
    setStatus('theme-editor-status', '');
    const kept = await ask(api.saveTheme(draft(), start ? start.id : null));
    save.disabled = false;
    if (!kept.ok) { setStatus('theme-editor-status', kept.error, 'error'); return; }
    const { theme } = kept.data;
    customThemes = customThemes.filter((entry) => entry.id !== theme.id && !(start && entry.id === start.id)).concat([theme]);
    closeThemeEditor(false);
    setTheme(Themes.CUSTOM + theme.id);
    renderThemes();
    setStatus('theme-status', T('{0} is on.', T(theme.name)), 'good');
  });
  themeMaker.replaceChildren(el('h2', null, start ? T('Edit {0}', start.name) : T('Make Your Own')),
    add(el('div', 'section-content'), form, add(el('div', 'button-row'), save,
      button(T('Export'), 'btn-secondary btn-sm', () => exportTheme(draft(), 'theme-editor-status')),
      button(T('Cancel'), 'btn-secondary btn-sm', () => closeThemeEditor(true)), note)));
  themeMaker.classList.remove('hidden');
  preview();
  name.focus({ preventScroll: true });
  themeMaker.scrollIntoView({ block: 'nearest' });
}

// Ctrl+Shift+T: the default look again, so a theme that hides too much
// can't lock anyone out.
document.addEventListener('keydown', (event) => {
  if (!event.ctrlKey || !event.shiftKey || (event.key !== 'T' && event.key !== 't')) return;
  event.preventDefault();
  closeThemeEditor(false);
  setTheme(Themes.DEFAULT);
  feedback(T('The default theme is on.'), true);
}, true);

renderThemes();
loadThemes();
