'use strict';

// The avatar page: a 3D preview (avatar3d.js) beside Wearing, Clothing, Body
// and Outfits. A category shows what you own in it, or the server's catalog
// (featured classics, or a search) to buy from; picking an item wears it.
// Every change shows at once and is saved to the server a moment later; the
// server checks it again (lib/launcherapi.js).
//
// The preview is made once and kept: its pictures (editor.pictures) are what
// other players and the games' menus show, so it also draws while the page
// is closed.

const editor = (() => {
  const SINGLE = new Set([2, 11, 12, 17, 18, 27, 28, 29, 30, 31]);
  const ACCESSORIES = new Set([8, 41, 42, 43, 44, 45, 46, 47]);
  const BODY_PARTS = new Set([17, 27, 28, 29, 30, 31]);
  const HAT = 8;
  const GEAR = 19;
  const MAX_ACCESSORIES = 10;
  const wearable = (typeId) => SINGLE.has(typeId) || ACCESSORIES.has(typeId) || typeId === GEAR;
  const PARTS = [['HeadColor', T('Head')], ['TorsoColor', T('Torso')], ['RightArmColor', T('Right Arm')], ['LeftArmColor', T('Left Arm')], ['RightLegColor', T('Right Leg')], ['LeftLegColor', T('Left Leg')]];
  const TABS = [
    ['wearing', T('Wearing'), []],
    ['clothing', T('Clothing'), [['hats', T('Hats')], ['hair', T('Hair')], ['face', T('Face')], ['neck', T('Neck')], ['shoulder', T('Shoulder')], ['front', T('Front')], ['back', T('Back')], ['waist', T('Waist')], ['shirts', T('Shirts')], ['pants', T('Pants')], ['tshirts', T('T-Shirts')], ['gear', T('Gear')], ['limiteds', T('Limiteds')]]],
    ['body', T('Body'), [['colors', T('Skin Tone')], ['faces', T('Faces')], ['heads', T('Heads')], ['packages', T('Packages')], ['torsos', T('Torsos')], ['leftarms', T('Left Arms')], ['rightarms', T('Right Arms')], ['leftlegs', T('Left Legs')], ['rightlegs', T('Right Legs')]]],
    ['outfits', T('Outfits'), []],
  ];

  let account = null; // whose avatar this is, null for guests
  let avatar = null; // { avatarType: 'R6' | 'R15', bodyColors, assets: [{ id, typeId, name }] }
  const lookOf = (data) => ({ avatarType: data.avatarType === 'R15' ? 'R15' : 'R6', bodyColors: data.bodyColors, assets: data.assets });
  let loaded = Promise.resolve(null);
  let edits = 0; // changes made here, so a slow save's answer can't undo newer ones
  let saveTimer = null;
  let saving = false;
  let saveAgain = false;
  let tab = 'wearing';
  const sub = { clothing: 'hats', body: 'colors' };
  let shop = false; // the catalog instead of what you own
  let keyword = '';
  let asked = 0; // goes up with every list asked for
  let colorPart = 'all';
  const bundles = new Map(); // package ID -> its body parts

  // --- the preview on the left -------------------------------------------------------------

  const canvas = el('canvas', 'avatar-canvas');
  const status = el('p', 'avatar-note');
  const copy = button(T('Copy My Roblox Avatar'), 'btn-secondary btn-sm', copyRoblox);
  const stage = add(el('div', 'section-content avatar-picture'), canvas,
    iconButton('turnLeft', T('Turn left'), 'icon-button avatar-turn left', () => view.rotateBy(-0.6)), iconButton('turnRight', T('Turn right'), 'icon-button avatar-turn right', () => view.rotateBy(0.6)), status);
  // R6 or R15: for games that let players choose (/manage, "Avatars").
  const types = add(el('div', 'button-group avatar-types hidden'), ...['R6', 'R15'].map((type) => button(type, 'btn-secondary btn-sm', () => {
    if (!avatar || avatar.avatarType === type) return;
    avatar.avatarType = type;
    markType();
    changed();
  })));
  types.title = T('Some games choose for you');
  function markType() {
    for (const one of types.children) one.setAttribute('aria-pressed', String(Boolean(avatar) && avatar.avatarType === one.textContent));
  }
  const left = add(el('div', 'avatar-left'), stage, types, copy);
  const bar = el('nav', 'rbx-tabs');
  const subs = el('nav', 'avatar-subs');
  const panel = el('div', 'avatar-panel');
  const right = add(el('div', 'avatar-right'), bar, subs, panel);
  const node = add(el('div', 'avatar-layout'), left, right);
  $('page-avatar').append(el('h1', 'page-title', T('Avatar')), node);
  const view = window.Avatar3D.create(canvas);
  let drag = null;
  canvas.addEventListener('pointerdown', (event) => { drag = event.clientX; canvas.setPointerCapture(event.pointerId); });
  canvas.addEventListener('pointermove', (event) => {
    if (drag === null) return;
    view.rotateBy((event.clientX - drag) * 0.012);
    drag = event.clientX;
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { drag = null; });

  function say(text, kind) {
    status.textContent = text || '';
    status.className = `avatar-note${kind ? ` ${kind}` : ''}`;
  }
  const preview = () => (avatar ? view.show(avatar).catch((error) => say(T('Could not draw the avatar: {0}', message(error)), 'error')) : Promise.resolve());

  // --- changing and saving --------------------------------------------------------------------

  const isWorn = (id) => Boolean(avatar && avatar.assets.some((asset) => asset.id === String(id)));

  function changed() {
    edits += 1;
    preview();
    markWorn();
    if (!account) return;
    say(T('Saving…'));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; save(); }, 700);
  }

  async function save() {
    if (saving) { saveAgain = true; return; }
    saving = true;
    const sent = edits;
    // Changed again while this was saving: the next save sends that.
    const newer = () => edits !== sent || saveAgain || saveTimer;
    const take = async (from) => {
      if (newer()) return false;
      avatar = lookOf(from);
      markType();
      await preview();
      markWorn();
      return true;
    };
    try {
      if (await take(await api.saveAvatar({ avatarType: avatar.avatarType, bodyColors: avatar.bodyColors, assets: avatar.assets.map((asset) => ({ id: asset.id })) }))) {
        say(T('Saved'), 'good');
        refreshPictures(true, false);
      }
    } catch (error) {
      say(message(error), 'error');
      // The server kept the avatar it had (an item not owned, say): show that.
      await api.getAvatar().then(take, () => {});
    } finally {
      saving = false;
      if (saveAgain) { saveAgain = false; save(); }
    }
  }

  // Waits for the last change to be saved (before outfits and copying).
  async function settle() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; save(); }
    while (saving) await new Promise((resolve) => setTimeout(resolve, 100));
  }

  // One of each kind, three hats, three gear, ten accessories in all: the
  // oldest makes room.
  function wear(item) {
    const id = String(item.id);
    if (isWorn(id)) {
      avatar.assets = avatar.assets.filter((asset) => asset.id !== id);
      changed();
      return;
    }
    let list = avatar.assets.slice();
    const same = list.filter((asset) => asset.typeId === item.typeId);
    if (item.typeId === HAT || item.typeId === GEAR) { if (same.length >= 3) list = list.filter((asset) => asset !== same[0]); }
    else list = list.filter((asset) => asset.typeId !== item.typeId);
    const accessories = list.filter((asset) => ACCESSORIES.has(asset.typeId));
    if (ACCESSORIES.has(item.typeId) && accessories.length >= MAX_ACCESSORIES) list = list.filter((asset) => asset !== accessories[0]);
    list.push({ id, typeId: item.typeId, name: item.name || '' });
    avatar.assets = list;
    changed();
  }

  const packageWorn = (id) => { const parts = bundles.get(String(id)); return Boolean(parts && parts.length && parts.every((part) => isWorn(part.id))); };

  async function wearPackage(bundle) {
    const id = String(bundle.id);
    if (!bundles.has(id)) {
      const got = await ask(api.bundle(id));
      if (!got.ok) { feedback(got.error); return; }
      bundles.set(id, (got.data.items || []).filter((part) => BODY_PARTS.has(part.typeId)));
    }
    const parts = bundles.get(id);
    if (!parts.length) { feedback(T('“{0}” has no body parts this client can wear.', bundle.name)); return; }
    if (packageWorn(id)) avatar.assets = avatar.assets.filter((asset) => !parts.some((part) => String(part.id) === asset.id));
    else {
      avatar.assets = avatar.assets.filter((asset) => !parts.some((part) => part.typeId === asset.typeId))
        .concat(parts.map((part) => ({ id: String(part.id), typeId: part.typeId, name: part.name })));
    }
    changed();
  }

  // --- cards --------------------------------------------------------------------------------------

  const wornNow = (item) => (item.kind === 'bundle' ? packageWorn(item.id) : isWorn(item.id));

  function wearCard(item, asList) {
    const card = el('button', 'item-card wear-card');
    card.type = 'button';
    card.title = item.name || '';
    const thumb = itemPicture(item);
    if (item.limited) thumb.append(el('span', 'item-tag', T('Limited')));
    add(card, thumb, el('span', 'item-card-name', item.name || T('Item {0}', item.id)));
    const stock = item.limitedInfo;
    if (stock && stock.from === 'stock') card.append(el('span', 'item-card-label', T('Remaining: {0}', number(stock.remaining))));
    let price = null;
    card.mark = () => {
      card.setAttribute('aria-pressed', String(wornNow(item)));
      if (price) price.remove();
      price = item.owned === false && !wornNow(item) ? UI.priceNode(purchaseOf(item).price) : null;
      add(card, price);
    };
    card.mark();
    card.addEventListener('click', async () => {
      if (!avatar) return;
      if (item.owned === false && !wornNow(item)) { await buyThenWear(item); return; }
      if (item.kind === 'bundle') { card.classList.add('busy'); await wearPackage(item); card.classList.remove('busy'); }
      else wear(item);
      if (asList) show(); // Wearing: it leaves the list
    });
    return card;
  }
  const markWorn = () => panel.querySelectorAll('.wear-card').forEach((card) => { if (card.mark) card.mark(); });

  async function buyThenWear(item) {
    const buying = purchaseOf(item);
    if (buying.price === null || buying.price === undefined) { feedback(T('“{0}” is off sale.', buying.name)); return; }
    const stock = item.limitedInfo;
    buying.note = item.packageId ? T('This part comes with the whole package.') : !stock ? '' : stock.from === 'stock' ? T('Limited, {0} of {1} left', number(stock.remaining), number(stock.stock)) : T('Limited, from the cheapest seller');
    if (!await buyItem(buying, true)) return;
    item.owned = true;
    feedback(T('You own “{0}” now.', buying.name), true);
    if (item.kind === 'bundle') await wearPackage(item); else wear(item);
  }

  // --- the tabs -------------------------------------------------------------------------------------

  function show() {
    asked += 1;
    bar.replaceChildren(...TABS.map(([key, label]) => {
      const link = el('button', 'rbx-tab', label);
      link.type = 'button';
      link.setAttribute('aria-selected', String(key === tab));
      link.addEventListener('click', () => { tab = key; keyword = ''; show(); bar.children[TABS.findIndex((entry) => entry[0] === key)].focus({ preventScroll: true }); });
      return link;
    }));
    const entries = TABS.find((entry) => entry[0] === tab)[2];
    subs.classList.toggle('hidden', !entries.length);
    subs.replaceChildren(...entries.map(([key, label], i) => {
      const link = textButton(label, () => { sub[tab] = key; keyword = ''; show(); subs.children[i].focus({ preventScroll: true }); });
      if (sub[tab] === key) link.setAttribute('aria-current', 'true');
      return link;
    }));
    panel.replaceChildren();
    if (!avatar) { panel.append(UI.loadingState()); return; }
    if (tab === 'wearing') wearing();
    else if (tab === 'outfits') outfits();
    else if (sub[tab] === 'colors') colors();
    else items(sub[tab]);
  }

  function wearing() {
    const id = UI.input({ max: 19, placeholder: T('Item ID'), label: T('Wear an item by its ID'), autocomplete: 'off' });
    const form = add(el('form', 'input-group'), id, el('button', 'btn btn-secondary btn-sm', T('Wear')));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!/^\d{1,19}$/.test(id.value.trim())) { feedback(T('Item IDs are numbers, like 1365767.')); return; }
      await wearById(id.value.trim());
    });
    panel.append(add(el('div', 'avatar-tools'), form));
    const worn = avatar.assets.map((asset) => ({ id: asset.id, kind: 'asset', name: asset.name, typeId: asset.typeId }));
    panel.append(worn.length ? add(el('div', 'item-cards'), ...worn.map((item) => wearCard(item, true))) : UI.emptyState(T('You are wearing nothing.')));
  }

  async function wearById(id) {
    const got = await ask(api.item(id));
    if (!got.ok) { feedback(got.error); return; }
    const { data } = got;
    if (!wearable(data.typeId)) { feedback(T('“{0}” is not something this client can wear.', data.name)); return; }
    const off = isWorn(id);
    const info = off || !account ? null : await ask(api.itemInfo(id));
    if (info && info.ok && info.data.owned === false) {
      await buyThenWear(Object.assign({ kind: 'asset' }, info.data, { id, typeId: data.typeId }));
      show();
      return;
    }
    if (off || data.item) feedback(off ? T('Took off “{0}”.', data.name) : T('Wearing “{0}”.', data.name), true);
    else feedback(T('“{0}” could not be read; it may be too new for this client.', data.name));
    wear({ id, typeId: data.typeId, name: data.name });
    show();
  }

  function items(category) {
    const limited = category === 'limiteds'; // only the catalog knows these
    const search = UI.input({ type: 'search', max: 50, value: keyword, placeholder: T('Search'), label: T('Search'), autocomplete: 'off' });
    const form = add(el('form', 'input-group'), search, el('button', 'btn btn-secondary btn-sm', T('Search')));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      keyword = search.value.trim();
      if (keyword) shop = true;
      show();
    });
    const source = (label, on) => {
      const pick = button(label, 'btn-secondary btn-sm', () => { shop = on; if (!on) keyword = ''; show(); });
      pick.setAttribute('aria-pressed', String(shop === on));
      return pick;
    };
    panel.append(add(el('div', 'avatar-tools'), limited ? null : add(el('div', 'button-group'), source(T('Owned'), false), source(T('Catalog'), true)), form));
    const grid = add(el('div', 'item-cards'), UI.loadingState());
    const more = button(T('Load More'), 'btn-secondary hidden', () => load(cursor));
    let cursor = null;
    add(panel, grid, add(el('div', 'more-row'), more));
    const mine = asked;
    const fromShop = shop || limited;
    const load = async (from) => {
      more.disabled = true;
      const got = await ask(fromShop ? api.catalog({ category, keyword, cursor: from }) : api.inventory({ userId: account.userId, category }));
      if (mine !== asked) return;
      more.disabled = false;
      if (!from) grid.replaceChildren();
      if (!got.ok) { if (from) feedback(got.error); else grid.append(UI.emptyState(got.error)); return; }
      const list = (got.data.items || []).filter((item) => item.kind === 'bundle' || wearable(item.typeId));
      grid.append(...list.map((item) => wearCard(fromShop ? item : Object.assign({}, item, { owned: true }))));
      if (!grid.firstChild) {
        grid.append(fromShop ? UI.emptyState(keyword ? T('Nothing found.') : T('Nothing here right now.'))
          : UI.emptyState(T('You own none of these.'), button(T('See the Catalog'), 'btn-secondary btn-sm', () => { shop = true; show(); })));
      }
      cursor = fromShop ? got.data.nextCursor || null : null;
      more.classList.toggle('hidden', !cursor);
    };
    load(null);
  }

  function colors() {
    const picks = el('div', 'part-picks');
    const swatches = el('div', 'swatches');
    const keys = () => (colorPart === 'all' ? PARTS.map(([key]) => key) : [colorPart]);
    const draw = () => {
      picks.replaceChildren(...[['all', T('All')], ...PARTS].map(([key, label], i) => {
        const pick = button(label, 'btn-secondary btn-sm', () => { colorPart = key; draw(); picks.children[i].focus(); });
        pick.setAttribute('aria-pressed', String(colorPart === key));
        return pick;
      }));
      for (const dot of swatches.children) dot.setAttribute('aria-pressed', String(keys().every((key) => Number(avatar.bodyColors[key]) === dot.color)));
    };
    for (const [id, hex, name] of window.Avatar3D.BRICK_COLORS) {
      const dot = el('button', 'swatch');
      dot.type = 'button';
      dot.title = name;
      dot.setAttribute('aria-label', name);
      dot.style.background = hex;
      dot.color = id;
      dot.addEventListener('click', () => {
        for (const key of keys()) avatar.bodyColors[key] = id;
        draw();
        changed();
      });
      swatches.append(dot);
    }
    draw();
    panel.append(add(el('div', 'section-content skin-box'), picks, swatches));
  }

  // --- outfits: saved looks, with the picture drawn when they were saved ----------------------------------

  async function outfits() {
    const mine = asked;
    panel.append(UI.loadingState());
    const got = await ask(api.outfits());
    if (mine !== asked) return;
    if (!got.ok) { panel.replaceChildren(UI.emptyState(got.error)); return; }
    drawOutfits(got.data.outfits || [], got.data.max || 30);
  }

  function drawOutfits(list, max) {
    const create = button(T('Create New Outfit'), 'btn-secondary btn-sm', () => saveOutfit(list.length));
    create.disabled = list.length >= max;
    panel.replaceChildren(add(el('div', 'container-header'), el('p', 'text-secondary', T('{0} of {1}', list.length, max)), create));
    if (!list.length) { panel.append(UI.emptyState(T('No outfits yet. Create one from what you wear now.'))); return; }
    const change = async (outfit, verb, body) => {
      const result = await ask(api.outfitAction(outfit.id, verb, body || {}));
      if (!result.ok) { feedback(result.error); return; }
      if (tab === 'outfits') drawOutfits(result.data.outfits || [], max);
    };
    panel.append(add(el('div', 'item-cards'), ...list.map((outfit) => {
      const use = el('button', 'outfit-use');
      use.type = 'button';
      use.title = T('Wear “{0}”', outfit.name);
      const thumb = el('span', 'item-card-thumb');
      if (outfit.hasImage && account) {
        const img = el('img');
        img.alt = '';
        img.loading = 'lazy';
        img.addEventListener('error', () => img.remove());
        img.src = `${UI.NET}api/launcher/outfit-image/${encodeURIComponent(account.userId)}/${outfit.id}`;
        thumb.append(img);
      }
      use.addEventListener('click', () => wearOutfit(outfit));
      return add(el('div', 'item-card outfit-card'), add(use, thumb, el('span', 'item-card-name', outfit.name)), UI.moreMenu([
        [T('Rename'), async () => {
          const name = await UI.promptBox({ title: T('Rename Outfit'), label: T('Name'), value: outfit.name, max: 40, yes: T('Save') });
          if (name !== null && name.trim()) change(outfit, 'rename', { name: name.trim() });
        }],
        [T('Delete'), async () => {
          if (await UI.confirmBox({ title: T('Delete Outfit'), text: T('Delete “{0}”?', outfit.name), yes: T('Delete'), className: 'btn-primary' })) change(outfit, 'delete');
        }],
      ], T('Outfit options')));
    })));
  }

  function asBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function saveOutfit(have) {
    const name = await UI.promptBox({ title: T('Create New Outfit'), label: T('Name'), value: T('Outfit {0}', have + 1), max: 40, yes: T('Create') });
    if (name === null) return;
    await settle(); // the last change first
    const shots = await pictures().catch(() => null);
    const result = await ask(api.saveOutfit({ name: name.trim() || T('Outfit {0}', have + 1), image: shots ? await asBase64(shots.full) : '' }));
    feedback(result.ok ? T('Outfit saved.') : result.error, result.ok);
    if (result.ok && tab === 'outfits') show();
  }

  async function wearOutfit(outfit) {
    await settle();
    const result = await ask(api.outfitAction(outfit.id, 'wear', {}));
    if (!result.ok) { feedback(result.error); return; }
    avatar = lookOf(result.data);
    markType();
    await preview();
    say(T('Wearing “{0}”.', outfit.name), 'good');
    refreshPictures(true, false);
  }

  async function copyRoblox() {
    if (!account || !await UI.confirmBox({ title: T('Copy Roblox Avatar'), text: T('Replace your avatar with the one of {0} on Roblox?', account.name), yes: T('Copy'), className: 'btn-primary' })) return;
    say(T('Copying from Roblox…'));
    await settle();
    const result = await ask(api.copyAvatar());
    if (!result.ok) { say(result.error, 'error'); return; }
    avatar = lookOf(result.data);
    markType();
    await preview();
    show();
    say(T('Copied from Roblox.'), 'good');
    refreshPictures(true, false);
  }

  // --- whose avatar -----------------------------------------------------------------------------------

  // who: the signed-in account, or null for the guest look -> the server's answer, or null.
  function load(who) {
    account = who;
    avatar = null;
    tab = 'wearing';
    say(T('Loading your avatar…'));
    right.classList.toggle('hidden', !who);
    copy.classList.toggle('hidden', !who);
    types.classList.add('hidden');
    show();
    const mine = (loaded = (async () => {
      const got = await ask(who ? api.getAvatar() : api.guestAvatar());
      if (mine !== loaded) return null;
      if (!got.ok) { say(got.error, 'error'); panel.replaceChildren(); return null; }
      avatar = lookOf(got.data);
      types.classList.toggle('hidden', !who || !got.data.avatarType); // servers before 2.3.0 have R6 only
      markType();
      await preview();
      say(got.data.source === 'roblox-copy' ? T('Copied from the Roblox account with your name.') : '');
      show();
      return got.data;
    })());
    return mine;
  }

  async function pictures() {
    if (!avatar) return null;
    await preview();
    const [full, head] = await Promise.all([view.snapshot('full', 420), view.snapshot('head', 420)]);
    return { full, head };
  }

  // Straight from buying it: puts it on (unless it already is).
  async function wearBought(buying) {
    await loaded;
    if (!avatar || !account) return;
    if (buying.kind === 'bundle') { if (!packageWorn(buying.id)) await wearPackage(buying); }
    else if (!isWorn(buying.id)) await wearById(String(buying.id));
    show();
  }

  return { node, load, pictures, wearBought, show, activate: () => view.resize(), rotate: (step) => view.rotateBy(step) };
})();

definePage('avatar', {
  tab: null,
  show(root) {
    root.querySelectorAll('.need-account').forEach((old) => old.remove());
    if (!me) {
      const box = el('div');
      accountNeeded(box, T('Guests wear the guest look. Sign up to dress your own avatar.'));
      editor.node.append(box.firstChild);
    } else editor.show();
    editor.activate();
  },
});

// Your pictures go to the server when it has none (or the avatar changed):
// games' menus, other players' launchers and this window show them from there.
async function refreshPictures(upload, asGuest) {
  const shots = upload ? await editor.pictures().catch(() => null) : null;
  if (!shots) return;
  const send = async (shot, head) => ask(api.uploadAvatarImage(new Uint8Array(await shot.arrayBuffer()), Boolean(asGuest), head));
  const sent = await send(shots.full, false);
  if (!sent.ok) return;
  // Servers before 2.4.0 would take the head for the whole avatar.
  const later = sent.data && sent.data.soon;
  if (later !== undefined) await send(shots.head, true);
  if (!me || asGuest) return;
  const { userId } = me.account;
  const show = () => { if (me && me.account.userId === userId) UI.newAvatar(userId); };
  show();
  // The server is drawing a better one.
  clearTimeout(betterPicture);
  if (later) betterPicture = setTimeout(() => { show(); betterPicture = setTimeout(show, 15000); }, 11000);
}
let betterPicture = null;
