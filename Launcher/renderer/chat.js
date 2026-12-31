'use strict';

// Chat with friends, one to one and in groups (the server's lib/chat.js
// through /api/launcher/chat). It is docked at the bottom right, over every
// page: a tab that opens the list, and a window for each open chat beside it.
// The list is read every 8 s while it or a window is open, a window's chat
// every 2.5 s; otherwise app.js asks for the unread counts, and the main
// process shows the notifications. What is open is remembered per account.

const CHAT_LIST_MS = 8000;
const CHAT_OPEN_MS = 2500;
const CHAT_TYPING_MS = 3000;
const CHAT_RUN_MS = 5 * 60 * 1000; // lines closer than this from one sender share a name and picture
const CHAT_WINDOW = 270; // a window's width with its gap (views.css)

const chatDock = (() => {
  const root = $('chat-dock');
  const windows = []; // the newest first: it sits beside the list
  let owner = null; // the account whose chats these are
  let convos = [];
  let loaded = false;
  let listError = '';
  let maxText = 200;
  let listOpen = false;

  // --- the list ----------------------------------------------------------------------

  const tabCount = el('span', 'menu-count hidden');
  tabCount.id = 'nav-chat'; // core.js showCounts
  const tab = add(el('button', 'dock-title'), icon('chat'), el('span', null, T('Chat')), tabCount);
  tab.type = 'button';
  tab.addEventListener('click', () => showList(!listOpen));
  const find = UI.input({ max: 30, placeholder: T('Search friends'), autocomplete: 'off', label: T('Search friends') });
  find.addEventListener('input', () => drawList());
  const listBox = el('div', 'chat-list');
  const list = add(el('section', 'dock-panel dock-list closed'),
    add(el('header', 'dock-head'), tab, iconButton('pencil', T('New Chat'), 'dock-button', () => pick())),
    add(el('div', 'dock-find'), icon('search'), find), listBox);
  list.setAttribute('aria-label', T('Chat'));
  root.append(list);

  function showList(open, focus = true) {
    listOpen = open;
    list.classList.toggle('closed', !open);
    tab.setAttribute('aria-expanded', String(open));
    remember();
    fit();
    if (!open) return;
    drawList();
    loadList();
    if (focus) find.focus();
  }

  let askedLists = 0; // an answer that comes in after a newer one's is old
  let shownList = 0;
  async function loadList() {
    const mine = owner;
    if (!mine) return;
    const number = ++askedLists;
    const got = await ask(api.talk('GET', 'chat'));
    if (owner !== mine || number < shownList) return;
    shownList = number;
    listError = got.ok ? '' : got.error;
    if (got.ok) {
      loaded = true;
      convos = got.data.conversations || [];
      maxText = got.data.maxText || 200;
      if (got.data.counts) showCounts(got.data.counts);
      for (const win of windows) {
        const now = convos.find((c) => c.id === win.id);
        if (now && win.closed) { win.convo = now; drawHead(win); }
      }
    }
    drawList();
  }

  // Your chats, every friend among them; with a name typed, only those with it.
  function drawList() {
    if (!listOpen) return;
    const q = find.value.trim().toLowerCase();
    const has = (name) => name.toLowerCase().includes(q);
    const shown = convos.filter((c) => !q || has(c.title) || c.members.some((m) => !m.self && has(m.name)));
    drawPart(listBox, [q, loaded, listError, shown.map((c) => [c.id, c.title, c.unread, c.last, c.members.map((m) => [m.presence, UI.presenceWord(m)])]), windows.map((w) => w.id)], (box) => {
      for (const convo of shown) {
        const last = convo.last ? (convo.last.mine ? `${T('You:')} ` : convo.type === 'group' ? `${convo.last.name}: ` : '') + convo.last.text : convo.type === 'group' ? T('No messages yet') : UI.presenceWord(partner(convo));
        const row = chatRow(partner(convo), convo.title, last, () => open(convo.id));
        row.classList.toggle('unread', Boolean(convo.unread));
        if (windows.some((win) => win.id === convo.id)) row.setAttribute('aria-current', 'true');
        row.append(add(el('span', 'chat-item-side'), convo.last ? el('time', null, dayShort(convo.last.at)) : null, convo.unread ? el('span', 'menu-count', convo.unread) : null));
        box.append(row);
      }
      if (!box.firstChild) box.append(el('p', 'chat-none', listError || (!loaded ? T('Loading…') : q ? T('Nobody by that name.') : T('Add friends to chat with them.'))));
    });
  }
  function chatRow(person, title, line, onClick) {
    const row = add(el('button', 'chat-item'), UI.personPicture(person), add(el('span', 'chat-item-words'), el('b', null, title), el('span', null, line)));
    row.type = 'button';
    row.addEventListener('click', onClick);
    return row;
  }
  const partner = (convo) => convo.members.find((m) => !m.self) || convo.members[0];
  const sameDay = (one, two) => new Date(one).toDateString() === new Date(two).toDateString();
  const clock = (iso) => new Date(iso).toLocaleTimeString(Lang.locale, { hour: 'numeric', minute: '2-digit' });
  const dayShort = (iso) => (sameDay(iso, Date.now()) ? clock(iso) : new Date(iso).toLocaleDateString(Lang.locale, { month: 'short', day: 'numeric' }));

  // --- a chat's window ----------------------------------------------------------------

  // Opens a chat (or brings its window back), beside the list.
  async function open(id, { focus = true, closed = false } = {}) {
    const there = windows.find((win) => win.id === id);
    if (there) {
      if (there.closed) fold(there, false);
      if (focus && there.input) there.input.focus();
      return;
    }
    const mine = owner;
    const win = { id, convo: convos.find((c) => c.id === id) || null, shown: [], lastSeq: 0, oldest: 0, hasOlder: false, closed, input: null };
    win.head = el('header', 'dock-head');
    win.box = add(el('div', 'chat-messages'), UI.loadingState());
    win.typing = el('div', 'chat-typing');
    win.foot = el('div', 'dock-foot');
    win.node = add(el('section', `dock-panel dock-window${closed ? ' closed' : ''}`), win.head, win.box, win.typing, win.foot);
    windows.unshift(win);
    list.before(win.node);
    fit();
    drawHead(win);
    const got = await ask(api.talk('GET', `chat/${id}`));
    if (owner !== mine || !windows.includes(win)) return;
    if (!got.ok) { shut(win); if (focus) feedback(got.error); return; }
    win.shown = got.data.messages || [];
    win.lastSeq = win.shown.length ? win.shown[win.shown.length - 1].seq : 0;
    win.oldest = win.shown.length ? win.shown[0].seq : 0;
    win.hasOlder = win.shown.length >= 50;
    win.convo = got.data.conversation;
    drawHead(win);
    drawFoot(win);
    drawMessages(win, true);
    showTyping(win, got.data.typing);
    markRead(win);
    drawList();
    if (focus && win.input) win.input.focus();
  }

  function shut(win) {
    const at = windows.indexOf(win);
    if (at < 0) return;
    windows.splice(at, 1);
    win.node.remove();
    remember();
    drawList();
  }

  // Down to its title at the bottom edge, and back up.
  function fold(win, closed) {
    win.closed = closed;
    win.node.classList.toggle('closed', closed);
    remember();
    drawHead(win);
    if (closed) return;
    win.box.scrollTop = win.box.scrollHeight;
    refresh(win);
    if (win.input) win.input.focus();
  }

  // As many windows as fit beside the list; the ones opened first close.
  function fit() {
    const room = window.innerWidth - $('left-col').offsetWidth - list.offsetWidth - 36;
    const most = Math.max(1, Math.floor(room / CHAT_WINDOW));
    while (windows.length > most) { const last = windows.pop(); last.node.remove(); }
    remember();
  }
  window.addEventListener('resize', () => { if (owner) fit(); });

  function drawHead(win) {
    const { convo } = win;
    if (!convo) { win.head.replaceChildren(el('span', 'dock-title', '…')); return; }
    const facts = JSON.stringify([win.closed, convo.title, convo.unread, convo.isOwner, convo.members.map((m) => [m.userId, m.name, m.presence])]);
    if (win.headFacts === facts) return;
    win.headFacts = facts;
    const group = convo.type === 'group';
    const other = partner(convo);
    const state = group ? plural(convo.members.length, 'person', 'people') : UI.presenceOf(other) === 'offline' ? '' : UI.presenceWord(other);
    const title = add(el('button', 'dock-title'), UI.personPicture(other), add(el('span', 'dock-words'), el('b', null, convo.title), state ? el('span', null, state) : null),
      win.closed && convo.unread ? el('span', 'menu-count', convo.unread) : null);
    title.type = 'button';
    title.title = win.closed ? T('Open') : T('Minimize');
    title.setAttribute('aria-expanded', String(!win.closed));
    title.addEventListener('click', () => fold(win, !win.closed));
    const gear = iconButton('cog', T('Options'), 'dock-button');
    const others = convo.members.filter((m) => !m.self);
    const profile = (m) => [group ? m.name : T('View Profile'), ['profile', { id: String(m.userId) }]];
    const menu = () => (!group ? [profile(other)] : [...others.map(profile), [T('Add Friends'), () => pick(win), 'menu-line'], [T('Rename'), () => rename(win)],
      ...(convo.isOwner ? others.map((m) => [T('Remove {0}', m.name), () => removeMember(win, m)]) : []), [T('Leave'), () => leaveGroup(win)]]);
    win.head.classList.toggle('new', Boolean(win.closed && convo.unread));
    win.head.replaceChildren(title, ...(win.closed ? [] : [add(el('div', 'more-menu'), gear, UI.popover(gear, (box) => UI.menuRows(box, menu()), 'menu-list'))]),
      iconButton('close', T('Close'), 'dock-button', () => shut(win)));
  }

  // The box to type in, or why there is none; what is being typed stays.
  function drawFoot(win) {
    const { convo } = win;
    if (!convo.canSend) {
      win.input = null;
      win.foot.replaceChildren(el('p', 'chat-closed', convo.reason || ''));
      return;
    }
    if (win.input) return;
    const input = UI.input({ max: maxText, placeholder: T('Send a message'), autocomplete: 'off', label: T('Message {0}', convo.title) });
    const form = add(el('form', 'chat-form'), input);
    let typed = 0;
    let sending = false;
    input.addEventListener('input', () => {
      if (!input.value.trim() || Date.now() - typed < CHAT_TYPING_MS) return;
      typed = Date.now();
      api.talk('POST', `chat/${win.id}/typing`, { on: true }).catch(() => {});
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text || sending) return;
      sending = true;
      const result = await ask(api.talk('POST', `chat/${win.id}/send`, { text }));
      sending = false;
      if (!result.ok) { feedback(result.error); return; }
      if (input.value.trim() === text) input.value = '';
      typed = 0;
      const { message } = result.data;
      if (message && message.seq > win.lastSeq) {
        win.shown.push(message);
        win.lastSeq = message.seq;
        drawMessages(win, true);
      }
      loadList();
    });
    win.input = input;
    win.foot.replaceChildren(form);
  }

  function drawMessages(win, stick) {
    const { box, shown } = win;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    const nodes = [];
    if (win.hasOlder) nodes.push(button(T('Older messages'), 'btn-secondary btn-xs chat-older', () => older(win)));
    if (!shown.length) nodes.push(el('p', 'chat-none', T('Say hi!')));
    shown.forEach((m, i) => {
      const before = shown[i - 1];
      const newDay = !before || !sameDay(before.at, m.at);
      if (newDay) nodes.push(el('p', 'chat-day', `${sameDay(m.at, Date.now()) ? T('Today') : new Date(m.at).toLocaleDateString(Lang.locale, { month: 'short', day: 'numeric' })} | ${clock(m.at)}`));
      const run = !newDay && before.from === m.from && new Date(m.at) - new Date(before.at) < CHAT_RUN_MS;
      const row = el('div', `chat-msg ${m.mine ? 'mine' : 'theirs'}${run ? ' run' : ''}`);
      if (!m.mine) row.append(run ? el('span', 'chat-msg-gap') : UI.avatarPicture(m.from, m.name));
      const bubble = el('span', 'chat-msg-text', m.text);
      bubble.title = UI.whenText(m.at, true);
      nodes.push(add(row, add(el('div', 'chat-msg-words'), !run && !m.mine && win.convo.type === 'group' ? el('span', 'chat-msg-name', m.name) : null, bubble)));
    });
    box.replaceChildren(...nodes);
    if (stick || near) box.scrollTop = box.scrollHeight;
  }
  function showTyping(win, names) {
    const who = Array.isArray(names) ? names : [];
    win.typing.textContent = !who.length ? '' : who.length === 1 ? T('{0} is typing…', who[0]) : T('{0} are typing…', who.join(', '));
  }

  async function markRead(win) {
    if (!win.convo || !win.convo.unread || win.closed || document.hidden) return;
    win.convo.unread = 0;
    await ask(api.talk('POST', `chat/${win.id}/read`, {}));
    loadList();
  }

  async function refresh(win) {
    if (!win.convo || win.closed || win.asking) return;
    win.asking = true;
    const got = await ask(api.talk('GET', `chat/${win.id}?after=${win.lastSeq}`));
    win.asking = false;
    if (!windows.includes(win)) return;
    if (!got.ok) { if (/no such chat/i.test(got.error)) { shut(win); loadList(); } return; }
    const could = win.convo.canSend;
    win.convo = got.data.conversation;
    drawHead(win);
    if (could !== win.convo.canSend) drawFoot(win);
    const fresh = (got.data.messages || []).filter((m) => m.seq > win.lastSeq);
    if (fresh.length) {
      win.shown = win.shown.concat(fresh);
      win.lastSeq = fresh[fresh.length - 1].seq;
      drawMessages(win, false);
    }
    showTyping(win, got.data.typing);
    markRead(win);
  }
  async function older(win) {
    const got = await ask(api.talk('GET', `chat/${win.id}?before=${win.oldest}`));
    if (!windows.includes(win)) return;
    if (!got.ok) { feedback(got.error); return; }
    const more = got.data.messages || [];
    win.hasOlder = more.length >= 50;
    if (more.length) { win.shown = more.concat(win.shown); win.oldest = more[0].seq; }
    const below = win.box.scrollHeight - win.box.scrollTop;
    drawMessages(win, false);
    win.box.scrollTop = win.box.scrollHeight - below;
  }

  // --- groups, and picking friends -----------------------------------------------------

  async function change(win, verb, body) {
    const result = await ask(api.talk('POST', `chat/${win.id}/${verb}`, body));
    if (!result.ok) { feedback(result.error); return false; }
    loadList();
    return true;
  }
  async function rename(win) {
    const title = await UI.promptBox({ title: T('Rename Group'), label: T('Name'), value: win.convo.customTitle || '', max: 50, yes: T('Save') });
    if (title !== null && await change(win, 'rename', { title })) refresh(win);
  }
  async function removeMember(win, member) {
    if (!await UI.confirmBox({ title: T('Remove from Group'), text: T('Remove {0} from this group?', member.name), yes: T('Remove'), className: 'btn-primary' })) return;
    if (await change(win, 'remove', { userId: member.userId })) refresh(win);
  }
  async function leaveGroup(win) {
    if (!await UI.confirmBox({ title: T('Leave Group'), text: T('Leave “{0}”?', win.convo.title), yes: T('Leave'), className: 'btn-primary' })) return;
    if (await change(win, 'leave', {})) shut(win);
  }

  // A new chat (one friend, or a group when more are picked), or more friends for a group's window.
  async function pick(win) {
    const chosen = new Set();
    const grid = add(el('div', 'picker-grid'), UI.loadingState());
    const name = UI.input({ max: 50 });
    const nameField = add(el('div', 'hidden'), UI.field(T('Group name'), name));
    const start = button(win ? T('Add') : T('Chat'), 'btn-primary', async () => {
      const userIds = [...chosen];
      if (!userIds.length) { feedback(T('Pick a friend first.')); return; }
      if (!win && userIds.length === 1) { UI.closeDialog(); startWith(userIds[0]); return; }
      const result = await ask(win ? api.talk('POST', `chat/${win.id}/add`, { userIds }) : api.talk('POST', 'chat/group', { userIds, title: name.value }));
      if (!result.ok) { feedback(result.error); return; }
      UI.closeDialog();
      if (result.data.rejected && result.data.rejected.length) feedback(T('Couldn’t add {0}.', result.data.rejected.join(', ')));
      await loadList();
      if (win) refresh(win); else open(result.data.conversation.id);
    });
    const box = UI.openDialog({ title: win ? T('Add Friends') : T('New Chat'), body: add(el('div', 'chat-picker form'), nameField, grid), buttons: [start, button(T('Cancel'), 'btn-secondary', UI.closeDialog)] });
    const got = await ask(api.friends());
    if (!box.open()) return;
    const inIt = new Set(win ? win.convo.members.map((m) => m.userId) : []);
    const friends = (got.data.friends || []).filter((friend) => !inIt.has(friend.userId));
    if (!friends.length) { grid.replaceChildren(el('p', 'chat-none', !got.ok ? got.error : win ? T('All your friends are in it already.') : T('No friends yet.'))); return; }
    grid.replaceChildren(...friends.map((friend) => {
      const chip = el('button', 'picker-friend');
      chip.type = 'button';
      chip.setAttribute('aria-pressed', 'false');
      chip.addEventListener('click', () => {
        if (chosen.has(friend.userId)) chosen.delete(friend.userId); else chosen.add(friend.userId);
        chip.setAttribute('aria-pressed', String(chosen.has(friend.userId)));
        nameField.classList.toggle('hidden', Boolean(win) || chosen.size < 2);
      });
      return add(chip, UI.personPicture(friend), el('span', null, friend.name));
    }));
  }
  async function startWith(userId) {
    if (!owner) return;
    const result = await ask(api.talk('POST', 'chat/start', { userId: Number(userId) }));
    if (!result.ok) { feedback(result.error); return; }
    find.value = '';
    await loadList();
    open(result.data.conversation.id);
  }

  // --- whose it is, and keeping it current ------------------------------------------------

  const key = () => `chatDock:${owner}`;
  let restoring = false;
  function remember() {
    if (owner && !restoring) storage(key(), JSON.stringify({ open: listOpen, windows: windows.map((win) => [win.id, win.closed]) }));
  }

  // core.js, whenever who is signed in may have changed.
  function identity() {
    const next = me && !me.offline ? me.account.userId : null;
    root.classList.toggle('hidden', next === null);
    if (next === owner) return;
    owner = next;
    while (windows.length) windows.pop().node.remove();
    convos = [];
    loaded = false;
    find.value = '';
    listBox.about = null;
    if (owner === null) return;
    let saved = {};
    try { saved = JSON.parse(storage(key()) || '{}') || {}; } catch (error) { saved = {}; }
    restoring = true;
    showList(Boolean(saved.open), false);
    for (const [id, closed] of (Array.isArray(saved.windows) ? saved.windows : []).slice().reverse()) if (Number(id) > 0) open(Number(id), { focus: false, closed: Boolean(closed) });
    restoring = false;
    remember();
  }

  const awake = () => owner && screen === 'shell' && !document.hidden && !document.body.classList.contains('in-game');
  setInterval(() => { if (awake() && (listOpen || windows.length)) loadList(); }, CHAT_LIST_MS);
  setInterval(() => { if (awake()) windows.forEach(refresh); }, CHAT_OPEN_MS);

  // A friend more or less: the list and the open windows show it at once.
  const friendsChanged = () => { if (listOpen || windows.length) loadList(); };

  return { root, identity, open, startWith, friendsChanged, openList: () => { if (owner) showList(true); } };
})();
