'use strict';

// Short stand-ins for asset IDs the phone app can't hold. Its avatar editor
// hands IDs to the 2017 engine as 32-bit numbers, where every newer ID (over
// 2147483647) turns into 2147483647, which is somebody's shirt. So the editor
// gets a number under that limit for those (lib/mobileavatar.js), and what
// the app then asks about it is turned back here (lib/routes.js for the item,
// its info and its picture; lib/mobileshop.js for its page).
//   data/mobile-ids.json   { "<asset ID>": stand-in }

const path = require('path');
const core = require('./core');

const FILE = path.join(core.rootPath('Webserver', 'node', 'data'), 'mobile-ids.json');
const LIMIT = 2147483647;
// Numbers near the limit: assets of mid 2018, newer than anything here uses.
const FIRST = 2147000001;

let table = null; // { ids: Map(asset ID -> stand-in), back: Map(stand-in -> asset ID), next }

function load() {
  if (table) return table;
  const data = core.readJsonFile(FILE);
  table = { ids: new Map(), back: new Map(), next: FIRST };
  for (const [id, short] of Object.entries(data && typeof data === 'object' && !Array.isArray(data) ? data : {})) {
    if (!/^\d{10,15}$/.test(id) || !Number.isInteger(short) || short < FIRST || short >= LIMIT) continue;
    table.ids.set(id, short);
    table.back.set(short, id);
    table.next = Math.max(table.next, short + 1);
  }
  return table;
}

// The numbers the app can use for these asset IDs, in order.
function shorten(assetIds) {
  const known = load();
  const { ids, back } = known;
  let added = false;
  const out = assetIds.map((raw) => {
    const id = String(raw);
    if (!(Number(id) > LIMIT)) return Number(id);
    if (!ids.has(id)) {
      if (known.next >= LIMIT) return Number(id);
      const short = known.next++;
      ids.set(id, short);
      back.set(short, id);
      added = true;
    }
    return ids.get(id);
  });
  if (added) core.writeFileAtomic(FILE, JSON.stringify(Object.fromEntries(ids)));
  return out;
}

// The real asset ID (a string) behind a number the app sent.
function real(assetId) {
  const id = String(assetId);
  return (Number(id) >= FIRST && load().back.get(Number(id))) || id;
}

module.exports = { shorten, real };
