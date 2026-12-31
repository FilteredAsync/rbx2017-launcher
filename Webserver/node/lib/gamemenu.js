'use strict';

// The two rows at the bottom of the game's own Esc > Settings, the frame rate
// limit and the shaders (tools/client-menu puts them into the client). The
// client keeps what was picked with its other settings, as finished tutorials
// (GlobalBasicSettings_13.xml): "RadonRate144", "RadonShadersHigh". It loads
// them when it starts and saves them when it closes normally. So:
//   put(files, { rate, level })    before a game: the rows show this
//   read(file)                     after it: { rate, level }, null: not in there
//   hasRows(exe)                   this client has the rows
// rate: 60, 120, 144, 240 or 0 for no limit. level: as in Launcher/shaders.js.

const fs = require('fs');
const path = require('path');

const RATES = { 60: '60', 120: '120', 144: '144', 240: '240', 0: 'Unlimited' };
const LEVELS = { off: 'Off', low: 'Low', medium: 'Medium', high: 'High', rays: 'Ray tracing' };
const OURS = /^Radon(Rate|Shaders)/;
const DONE = /(<string name="CompletedTutorials">)([^<]*)(<\/string>)/;
const EMPTY = `<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">
	<External>null</External>
	<External>nil</External>
	<Item class="UserGameSettings" referent="RBX0">
		<Properties>
			<string name="CompletedTutorials"></string>
			<string name="Name">GameSettings</string>
		</Properties>
	</Item>
</roblox>`;
// tools/patch-client-menu.py writes it at this place of both client programs.
const MARK = Buffer.from('RADON MENU 1');
const MARK_AT = 0xe40280;

const keyOf = (names, name) => Object.keys(names).find((key) => names[key] === name);

function read(file) {
  let list;
  try { list = (DONE.exec(fs.readFileSync(file, 'utf8')) || ['', '', ''])[2].split(','); } catch (error) { return null; }
  const found = (prefix, names) => list.filter((entry) => entry.startsWith(prefix)).map((entry) => keyOf(names, entry.slice(prefix.length))).find((key) => key !== undefined);
  const rate = found('RadonRate', RATES);
  const level = found('RadonShaders', LEVELS);
  return rate === undefined || level === undefined ? null : { rate: Number(rate), level };
}

function put(files, { rate, level }) {
  if (!(rate in RATES) || !(level in LEVELS)) return;
  for (const file of files) {
    let text = null;
    try { text = fs.readFileSync(file, 'utf8'); } catch (error) { /* no game was played yet */ }
    // The first file has to be there for the game; one that is not whole stays as it is.
    if (text === null && file === files[0] && !(rate === 60 && level === 'off')) text = EMPTY;
    if (text === null || !/<\/roblox>\s*$/.test(text)) continue;
    if (!DONE.test(text)) text = text.replace(/(<Item class="UserGameSettings"[^>]*>\s*<Properties>)/, '$1\n\t\t\t<string name="CompletedTutorials"></string>');
    const changed = text.replace(DONE, (all, open, list, close) => {
      const others = list.split(',').filter((entry) => entry && !OURS.test(entry));
      // The client wants a comma behind every one, the last too.
      return `${open}${[...others, `RadonRate${RATES[rate]}`, `RadonShaders${LEVELS[level]}`].map((entry) => `${entry},`).join('')}${close}`;
    });
    try {
      if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === changed) continue;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.new`, changed);
      fs.renameSync(`${file}.new`, file);
    } catch (error) { /* then the rows show the last game's */ }
  }
}

let seen = { key: null, rows: false };
function hasRows(exe) {
  let file = null;
  try {
    const stat = fs.statSync(exe);
    const key = `${exe} ${stat.size} ${stat.mtimeMs}`;
    if (seen.key === key) return seen.rows;
    file = fs.openSync(exe, 'r');
    const bytes = Buffer.alloc(MARK.length);
    fs.readSync(file, bytes, 0, bytes.length, MARK_AT);
    seen = { key, rows: bytes.equals(MARK) };
    return seen.rows;
  } catch (error) {
    return false;
  } finally {
    if (file !== null) fs.closeSync(file);
  }
}

module.exports = { RATES, LEVELS, read, put, hasRows };
