'use strict';

// The Avatar tab: a 3D preview (avatar3d.js) beside categories of items from
// the server's catalog (featured classics, or a search), body colors, and
// wearing items by ID. Every change shows at once and is saved to the
// server a moment later; the server checks it again (lib/launcherapi.js).
//
// Outfits: saved looks (with the picture drawn when saved); wearing one makes
// it the avatar again.
//
// Items must be owned to be worn (servers from 2026-11-19 on): tiles you don't
// own show their price, and clicking one offers to buy it (a body part buys
// its package). "Owned" shows only your inventory in a category.
//
//   const editor = AvatarEditor.create({ api, onSaved, onRobux })
//   editor.loadAccount()   editor.showGuest()   editor.activate()   editor.rotate(step)
//   editor.pictures()  -> { full: Blob, head: Blob } of what is shown

(function () {
  const $ = (id) => document.getElementById(id);
  const NET = 'launcher-net://server';

  const CATEGORIES = [
    { key: 'wearing', label: 'Wearing' },
    { key: 'colors', label: 'Body colors' },
    { key: 'outfits', label: 'Outfits' },
    { key: 'hats', label: 'Hats', gap: true },
    { key: 'hair', label: 'Hair' },
    { key: 'faces', label: 'Faces' },
    { key: 'heads', label: 'Heads' },
    { key: 'shirts', label: 'Shirts' },
    { key: 'pants', label: 'Pants' },
    { key: 'tshirts', label: 'T-Shirts' },
    { key: 'packages', label: 'Packages' },
    { key: 'gear', label: 'Gear' },
    { key: 'limiteds', label: 'Limiteds' },
    // Single parts out of packages, to mix (servers from 1.8.0 on).
    { key: 'torsos', label: 'Torsos', gap: true },
    { key: 'rightarms', label: 'Right arms' },
    { key: 'leftarms', label: 'Left arms' },
    { key: 'rightlegs', label: 'Right legs' },
    { key: 'leftlegs', label: 'Left legs' },
    { key: 'face', label: 'Face accessories', gap: true },
    { key: 'neck', label: 'Neck' },
    { key: 'shoulder', label: 'Shoulder' },
    { key: 'front', label: 'Front' },
    { key: 'back', label: 'Back' },
    { key: 'waist', label: 'Waist' },
  ];
  const SINGLE = new Set([2, 11, 12, 17, 18, 27, 28, 29, 30, 31]);
  const ACCESSORIES = new Set([8, 41, 42, 43, 44, 45, 46, 47]);
  const BODY_PARTS = new Set([27, 28, 29, 30, 31]);
  const GEAR = 19;
  const MAX_GEAR = 3;
  const WEARABLE = new Set([...SINGLE, ...ACCESSORIES, GEAR]);
  const PARTS = [
    ['all', 'Whole body'], ['HeadColor', 'Head'], ['TorsoColor', 'Torso'], ['LeftArmColor', 'Left arm'],
    ['RightArmColor', 'Right arm'], ['LeftLegColor', 'Left leg'], ['RightLegColor', 'Right leg'],
  ];

  function message(error) {
    return String(error && error.message ? error.message : error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function create({ api, onSaved, onRobux }) {
    const view = window.Avatar3D.create($('avatar-canvas'));
    let avatar = null; // { bodyColors, assets: [{ id, typeId, name }] }
    let mode = 'none'; // 'account' | 'guest'
    let category = 'wearing';
    let keyword = '';
    let nextCursor = null;
    let saveTimer = null;
    let saving = false;
    let pendingSave = false;
    let edits = 0; // changes made here, so a slow save's answer can't undo newer ones
    let colorPart = 'all';
    let ownedOnly = false;
    const bundles = new Map(); // bundle ID -> its body part items

    function setStatus(text, kind) {
      const node = $('avatar-status');
      node.textContent = text || '';
      node.className = `stage-status${kind ? ` ${kind}` : ''}`;
    }

    function setCatStatus(text, kind) {
      const node = $('cat-status');
      node.textContent = text || '';
      node.className = `status${kind ? ` ${kind}` : ''}`;
    }

    // --- preview and saving ----------------------------------------------------------

    function preview() {
      if (!avatar) return Promise.resolve();
      return view.show(avatar).catch((error) => setStatus(`Could not draw the avatar: ${message(error)}`, 'error'));
    }

    function changed() {
      edits++;
      preview();
      renderItems(false);
      if (mode !== 'account') return;
      setStatus('Saving…');
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { saveTimer = null; save(); }, 700);
    }

    async function save() {
      if (saving) { pendingSave = true; return; }
      saving = true;
      const sent = edits;
      const newer = () => edits !== sent || pendingSave || saveTimer;
      try {
        const result = await api.saveAvatar({ bodyColors: avatar.bodyColors, assets: avatar.assets.map((asset) => ({ id: asset.id })) });
        // Changed again while this was saving: the next save sends that.
        if (!newer()) {
          avatar = { bodyColors: result.bodyColors, assets: result.assets };
          setStatus('Saved', 'good');
          await preview();
          renderItems(false);
          if (onSaved) onSaved(true);
        }
      } catch (error) {
        setStatus(message(error), 'error');
        // The server kept the avatar it had (an item not owned, say): show that.
        try {
          const kept = await api.getAvatar();
          if (!newer()) {
            avatar = { bodyColors: kept.bodyColors, assets: kept.assets };
            await preview();
            renderItems(false);
          }
        } catch (ignored) { /* keep what is shown */ }
      } finally {
        saving = false;
        if (pendingSave) { pendingSave = false; save(); }
      }
    }

    // Waits for the last change to be saved (before outfits and copying).
    async function settle() {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
        save();
      }
      while (saving) await new Promise((resolve) => setTimeout(resolve, 100));
    }

    function isWorn(id) {
      return Boolean(avatar && avatar.assets.some((asset) => asset.id === String(id)));
    }

    function wear(item) {
      const id = String(item.id);
      if (isWorn(id)) {
        avatar.assets = avatar.assets.filter((asset) => asset.id !== id);
        changed();
        return;
      }
      let list = avatar.assets.slice();
      if (SINGLE.has(item.typeId)) {
        list = list.filter((asset) => asset.typeId !== item.typeId);
      } else if (item.typeId === 8) {
        const hats = list.filter((asset) => asset.typeId === 8);
        if (hats.length >= 3) list = list.filter((asset) => asset !== hats[0]);
      } else if (ACCESSORIES.has(item.typeId)) {
        list = list.filter((asset) => asset.typeId !== item.typeId);
      } else if (item.typeId === GEAR) {
        const gear = list.filter((asset) => asset.typeId === GEAR);
        if (gear.length >= MAX_GEAR) list = list.filter((asset) => asset !== gear[0]);
      }
      const accessories = list.filter((asset) => ACCESSORIES.has(asset.typeId));
      if (ACCESSORIES.has(item.typeId) && accessories.length >= 10) list = list.filter((asset) => asset !== accessories[0]);
      list.push({ id, typeId: item.typeId, name: item.name || '' });
      avatar.assets = list;
      changed();
    }

    async function bundleParts(id) {
      if (bundles.has(id)) return bundles.get(id);
      const data = await api.bundle(id);
      const parts = (data.items || []).filter((part) => BODY_PARTS.has(part.typeId) || part.typeId === 17);
      bundles.set(id, parts);
      return parts;
    }

    function packageWorn(id) {
      const parts = bundles.get(String(id));
      return Boolean(parts && parts.length && parts.every((part) => isWorn(part.id)));
    }

    async function wearPackage(bundle, tile) {
      if (tile) tile.classList.add('busy');
      try {
        const parts = await bundleParts(String(bundle.id));
        if (!parts.length) {
          setCatStatus(`"${bundle.name}" has no body parts this client can wear.`, 'error');
          return;
        }
        if (packageWorn(bundle.id)) {
          const ids = new Set(parts.map((part) => String(part.id)));
          avatar.assets = avatar.assets.filter((asset) => !ids.has(asset.id));
        } else {
          const kinds = new Set(parts.map((part) => part.typeId));
          avatar.assets = avatar.assets.filter((asset) => !kinds.has(asset.typeId))
            .concat(parts.map((part) => ({ id: String(part.id), typeId: part.typeId, name: part.name })));
        }
        changed();
      } catch (error) {
        setCatStatus(message(error), 'error');
      } finally {
        if (tile) tile.classList.remove('busy');
      }
    }

    // --- categories and items --------------------------------------------------------------

    function renderCategories() {
      const list = $('cat-list');
      list.textContent = '';
      for (const entry of CATEGORIES) {
        const link = el('button', `cat-link${entry.gap ? ' gap' : ''}${entry.key === category ? ' active' : ''}`, entry.label);
        link.dataset.category = entry.key;
        link.addEventListener('click', () => openCategory(entry.key));
        list.append(link);
      }
    }

    function thumbUrl(item) {
      return item.kind === 'bundle'
        ? `${NET}/bundle-thumbnail/image?bundleId=${encodeURIComponent(item.id)}&width=150&height=150`
        : `${NET}/asset-thumbnail/image?assetId=${encodeURIComponent(item.id)}&width=150&height=150`;
    }

    // What buying this tile means: the item, or the package a body part is from.
    function purchaseOf(item) {
      if (item.kind === 'bundle') return { kind: 'bundle', id: item.id, price: item.price, name: item.name };
      if (item.packageId) return { kind: 'bundle', id: item.packageId, price: item.packagePrice, name: item.packageName || 'its package' };
      return { kind: 'asset', id: item.id, price: item.price, name: item.name || `Item ${item.id}` };
    }

    function priceLabel(price) {
      if (price === null || price === undefined) return 'Off sale';
      return price === 0 ? 'Free' : `R$ ${Number(price).toLocaleString()}`;
    }

    async function buyThenWear(item, node) {
      const buying = purchaseOf(item);
      if (buying.price === null || buying.price === undefined) {
        setCatStatus(`"${buying.name}" is off sale.`, 'error');
        return;
      }
      const stock = item.limitedInfo;
      const limitedNote = item.limited && stock ? (stock.from === 'stock' ? ` (limited: ${stock.remaining} of ${stock.stock} left)` : ' (limited, from the cheapest seller)') : '';
      const question = buying.price === 0
        ? `Get "${buying.name}" for free?`
        : `Buy "${buying.name}" for R$ ${Number(buying.price).toLocaleString()}?${item.packageId ? ' (This part comes with it.)' : ''}${limitedNote}`;
      if (!window.confirm(question)) return;
      if (node) node.classList.add('busy');
      try {
        const result = await api.buy({ kind: buying.kind, id: buying.id, price: buying.price });
        for (const shown of shownItems) {
          if ((buying.kind === 'bundle' && (shown.id === buying.id || shown.packageId === buying.id)) || shown.id === buying.id) shown.owned = true;
        }
        item.owned = true;
        if (onRobux && Number.isFinite(result.balance)) onRobux(result.balance);
        setCatStatus(`You own "${buying.name}" now.`, 'good');
        if (item.kind === 'bundle') await wearPackage(item, node);
        else wear(item);
      } catch (error) {
        setCatStatus(message(error), 'error');
        renderItems(false);
      } finally {
        if (node) node.classList.remove('busy');
      }
    }

    function tile(item) {
      const node = el('button', 'item-tile');
      const worn = item.kind === 'bundle' ? packageWorn(item.id) : isWorn(item.id);
      node.classList.toggle('worn', worn);
      const img = el('img');
      img.alt = '';
      img.loading = 'lazy';
      img.src = thumbUrl(item);
      img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
      node.append(img, el('div', 'item-name', item.name || `Item ${item.id}`));
      if (item.limited) {
        const stock = item.limitedInfo;
        node.append(el('div', 'item-limited', stock && stock.from === 'stock' ? `Limited · ${stock.remaining} left` : 'Limited'));
      }
      node.title = item.name || '';
      // Only servers that sell items say "owned": older ones keep wearing free.
      const forSale = mode === 'account' && item.owned === false && !worn;
      if (forSale) {
        const buying = purchaseOf(item);
        node.classList.add('unowned');
        node.append(el('div', 'item-price', priceLabel(buying.price)));
        if (item.packageId) node.title = `${item.name || ''} (from ${buying.name})`;
      }
      node.addEventListener('click', () => {
        if (item.owned === false && !(item.kind === 'bundle' ? packageWorn(item.id) : isWorn(item.id)) && mode === 'account') return buyThenWear(item, node);
        return item.kind === 'bundle' ? wearPackage(item, node) : wear(item);
      });
      node.dataset.id = item.id;
      return node;
    }

    let shownItems = [];

    // --- outfits ----------------------------------------------------------------------------

    let outfitList = null; // [{ id, name, hasImage, ... }]
    let outfitMax = 30;
    let outfitBusy = false;
    let naming = null; // null | { mode: 'save' } | { mode: 'rename', outfit }: the name box is open

    async function loadOutfits() {
      setCatStatus('Loading your outfits…');
      try {
        const data = await api.outfits();
        outfitList = data.outfits || [];
        outfitMax = data.max || outfitMax;
        setCatStatus('');
      } catch (error) {
        setCatStatus(message(error), 'error');
        outfitList = outfitList || [];
      }
      if (category === 'outfits') renderOutfits();
    }

    function blobToBase64(blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    }

    async function saveOutfit(name) {
      if (outfitBusy || mode !== 'account') return;
      const suggested = `Outfit ${(outfitList ? outfitList.length : 0) + 1}`;
      outfitBusy = true;
      setCatStatus('Saving the outfit…');
      try {
        await settle(); // the last change first
        const shots = await pictures();
        const image = shots ? await blobToBase64(shots.full) : '';
        const data = await api.saveOutfit({ name: name.trim() || suggested, image });
        outfitList = data.outfits || [];
        setCatStatus(`Saved "${data.outfit ? data.outfit.name : name}".`, 'good');
      } catch (error) {
        setCatStatus(message(error), 'error');
      } finally {
        outfitBusy = false;
        if (category === 'outfits') renderOutfits();
      }
    }

    async function outfitAction(outfit, verb, newName) {
      if (outfitBusy) return;
      let body = {};
      if (verb === 'delete' && !window.confirm(`Delete the outfit "${outfit.name}"?`)) return;
      if (verb === 'rename') {
        if (!newName || !newName.trim()) return;
        body = { name: newName.trim() };
      }
      outfitBusy = true;
      setCatStatus(verb === 'wear' ? `Putting on "${outfit.name}"…` : '');
      try {
        if (verb === 'wear') await settle();
        const data = await api.outfitAction(outfit.id, verb, body);
        if (verb === 'wear') {
          avatar = { bodyColors: data.bodyColors, assets: data.assets };
          await preview();
          setStatus(`Wearing "${outfit.name}".`, 'good');
          setCatStatus('');
          if (onSaved) onSaved(true);
        } else {
          outfitList = data.outfits || [];
          setCatStatus(verb === 'delete' ? `Deleted "${outfit.name}".` : 'Renamed.', 'good');
        }
      } catch (error) {
        setCatStatus(message(error), 'error');
      } finally {
        outfitBusy = false;
        if (category === 'outfits') renderOutfits();
      }
    }

    function renderOutfits() {
      const grid = $('item-grid');
      $('color-pane').classList.add('hidden');
      grid.classList.remove('hidden');
      $('cat-more').classList.add('hidden');
      grid.textContent = '';
      if (naming) {
        const form = el('form', 'outfit-name-form');
        const input = el('input');
        input.maxLength = 40;
        input.spellcheck = false;
        input.value = naming.mode === 'rename' ? naming.outfit.name : `Outfit ${(outfitList ? outfitList.length : 0) + 1}`;
        const ok = el('button', 'primary small', naming.mode === 'rename' ? 'Rename' : 'Save outfit');
        const cancel = el('button', 'ghost small', 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', () => { naming = null; renderOutfits(); });
        form.append(el('span', 'outfit-name-label', naming.mode === 'rename' ? 'New name' : 'Name'), input, ok, cancel);
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          const was = naming;
          naming = null;
          if (was.mode === 'rename') outfitAction(was.outfit, 'rename', input.value);
          else saveOutfit(input.value.trim());
        });
        grid.append(form);
        setTimeout(() => { input.focus(); input.select(); }, 0);
      }
      const add = el('button', 'item-tile outfit-new');
      add.append(el('div', 'outfit-plus', '+'), el('div', 'item-name', 'Save what I\'m wearing'));
      add.disabled = !outfitList || outfitList.length >= outfitMax;
      add.title = add.disabled && outfitList ? `You have ${outfitMax} outfits: delete one first.` : 'Save your current look as an outfit';
      add.addEventListener('click', () => { naming = { mode: 'save' }; renderOutfits(); });
      grid.append(add);
      for (const outfit of outfitList || []) {
        const tile = el('div', 'item-tile outfit-tile');
        const main = el('button', 'outfit-main');
        main.title = `Wear "${outfit.name}"`;
        if (outfit.hasImage && me()) {
          const img = el('img');
          img.alt = '';
          img.loading = 'lazy';
          img.src = `${NET}/api/launcher/outfit-image/${encodeURIComponent(me().userId)}/${outfit.id}`;
          img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
          main.append(img);
        }
        main.append(el('div', 'item-name', outfit.name));
        main.addEventListener('click', () => outfitAction(outfit, 'wear'));
        const tools = el('div', 'outfit-tools');
        const rename = el('button', 'outfit-tool', 'Rename');
        rename.addEventListener('click', () => { naming = { mode: 'rename', outfit }; renderOutfits(); });
        const remove = el('button', 'outfit-tool', 'Delete');
        remove.addEventListener('click', () => outfitAction(outfit, 'delete'));
        tools.append(rename, remove);
        tile.append(main, tools);
        grid.append(tile);
      }
    }

    function renderItems(reset) {
      const grid = $('item-grid');
      if (category === 'colors') return renderColors();
      if (category === 'outfits') return renderOutfits();
      $('color-pane').classList.add('hidden');
      grid.classList.remove('hidden');
      if (category === 'wearing') {
        shownItems = (avatar ? avatar.assets : []).map((asset) => ({ id: asset.id, kind: 'asset', name: asset.name, typeId: asset.typeId }));
        reset = true;
      }
      const focusedId = document.activeElement && document.activeElement.closest && document.activeElement.closest('.item-tile')
        ? document.activeElement.dataset.id : null;
      if (reset) grid.textContent = '';
      grid.textContent = '';
      for (const item of shownItems) grid.append(tile(item));
      if (category === 'wearing' && shownItems.length === 0) grid.append(el('div', 'empty-note', 'Nothing worn yet. Pick a category on the left.'));
      if (focusedId) {
        const again = grid.querySelector(`.item-tile[data-id="${CSS.escape(focusedId)}"]`);
        if (again) again.focus({ preventScroll: true });
      }
      $('cat-more').classList.toggle('hidden', !nextCursor || category === 'wearing');
    }

    function renderColors() {
      $('item-grid').classList.add('hidden');
      $('color-pane').classList.remove('hidden');
      $('cat-more').classList.add('hidden');
      const pick = $('part-pick');
      pick.textContent = '';
      for (const [key, label] of PARTS) {
        const button = el('button', key === colorPart ? 'active' : '', label);
        button.addEventListener('click', () => { colorPart = key; renderColors(); });
        pick.append(button);
      }
      const palette = $('palette');
      palette.textContent = '';
      const current = avatar ? (colorPart === 'all' ? avatar.bodyColors.TorsoColor : avatar.bodyColors[colorPart]) : null;
      for (const [id, hex, name] of window.Avatar3D.BRICK_COLORS) {
        const swatch = el('button', `swatch${id === current ? ' current' : ''}`);
        swatch.style.background = hex;
        swatch.title = name;
        swatch.addEventListener('click', () => {
          if (!avatar) return;
          const keys = colorPart === 'all' ? PARTS.slice(1).map(([key]) => key) : [colorPart];
          for (const key of keys) avatar.bodyColors[key] = id;
          renderColors();
          changed();
        });
        palette.append(swatch);
      }
    }

    async function loadItems(append) {
      const asked = { category, keyword, cursor: append ? nextCursor : null };
      setCatStatus(keyword ? `Searching for "${keyword}"…` : 'Loading…');
      $('cat-more').disabled = true;
      try {
        const showOwned = ownedOnly && mode === 'account' && me() && !asked.keyword;
        const data = showOwned
          ? await api.inventory({ userId: me().userId, category: asked.category }).then((inv) => ({ items: inv.items.map((item) => Object.assign({ owned: true }, item)), nextCursor: null }))
          : await api.catalog(asked);
        if (asked.category !== category || asked.keyword !== keyword) return;
        shownItems = append ? shownItems.concat(data.items) : data.items;
        nextCursor = data.nextCursor || null;
        setCatStatus(shownItems.length ? '' : (keyword ? 'Nothing found.' : ownedOnly ? 'You don\'t own anything here yet.' : 'Nothing here right now.'));
        renderItems(!append);
      } catch (error) {
        if (asked.category === category) setCatStatus(message(error), 'error');
      } finally {
        $('cat-more').disabled = false;
      }
    }

    function openCategory(key, keepKeyword) {
      category = key;
      if (!keepKeyword) {
        keyword = '';
        $('cat-search').value = '';
      }
      nextCursor = null;
      shownItems = [];
      const entry = CATEGORIES.find((item) => item.key === key);
      $('cat-title').textContent = keyword ? `${entry.label}: "${keyword}"` : entry.label;
      document.querySelectorAll('.cat-link').forEach((link) => link.classList.toggle('active', link.dataset.category === key));
      $('cat-search-form').classList.toggle('hidden', key === 'wearing' || key === 'colors' || key === 'outfits');
      $('cat-owned').classList.toggle('hidden', mode !== 'account' || key === 'wearing' || key === 'colors' || key === 'outfits');
      setCatStatus('');
      if (key === 'outfits') {
        renderOutfits();
        loadOutfits();
      } else if (key === 'wearing' || key === 'colors') renderItems(true);
      else {
        $('item-grid').textContent = '';
        renderItems(true);
        loadItems(false);
      }
    }

    $('cat-search-form').addEventListener('submit', (event) => {
      event.preventDefault();
      keyword = $('cat-search').value.trim();
      openCategory(category, true);
    });
    $('cat-more').addEventListener('click', () => loadItems(true));
    $('cat-owned').addEventListener('click', () => {
      ownedOnly = !ownedOnly;
      $('cat-owned').classList.toggle('active', ownedOnly);
      $('cat-owned').setAttribute('aria-pressed', String(ownedOnly));
      openCategory(category, true);
    });

    $('by-id-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const id = $('by-id').value.trim();
      if (!/^\d{1,19}$/.test(id)) { setCatStatus('Item IDs are numbers, like 1365767.', 'error'); return; }
      if (mode !== 'account') return;
      setCatStatus('Looking it up…');
      try {
        const data = await api.item(id);
        if (!WEARABLE.has(data.typeId)) { setCatStatus(`"${data.name}" is not something this client can wear.`, 'error'); return; }
        if (!data.item) { setCatStatus(`"${data.name}" could not be read; it may be too new for this client.`, 'error'); }
        else setCatStatus(`${isWorn(id) ? 'Took off' : 'Wearing'} "${data.name}".`, 'good');
        wear({ id, typeId: data.typeId, name: data.name });
        $('by-id').value = '';
      } catch (error) {
        setCatStatus(message(error), 'error');
      }
    });

    let copyArmed = 0;
    $('avatar-copy').addEventListener('click', async () => {
      if (mode !== 'account') return;
      if (Date.now() - copyArmed > 4000) {
        copyArmed = Date.now();
        $('avatar-copy').textContent = 'Click again to replace your avatar';
        setTimeout(() => { $('avatar-copy').textContent = 'Copy my Roblox avatar'; }, 4000);
        return;
      }
      copyArmed = 0;
      $('avatar-copy').textContent = 'Copy my Roblox avatar';
      setStatus('Copying from Roblox…');
      try {
        await settle();
        const result = await api.copyAvatar();
        avatar = { bodyColors: result.bodyColors, assets: result.assets };
        await preview();
        renderItems(true);
        setStatus('Copied from Roblox and saved.', 'good');
        if (onSaved) onSaved(true);
      } catch (error) {
        setStatus(message(error), 'error');
      }
    });

    // --- turning the avatar -------------------------------------------------------------------

    const canvas = $('avatar-canvas');
    let drag = null;
    canvas.addEventListener('pointerdown', (event) => { drag = event.clientX; canvas.setPointerCapture(event.pointerId); });
    canvas.addEventListener('pointermove', (event) => {
      if (drag === null) return;
      view.rotateBy((event.clientX - drag) * 0.012);
      drag = event.clientX;
    });
    canvas.addEventListener('pointerup', () => { drag = null; });
    $('avatar-rotate-left').addEventListener('click', () => view.rotateBy(-0.6));
    $('avatar-rotate-right').addEventListener('click', () => view.rotateBy(0.6));

    // --- modes ----------------------------------------------------------------------------------

    let accountShown = null;
    const me = () => accountShown;

    async function loadAccount(account) {
      mode = 'account';
      accountShown = account || null;
      outfitList = null;
      $('avatar-guest').classList.add('hidden');
      $('avatar-editor').classList.remove('hidden');
      $('stage-name').textContent = account ? account.name : '';
      setStatus('Loading your avatar…');
      try {
        const data = await api.getAvatar();
        avatar = { bodyColors: data.bodyColors, assets: data.assets };
        await preview();
        setStatus(data.source === 'roblox-copy' ? 'Copied from the Roblox account with your name. Change anything you like.' : '');
        renderCategories();
        openCategory(category);
        return data;
      } catch (error) {
        setStatus(message(error), 'error');
        return null;
      }
    }

    async function showGuest(name) {
      mode = 'guest';
      $('avatar-editor').classList.add('hidden');
      $('avatar-guest').classList.remove('hidden');
      $('stage-name').textContent = name || 'Guest';
      setStatus('');
      try {
        const data = await api.guestAvatar();
        avatar = { bodyColors: data.bodyColors, assets: data.assets };
        await preview();
        return data;
      } catch (error) {
        setStatus(message(error), 'error');
        return null;
      }
    }

    function clear() {
      mode = 'none';
      avatar = null;
    }

    async function pictures() {
      if (!avatar) return null;
      await preview();
      const [full, head] = await Promise.all([view.snapshot('full', 420), view.snapshot('head', 150)]);
      return { full, head };
    }

    return {
      loadAccount,
      showGuest,
      clear,
      pictures,
      activate: () => view.resize(),
      rotate: (step) => view.rotateBy(step),
      hasAvatar: () => Boolean(avatar),
    };
  }

  window.AvatarEditor = { create };
}());
