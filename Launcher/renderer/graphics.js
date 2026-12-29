'use strict';

// Settings > Theme: Game Graphics and Your Effects. The main process keeps
// both and brings the DLL that draws them (shaders.js there); a change shows
// at once in a game that was started with a level on.

const GRAPHICS_LEVELS = [
  ['off', 'Off', ''],
  ['low', 'Low', 'Shade in corners, glow and smooth edges.'],
  ['medium', 'Medium', 'Also sun shadows, light in the air and water that mirrors.'],
  ['high', 'High', 'Also soft shadows and shine on smooth things.'],
  ['rays', 'Ray tracing', 'Light and reflections from what is on the screen. Needs a fast graphics card.'],
];
let graphics = null; // what the main process says

const graphicsBox = settingsPart(themePanel, 'Game Graphics');
const graphicsLevels = graphicsBox.appendChild(el('div', 'segments'));
graphicsLevels.setAttribute('role', 'group');
graphicsLevels.setAttribute('aria-label', 'Game Graphics');
for (const [level, label] of GRAPHICS_LEVELS) {
  const pick = button(label, 'segment', () => changeGraphics({ level }));
  pick.dataset.level = level;
  graphicsLevels.append(pick);
}
const graphicsNote = graphicsBox.appendChild(el('p', 'graphics-note text-secondary'));
const graphicsStrength = slider(0, 100, 5, 'Strength', (value) => changeGraphics({ strength: value / 100 }));
const strengthWord = el('span', 'volume-value');
const strengthRow = settingLine(graphicsBox, 'Strength', graphicsStrength, strengthWord);
{
  const status = el('p', 'status');
  status.id = 'graphics-status';
  status.setAttribute('role', 'status');
  graphicsBox.append(status);
}

const effectsBox = settingsPart(themePanel, 'Your Effects');
const effectsList = effectsBox.appendChild(el('div'));
{
  const status = el('span', 'status');
  status.id = 'effects-status';
  effectsBox.append(add(el('div', 'button-row'), button('Import an Effect', 'btn-secondary btn-sm', addEffect),
    button('Save the Example', 'btn-secondary btn-sm', saveExample), status));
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
  if (problem) return [problem, 'error'];
  if (playing && playing.problem === 'card') return ['Your graphics card cannot do this.', 'error'];
  if (playing && playing.problem === 'broken') return ['It stopped working in this game. Start the game again.', 'error'];
  if (playing && playing.problem === 'memory') return [`Your graphics card has too little memory for this, so ${name(playing.level)} is on.`, 'error'];
  if (note) return [note, 'error'];
  if (waits && level !== 'off') return ['On from your next game.', ''];
  return ['', ''];
}

function drawGraphics() {
  const { level, strength, effects } = graphics;
  for (const pick of graphicsLevels.children) pick.setAttribute('aria-pressed', String(pick.dataset.level === level));
  const about = (GRAPHICS_LEVELS.find(([key]) => key === level) || ['', '', ''])[2];
  graphicsNote.textContent = about && graphics.key ? `${about} ${graphics.key} changes it in a game.` : about;
  graphicsNote.classList.toggle('hidden', !graphicsNote.textContent);
  strengthRow.classList.toggle('hidden', level === 'off');
  graphicsStrength.showValue = (value) => { strengthWord.textContent = `${value}%`; };
  if (document.activeElement !== graphicsStrength) graphicsStrength.value = String(Math.round(strength * 100));
  graphicsStrength.showValue(Number(graphicsStrength.value));
  setStatus('graphics-status', ...graphicsProblem());

  // Not again for its values: a slider may be in use.
  drawPart(effectsList, [level === 'off', effects.map((effect) => [effect.id, effect.name, effect.author, effect.on, effect.problem, effect.sliders.map((entry) => [entry.name, entry.min, entry.max])])], (box) => {
    if (level === 'off' && effects.some((effect) => effect.on)) box.append(el('p', 'text-secondary', 'They need a level above.'));
    for (const effect of effects) box.append(effectRow(effect));
  });
}

function effectRow(effect) {
  const on = el('input');
  on.type = 'checkbox';
  on.checked = effect.on;
  on.addEventListener('change', () => changeEffect(effect.id, { on: on.checked }));
  const label = add(el('label', 'effect-name'), on, add(el('span', null, effect.name), effect.author ? el('span', 'text-secondary', ` by ${effect.author}`) : null));
  const row = add(el('div', 'effect'), add(el('div', 'effect-head'), label, effect.example ? null : button('Remove', 'btn-secondary btn-xs', () => dropEffect(effect))));
  if (effect.problem) row.append(el('p', 'effect-problem', effect.problem));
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
  if (applyGraphics(added, 'effects-status') && !added.data.problem) setStatus('effects-status', `${added.data.name} is on.`, 'good');
}

async function saveExample() {
  const saved = await ask(api.saveExampleEffect());
  if (!saved.ok) setStatus('effects-status', saved.error, 'error');
  else if (!saved.data.canceled) setStatus('effects-status', `Saved as ${saved.data.file}. Change it, then import it.`, 'good');
}

async function dropEffect(effect) {
  if (!await UI.confirmBox({ title: `Remove ${effect.name}?`, yes: 'Remove' })) return;
  applyGraphics(await ask(api.removeEffect(effect.id)), 'effects-status');
}

async function showGraphics() {
  const result = await ask(api.gameGraphics());
  if (result.ok) applyGraphics(result);
}

// While the page is open: what the game that runs says about it.
setInterval(() => { if (!document.hidden && settingsShows('theme')) showGraphics(); }, 2000);

api.onShadersNote((text) => feedback(text));
