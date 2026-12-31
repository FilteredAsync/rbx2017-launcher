'use strict';

// Writes the reference of SpecialService and the script modes
// (Webserver/node/lib/specialservice/docs.js) into
// site/public/develop/scripting.html, between its header and footer.
//   node tools/build-scripting-page.js           then site/shell.mjs and site/stamp.mjs
//   node tools/build-scripting-page.js --check   says whether the page is up to date

const fs = require('fs');
const path = require('path');
const { groups } = require('../Webserver/node/lib/specialservice/docs');

const FILE = path.join(__dirname, '..', 'site', 'public', 'develop', 'scripting.html');

const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const quote = (text) => escape(text).replace(/"/g, '&quot;');
// `code` in a sentence; `` with ` in it ``.
const words = (text) => escape(text).replace(/``\s?(.+?)\s?``(?!`)|`([^`]+)`/g, (match, long, short) => `<code>${long || short}</code>`);

const KEYWORDS = new Set('and break do else elseif end false for function if in local nil not or repeat return then true until while continue'.split(' '));
const colored = (code) => code.replace(/(--[^\n]*)|("(?:\\.|[^"\\\n])*"|`[^`\n]*`)|([A-Za-z_]\w*)|([^A-Za-z_"`-]+|.)/g, (match, comment, string, word) => {
  if (comment) return `<span class="lc">${escape(comment)}</span>`;
  if (string) return `<span class="ls">${escape(string)}</span>`;
  return word && KEYWORDS.has(word) ? `<span class="lk">${word}</span>` : escape(match);
});

// Long names may break before a capital.
const name = (text) => escape(text).replace(/\w{15,}/g, (long) => long.replace(/([a-z])([A-Z])/g, '$1<wbr>$2'));

function table({ head, rows }) {
  const top = head.some((text) => text !== '') ? `<tr>${head.map((text) => `<th>${escape(text)}</th>`).join('')}</tr>` : '';
  const cell = (text, i, all) => (i === all.length - 1 ? `<td>${words(text)}</td>` : `<td>${text === '' ? '' : `<code>${name(text)}</code>`}</td>`);
  return `<table class="sc-table sc-cols${head.length}">\n${top ? `${top}\n` : ''}${rows.map((row) => `<tr${row.id ? ` id="${quote(row.id)}"` : ''}>${row.cells.map(cell).join('')}</tr>`).join('\n')}\n</table>`;
}

function section(item) {
  const what = item.what ? ` <span class="sc-what">${escape(item.what)}</span>` : '';
  const fresh = item.fresh ? ' <span class="sc-new">New</span>' : '';
  return [`<section class="sc-item" id="${quote(item.id)}">`, `<h3>${escape(item.name)}${what}${fresh}</h3>`, `<p>${words(item.about)}</p>`,
    ...item.tables.map(table),
    ...item.notes.map((text) => `<p class="sc-note">${words(text)}</p>`),
    ...item.examples.map((example) => `<div class="sc-example"><h4>${escape(example.title)} <span class="sc-what">${escape(example.where)}</span></h4>\n<pre class="sc-code"><code>${colored(example.code)}</code></pre></div>`),
    '</section>'].join('\n');
}

function main() {
  const all = groups();
  const side = all.map((group) => `<h2>${escape(group.name)}</h2>\n<ul>\n${group.items.map((item) => `<li><a href="#${quote(item.id)}">${escape(item.name)}</a></li>`).join('\n')}\n</ul>`).join('\n');
  // The reference is in English for everyone (i18n.js leaves "translate" alone).
  return `<main class="container-main sc-page">
<h1 class="page-title">Scripting</h1>
<div class="sc-row">
<nav class="sc-side" id="sc-side" aria-label="Contents">
<input class="text-input" id="sc-search" type="search" placeholder="Search" aria-label="Search" autocomplete="off" maxlength="60" hidden>
<ul id="sc-hits" lang="en" translate="no" hidden></ul>
<div id="sc-index" lang="en" translate="no">
${side}
</div>
</nav>
<div class="sc-main" id="sc-main" lang="en" translate="no">
${all.map((group) => `<h2 class="sc-group">${escape(group.name)}</h2>\n${group.items.map(section).join('\n')}`).join('\n')}
</div>
</div>
</main>`;
}

const before = fs.readFileSync(FILE, 'utf8');
const after = before.replace(/<main\b[\s\S]*<\/main>/, () => main());
if (process.argv.includes('--check')) {
  console.log(after === before ? 'up to date' : 'site/public/develop/scripting.html is old: node tools/build-scripting-page.js');
  process.exitCode = after === before ? 0 : 1;
} else {
  fs.writeFileSync(FILE, after);
  console.log(`${groups().reduce((sum, group) => sum + group.items.length, 0)} entries, ${Math.round(after.length / 1024)} KB`);
}
