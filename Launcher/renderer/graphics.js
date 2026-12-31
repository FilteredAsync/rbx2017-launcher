'use strict';

// Settings > Theme: Game Graphics and Your Effects. The main process keeps
// both and brings the DLL that draws them (shaders.js there); a change shows
// at once in the game. The level and the frame rate limit are also in the
// game's own menu, Esc > Settings. DLSS is only there with a card for it.

const GRAPHICS_LEVELS = [
  ['off', T('Off'), ''],
  ['low', T('Low'), T('Shade in corners, glow and smooth edges.')],
  ['medium', T('Medium'), T('Also sun shadows, light in the air and water that mirrors.')],
  ['high', T('High'), T('Also soft shadows and shine on smooth things.')],
  ['rays', T('Ray tracing'), T('Light and reflections from what is on the screen. Needs a fast graphics card.')],
];
const FRAME_RATES = [[60, '60'], [120, '120'], [144, '144'], [240, '240'], [0, T('Unlimited')]];
const DLSS_MODELS = [['off', T('Off')], ['4', 'DLSS 4'], ['4.5', 'DLSS 4.5']];
const DLSS_LICENSE = 'https://github.com/NVIDIA/DLSS/blob/v310.5.0/LICENSE.txt';
let graphics = null; // what the main process says

const graphicsBox = settingsPart(themePanel, T('Game Graphics'));
const graphicsLevels = graphicsBox.appendChild(el('div', 'segments'));
graphicsLevels.setAttribute('role', 'group');
graphicsLevels.setAttribute('aria-label', T('Game Graphics'));
for (const [level, label] of GRAPHICS_LEVELS) {
  const pick = button(label, 'segment', () => changeGraphics({ level }));
  pick.dataset.level = level;
  graphicsLevels.append(pick);
}
const graphicsNote = graphicsBox.appendChild(el('p', 'graphics-note text-secondary'));
const graphicsStrength = slider(0, 100, 5, T('Strength'), (value) => changeGraphics({ strength: value / 100 }));
const strengthWord = el('span', 'volume-value');
const strengthRow = settingLine(graphicsBox, T('Strength'), graphicsStrength, strengthWord);
const frameRates = el('div', 'segments');
frameRates.setAttribute('role', 'group');
frameRates.setAttribute('aria-label', T('Frame Rate Limit'));
for (const [rate, label] of FRAME_RATES) {
  const pick = button(label, 'segment', () => changeGraphics({ rate }));
  pick.dataset.rate = String(rate);
  frameRates.append(pick);
}
const frameRateNote = el('p', 'graphics-note text-secondary');
const frameRateRow = settingLine(graphicsBox, T('Frame Rate Limit'), add(el('div', 'frame-rate'), frameRates, frameRateNote));
const dlssModels = el('div', 'segments');
dlssModels.setAttribute('role', 'group');
dlssModels.setAttribute('aria-label', 'DLSS');
for (const [model, label] of DLSS_MODELS) {
  const pick = button(label, 'segment', () => changeGraphics({ dlss: model }));
  pick.dataset.model = model;
  dlssModels.append(pick);
}
const dlssNote = el('div', 'graphics-note text-secondary');
const dlssRow = settingLine(graphicsBox, 'DLSS', add(el('div', 'frame-rate'), dlssModels, dlssNote));
{
  const status = el('p', 'status');
  status.id = 'graphics-status';
  status.setAttribute('role', 'status');
  graphicsBox.append(status);
}

const effectsBox = settingsPart(themePanel, T('Your Effects'));
const effectsList = effectsBox.appendChild(el('div'));
{
  const status = el('span', 'status');
  status.id = 'effects-status';
  effectsBox.append(add(el('div', 'button-row'), button(T('Import an Effect'), 'btn-secondary btn-sm', addEffect),
    button(T('Save the Example'), 'btn-secondary btn-sm', saveExample), status));
}

// A slider that sends its value while it is dragged, ten times a second at most.
function slider(min, max, step, label, onChange) {
  const node = el('input', 'volume');
  node.type = 'range';
  [node.min, node.max, node.step] = [String(min), String(max), String(step)];
  node.setAttribute('aria-label', label);
  let timer = null;
  node.addEventListener('input', () => {
    if (node.showValue) node.showValue(Number(node.value));
    if (timer) return;
    timer = setTimeout(() => { timer = null; onChange(Number(node.value)); }, 100);
  });
  return node;
}

function graphicsProblem() {
  const { level, problem, playing, waits, note } = graphics;
  const name = (id) => (GRAPHICS_LEVELS.find(([key]) => key === id) || ['', ''])[1];
  if (problem) return [T.server(problem), 'error'];
  if (playing && playing.problem === 'card') return [T('Your graphics card cannot do this.'), 'error'];
  if (playing && playing.problem === 'broken') return [T('It stopped working in this game. Start the game again.'), 'error'];
  if (playing && playing.problem === 'memory') return [T('Your graphics card has too little memory for this, so {0} is on.', name(playing.level)), 'error'];
  if (note) return [T.server(note), 'error'];
  if (waits) return [T('On from your next game.'), ''];
  return ['', ''];
}

// What the row under it says: what is missing, what is wrong, or what it is good for.
function drawDlss() {
  const { dlss, playing } = graphics;
  dlssRow.classList.toggle('hidden', !dlss);
  if (!dlss) return;
  for (const pick of dlssModels.children) pick.setAttribute('aria-pressed', String(pick.dataset.model === dlss.model));
  const now = playing && playing.dlss;
  const wrong = dlss.problem ? T.server(dlss.problem)
    : now === 'card' ? T('This game runs on another graphics card, without DLSS.')
      : now === 'memory' ? T('Your graphics card has too little memory for DLSS.')
        : now && now !== 'ok' && now !== 'wait' ? T('DLSS stopped in this game. Start the game again.') : '';
  drawPart(dlssNote, [dlss, wrong], (box) => {
    if (dlss.model === 'off') { box.append(T('Smoother edges.')); return; }
    if (wrong) box.append(el('p', 'dlss-problem', wrong));
    if (dlss.loading !== null) box.append(T('Downloading... {0}%', dlss.loading));
    else if (!dlss.file) {
      box.append(el('p', null, T('Needs a file from NVIDIA (52 MB). Downloading it means you accept NVIDIA\'s license.')),
        add(el('div', 'button-row'), button(T('Download'), 'btn-secondary btn-sm', loadDlss), UI.textButton(T('License'), () => ask(api.openPage(DLSS_LICENSE)))));
    } else if (!wrong) box.append(dlss.model === '4.5' ? T('Smoother edges, also in motion. Needs a faster card.') : T('Smoother edges.'));
  });
}
function loadDlss() {
  const done = ask(api.getDlss());
  setTimeout(showGraphics, 300);
  done.then((result) => applyGraphics(result));
}

function drawGraphics() {
  const { level, strength, effects } = graphics;
  for (const pick of graphicsLevels.children) pick.setAttribute('aria-pressed', String(pick.dataset.level === level));
  const about = (GRAPHICS_LEVELS.find(([key]) => key === level) || ['', '', ''])[2];
  graphicsNote.textContent = about && graphics.key ? `${about} ${T('{0} changes it in a game.', graphics.key)}` : about;
  graphicsNote.classList.toggle('hidden', !graphicsNote.textContent);
  strengthRow.classList.toggle('hidden', level === 'off');
  graphicsStrength.showValue = (value) => { strengthWord.textContent = `${value}%`; };
  if (document.activeElement !== graphicsStrength) graphicsStrength.value = String(Math.round(strength * 100));
  graphicsStrength.showValue(Number(graphicsStrength.value));
  setStatus('graphics-status', ...graphicsProblem());
  drawDlss();
  frameRateRow.classList.toggle('hidden', !Number.isFinite(graphics.rate)); // older game files or an older launcher
  for (const pick of frameRates.children) pick.setAttribute('aria-pressed', String(pick.dataset.rate === String(graphics.rate)));
  frameRateNote.textContent = graphics.rateWaits ? T('From your next game.') : '';
  frameRateNote.classList.toggle('hidden', !graphics.rateWaits);

  // Not again for its values: a slider may be in use.
  drawPart(effectsList, [level === 'off', effects.map((effect) => [effect.id, effect.name, effect.author, effect.on, effect.problem, effect.sliders.map((entry) => [entry.name, entry.min, entry.max])])], (box) => {
    if (level === 'off' && effects.some((effect) => effect.on)) box.append(el('p', 'text-secondary', T('They need a level above.')));
    for (const effect of effects) box.append(effectRow(effect));
  });
}

function effectRow(effect) {
  const on = el('input');
  on.type = 'checkbox';
  on.checked = effect.on;
  on.addEventListener('change', () => changeEffect(effect.id, { on: on.checked }));
  const label = add(el('label', 'effect-name'), on, add(el('span', null, effect.name), effect.author ? el('span', 'text-secondary', ` ${T('by {0}', effect.author)}`) : null));
  const row = add(el('div', 'effect'), add(el('div', 'effect-head'), label, effect.example ? null : button(T('Remove'), 'btn-secondary btn-xs', () => dropEffect(effect))));
  if (effect.problem) row.append(el('p', 'effect-problem', T.server(effect.problem)));
  if (effect.on && effect.sliders.length) {
    const values = effect.sliders.map((entry) => entry.value);
    row.append(add(el('div', 'effect-sliders'), ...effect.sliders.map((entry, i) => {
      const bar = slider(entry.min, entry.max, (entry.max - entry.min) / 100, `${effect.name}: ${entry.name}`, (value) => { values[i] = value; changeEffect(effect.id, { values }); });
      bar.value = String(entry.value);
      return add(el('label'), el('span', null, entry.name), bar);
    })));
  }
  return row;
}

function applyGraphics(result, statusId) {
  if (result.ok && result.data) { graphics = result.data.info || result.data; drawGraphics(); }
  if (statusId) setStatus(statusId, result.ok ? '' : result.error, 'error');
  return result.ok;
}
const changeGraphics = async (options) => applyGraphics(await ask(api.setGameGraphics(options)), null);
const changeEffect = async (id, change) => applyGraphics(await ask(api.setEffect(id, change)), 'effects-status');

async function addEffect() {
  setStatus('effects-status', '');
  const added = await ask(api.importEffect());
  if (added.ok && added.data.canceled) return;
  if (applyGraphics(added, 'effects-status') && !added.data.problem) setStatus('effects-status', T('{0} is on.', added.data.name), 'good');
}

async function saveExample() {
  const saved = await ask(api.saveExampleEffect());
  if (!saved.ok) setStatus('effects-status', saved.error, 'error');
  else if (!saved.data.canceled) setStatus('effects-status', T('Saved as {0}. Change it, then import it.', saved.data.file), 'good');
}

async function dropEffect(effect) {
  if (!await UI.confirmBox({ title: T('Remove {0}?', effect.name), yes: T('Remove') })) return;
  applyGraphics(await ask(api.removeEffect(effect.id)), 'effects-status');
}

async function showGraphics() {
  const result = await ask(api.gameGraphics());
  if (result.ok) applyGraphics(result);
}

// While the page is open: what the game that runs says about it.
setInterval(() => { if (!document.hidden && settingsShows('theme')) showGraphics(); }, 2000);

api.onShadersNote((text) => feedback(text));
