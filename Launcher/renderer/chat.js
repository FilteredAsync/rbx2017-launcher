'use strict';

// Chat with friends, one to one and in groups (the server's lib/chat.js
// through /api/launcher/chat). While the page shows, the list is read every
// 8 s and an open chat every 2.5 s; otherwise app.js asks for the unread
// counts, and the main process shows the notifications.

const CHAT_LIST_MS = 8000;
const CHAT_OPEN_MS = 2500;
const CHAT_TYPING_MS = 3000;
const CHAT_RUN_MS = 5 * 60 * 1000; // lines closer than this from one sender share a name and picture

definePage('chat', {
  tab: null,
  needsAccount: 'Sign up to chat with your friends.',
  convos: [],
  open: null, // { id, convo, lastSeq, oldest, hasOlder }
  shown: [], // the open chat's messages, oldest first
  timers: [],

  async show(root, params) {
    const at = visit;
    this.listBox = el('div', 'chat-list');
    this.main = el('section', 'chat-main section-content');
    this.box = null;
    this.shown = [];
    this.open = null;
    root.replaceChildren(add(el('div', 'chat-page'),
      add(el('aside', 'chat-side section-content'), add(el('div', 'chat-side-head'), el('h1', null, 'Chat'), iconButton('chat', 'New Chat', 'more-button', () => this.pick('one')), iconButton('groups', 'New Group', 'more-button', () => this.pick('group'))), this.listBox), this.main));
    this.main.append(UI.loadingState());
    await this.loadList();
    if (at !== visit) return;
    this.timers = [setInterval(() => { if (!document.hidden) this.loadList(); }, CHAT_LIST_MS), setInterval(() => this.poll(), CHAT_OPEN_MS)];
    if (params.with) this.startWith(params.with);
    else if (params.id) this.openChat(params.id);
    else this.empty();
  },
  leave() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.open = null;
  },

  empty() {
    this.open = null;
    this.main.replaceChildren(add(el('div', 'chat-empty'), el('p', null, this.convos.length ? 'Pick a chat.' : 'Start a chat with a friend.'), button('New Chat', 'btn-primary btn-sm', () => this.pick('one'))));
    this.renderList();
  },

  async loadList() {
    const at = visit;
    const got = await ask(api.talk('GET', 'chat'));
    if (at !== visit) return;
    if (!got.ok) {
      this.listError = got.error;
      if (!this.convos.length) this.renderList();
      return;
    }
    this.listError = '';
    this.convos = got.data.conversations || [];
    this.maxText = got.data.maxText || 200;
    this.renderList();
    if (got.data.counts) showCounts(got.data.counts);
  },
  renderList() {
    drawPart(this.listBox, [this.convos.map((c) => [c.id, c.title, c.unread, c.last, c.members.map((m) => m.presence)]), this.open && this.open.id, this.listError], (list) => {
      if (!this.convos.length) { list.append(el('p', 'chat-none', this.listError || 'No chats yet.')); return; }
      for (const convo of this.convos) {
        const other = convo.members.find((m) => !m.self) || convo.members[0];
        const item = el('button', `chat-item${convo.unread ? ' unread' : ''}`);
        item.type = 'button';
        item.addEventListener('click', () => this.openChat(convo.id));
        if (this.open && this.open.id === convo.id) item.setAttribute('aria-current', 'true');
        const last = convo.last ? `${convo.last.mine ? 'You: ' : convo.type === 'group' ? `${convo.last.name}: ` : ''}${convo.last.text}` : 'No messages yet';
        list.append(add(item, UI.personPicture(other), add(el('span', 'chat-item-words'), el('b', null, convo.title), el('span', null, last)), convo.unread ? el('span', 'menu-count', convo.unread) : null));
      }
    });
  },

  async openChat(id) {
    const at = visit;
    const got = await ask(api.talk('GET', `chat/${id}`));
    if (at !== visit) return;
    if (!got.ok) { feedback(got.error); if (!this.open) this.empty(); return; }
    this.shown = got.data.messages || [];
    this.open = { id, convo: got.data.conversation, lastSeq: this.shown.length ? this.shown[this.shown.length - 1].seq : 0, oldest: this.shown.length ? this.shown[0].seq : 0, hasOlder: this.shown.length >= 50 };
    setParams({ id });
    this.render();
    this.typing(got.data.typing);
    this.markRead();
    this.renderList();
  },
  async markRead() {
    if (!this.open || !this.open.convo.unread) return;
    this.open.convo.unread = 0;
    await ask(api.talk('POST', `chat/${this.open.id}/read`, {}));
    if (this.timers.length) this.loadList();
  },

  render() {
    const { convo } = this.open;
    const members = add(el('div', 'chat-members'), ...convo.members.map((m) => a(['profile', { id: String(m.userId) }], `p-${m.presence || 'offline'}`, m.self ? 'You' : m.name)));
    const head = add(el('div', 'chat-head'), add(el('div', 'chat-title'), el('h2', null, convo.title), members));
    if (convo.type === 'group') {
      const others = convo.members.filter((m) => !m.self);
      head.append(UI.moreMenu([['Add Friends', () => this.pick('add')], ['Rename', () => this.rename()],
        ...(convo.isOwner ? others.map((m) => [`Remove ${m.name}`, () => this.removeMember(m)]) : []), ['Leave', () => this.leaveGroup()]], 'Group options'));
    }
    this.box = el('div', 'chat-messages');
    this.typingLine = el('div', 'chat-typing');
    this.main.replaceChildren(head, this.box, this.typingLine, convo.canSend ? this.composer() : el('p', 'chat-closed', convo.reason || ''));
    this.renderMessages(true);
    const input = this.main.querySelector('.chat-form input');
    if (input && !UI.dialogOpen()) input.focus();
  },
  composer() {
    const { id } = this.open;
    const input = UI.input({ max: this.maxText || 200, placeholder: 'Send a message', autocomplete: 'off', label: 'Send a message' });
    const form = add(el('form', 'chat-form'), input, el('button', 'btn btn-primary btn-sm', 'Send'));
    let typed = 0;
    let sending = false;
    input.addEventListener('input', () => {
      if (!input.value.trim() || Date.now() - typed < CHAT_TYPING_MS) return;
      typed = Date.now();
      api.talk('POST', `chat/${id}/typing`, { on: true }).catch(() => {});
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text || sending) return;
      sending = true;
      const result = await ask(api.talk('POST', `chat/${id}/send`, { text }));
      sending = false;
      if (!result.ok) { feedback(result.error); return; }
      input.value = '';
      typed = 0;
      if (this.open && this.open.id === id && result.data.message && result.data.message.seq > this.open.lastSeq) {
        this.shown.push(result.data.message);
        this.open.lastSeq = result.data.message.seq;
        this.renderMessages(true);
      }
      if (showing('chat')) { this.loadList(); input.focus(); }
    });
    return form;
  },

  renderMessages(stick) {
    const { box, shown } = this;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    const nodes = [];
    if (this.open.hasOlder) nodes.push(button('Older messages', 'btn-secondary btn-xs chat-older', () => this.older()));
    if (!shown.length) nodes.push(el('p', 'chat-none', 'Say hi!'));
    shown.forEach((m, i) => {
      const before = shown[i - 1];
      const day = new Date(m.at).toDateString();
      const newDay = !before || new Date(before.at).toDateString() !== day;
      if (newDay) nodes.push(el('p', 'chat-day', day === new Date().toDateString() ? 'Today' : new Date(m.at).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })));
      const run = !newDay && before.from === m.from && new Date(m.at) - new Date(before.at) < CHAT_RUN_MS;
      const row = el('div', `chat-msg ${m.mine ? 'mine' : 'theirs'}${run ? ' run' : ''}`);
      if (!m.mine) row.append(run ? el('span', 'chat-msg-gap') : UI.avatarPicture(m.from, m.name));
      const bubble = el('span', 'chat-msg-text', m.text);
      bubble.title = UI.whenText(m.at, true);
      nodes.push(add(row, add(el('div', 'chat-msg-words'), !run && !m.mine && this.open.convo.type === 'group' ? el('span', 'chat-msg-name', m.name) : null, bubble)));
    });
    box.replaceChildren(...nodes);
    if (stick || near) box.scrollTop = box.scrollHeight;
  },
  typing(names) {
    const list = Array.isArray(names) ? names : [];
    this.typingLine.textContent = list.length ? `${list.join(', ')} ${list.length === 1 ? 'is' : 'are'} typing…` : '';
  },

  async poll() {
    if (!this.open || document.hidden) return;
    const { id } = this.open;
    const got = await ask(api.talk('GET', `chat/${id}?after=${this.open.lastSeq}`));
    if (!this.open || this.open.id !== id) return;
    if (!got.ok) { if (/no such chat/i.test(got.error)) { this.empty(); this.loadList(); } return; }
    const now = got.data.conversation;
    const facts = (c) => JSON.stringify([c.canSend, c.title, c.members.map((m) => [m.userId, m.presence])]);
    const changed = facts(this.open.convo) !== facts(now);
    this.open.convo = now;
    const fresh = (got.data.messages || []).filter((m) => m.seq > this.open.lastSeq);
    if (fresh.length) {
      this.shown = this.shown.concat(fresh);
      this.open.lastSeq = fresh[fresh.length - 1].seq;
    }
    if (changed) {
      const typed = this.main.querySelector('.chat-form input');
      const text = typed ? typed.value : '';
      this.render();
      const input = this.main.querySelector('.chat-form input');
      if (input) input.value = text;
    } else if (fresh.length) this.renderMessages(false);
    this.typing(got.data.typing);
    if (fresh.length) { this.open.convo.unread = this.open.convo.unread || 1; this.markRead(); }
  },
  async older() {
    const { id } = this.open;
    const got = await ask(api.talk('GET', `chat/${id}?before=${this.open.oldest}`));
    if (!this.open || this.open.id !== id) return;
    if (!got.ok) { feedback(got.error); return; }
    const older = got.data.messages || [];
    this.open.hasOlder = older.length >= 50;
    if (older.length) { this.shown = older.concat(this.shown); this.open.oldest = older[0].seq; }
    const below = this.box.scrollHeight - this.box.scrollTop;
    this.renderMessages(false);
    this.box.scrollTop = this.box.scrollHeight - below;
  },

  // Changes to a group: its answer has the conversation as it is now.
  async change(verb, body) {
    const result = await ask(api.talk('POST', `chat/${this.open.id}/${verb}`, body));
    if (!result.ok) { feedback(result.error); return false; }
    this.loadList();
    return true;
  },
  async rename() {
    const title = await UI.promptBox({ title: 'Rename Group', label: 'Name', value: this.open.convo.customTitle || '', max: 50, yes: 'Save' });
    if (title !== null && this.open && await this.change('rename', { title })) this.poll();
  },
  async removeMember(member) {
    if (!await UI.confirmBox({ title: 'Remove from Group', text: `Remove ${member.name} from this group?`, yes: 'Remove', className: 'btn-primary' })) return;
    if (this.open && await this.change('remove', { userId: member.userId })) this.poll();
  },
  async leaveGroup() {
    if (!await UI.confirmBox({ title: 'Leave Group', text: `Leave “${this.open.convo.title}”?`, yes: 'Leave', className: 'btn-primary' })) return;
    if (this.open && await this.change('leave', {})) { setParams({}); this.empty(); }
  },

  // Picking friends: a new chat (one), a new group, or more for the open group.
  async pick(kind) {
    const name = kind === 'group' ? UI.input({ max: 50 }) : null;
    const grid = add(el('div', 'picker-grid'), UI.loadingState());
    const chosen = new Set();
    const group = this.open && this.open.id;
    const buttons = [button('Cancel', 'btn-secondary', UI.closeDialog)];
    if (kind !== 'one') {
      buttons.unshift(button(kind === 'group' ? 'Start' : 'Add', 'btn-primary', async () => {
        const userIds = [...chosen];
        if (!userIds.length) { feedback('Pick at least one friend.'); return; }
        const result = await ask(kind === 'group' ? api.talk('POST', 'chat/group', { userIds, title: name.value }) : api.talk('POST', `chat/${group}/add`, { userIds }));
        if (!result.ok) { feedback(result.error); return; }
        UI.closeDialog();
        if (result.data.rejected && result.data.rejected.length) feedback(`Couldn’t add ${result.data.rejected.join(', ')}.`);
        await this.loadList();
        this.openChat(kind === 'group' ? result.data.conversation.id : group);
      }));
    }
    const box = UI.openDialog({ title: { one: 'New Chat', group: 'New Group', add: 'Add Friends' }[kind], body: add(el('div', 'chat-picker form'), name ? UI.field('Group name', name) : null, grid), buttons });
    const got = await ask(api.friends());
    if (!box.open()) return;
    const inIt = new Set(kind === 'add' && this.open ? this.open.convo.members.map((m) => m.userId) : []);
    const friends = (got.data.friends || []).filter((friend) => !inIt.has(friend.userId));
    if (!friends.length) { grid.replaceChildren(el('p', 'chat-none', !got.ok ? got.error : kind === 'add' ? 'All your friends are in it already.' : 'No friends yet.')); return; }
    grid.replaceChildren(...friends.map((friend) => {
      const chip = el('button', 'picker-friend');
      chip.type = 'button';
      chip.addEventListener('click', () => {
        if (kind === 'one') { UI.closeDialog(); this.startWith(friend.userId); return; }
        if (chosen.has(friend.userId)) chosen.delete(friend.userId); else chosen.add(friend.userId);
        chip.setAttribute('aria-pressed', String(chosen.has(friend.userId)));
      });
      return add(chip, UI.personPicture(friend), el('span', null, friend.name));
    }));
  },
  async startWith(userId) {
    const at = visit;
    const result = await ask(api.talk('POST', 'chat/start', { userId: Number(userId) }));
    if (at !== visit) return;
    if (!result.ok) { feedback(result.error); this.empty(); return; }
    await this.loadList();
    if (at === visit) this.openChat(result.data.conversation.id);
  },
});
