'use strict';

// Messages: Inbox, Sent, News and Archive, reading one and writing one
// (the server's lib/messages.js through /api/launcher/messages).

const MESSAGE_FOLDERS = [['inbox', T('Inbox')], ['sent', T('Sent')], ['news', T('News')], ['archive', T('Archive')]];

definePage('messages', {
  tab: null,
  needsAccount: T('Sign up to send and get messages.'),
  show(root, { read, to, folder = 'inbox', page = 1 }) {
    this.folder = folder;
    this.page = page;
    const tabs = add(el('nav', 'rbx-tabs'), ...MESSAGE_FOLDERS.map(([key, label]) => {
      const tab = button(label, 'rbx-tab', () => go('messages', { folder: key }));
      tab.classList.remove('btn');
      tab.setAttribute('aria-selected', String(key === folder && !to));
      return tab;
    }));
    this.root = el('div');
    root.replaceChildren(add(el('div', 'page-head'), el('h1', null, T('Messages')), button(T('Compose'), 'btn-primary btn-sm', () => this.write())), tabs, this.root);
    if (to !== undefined) this.write(to);
    else if (read) this.read(read);
    else this.list();
  },

  async list() {
    const at = visit;
    this.root.replaceChildren(UI.loadingState());
    if (this.folder === 'news') {
      const got = await ask(api.announcements());
      if (at !== visit) return;
      const items = got.data.announcements || [];
      this.root.replaceChildren(items.length ? add(el('div', 'section-content'), ...items.map((item) => newsArticle(item))) : UI.emptyState(got.ok ? T('No news.') : got.error));
      return;
    }
    const got = await ask(api.talk('GET', `messages?folder=${this.folder}&page=${this.page}`));
    if (at !== visit) return;
    if (!got.ok) { this.root.replaceChildren(UI.emptyState(got.error)); return; }
    const { messages = [], pages: last = 1, page = 1 } = got.data;
    if (got.data.counts) showCounts(got.data.counts);
    if (!messages.length) { this.root.replaceChildren(UI.emptyState({ inbox: T('No messages.'), sent: T('Nothing sent yet.'), archive: T('Nothing archived.') }[this.folder])); return; }

    const table = el('div', 'section-content message-list');
    const picked = new Set();
    const boxes = [];
    let move = null;
    if (this.folder !== 'sent') {
      const archived = this.folder !== 'archive';
      move = button(archived ? T('Archive') : T('Move to Inbox'), 'btn-secondary btn-xs', async () => {
        const done = await Promise.all([...picked].map((id) => ask(api.talk('POST', `messages/${id}/archive`, { archived }))));
        const bad = done.find((result) => !result.ok);
        if (bad) feedback(bad.error);
        this.list();
      });
      move.disabled = true;
      const all = UI.checkLine('', false);
      all.box.setAttribute('aria-label', T('Choose all'));
      all.box.addEventListener('change', () => { for (const box of boxes) if (box.checked !== all.box.checked) box.click(); });
      table.append(add(el('div', 'message-tools'), all, move));
    }
    for (const m of messages) {
      const other = m.mine ? m.to : m.from;
      const row = el('div', `message-row${m.read ? '' : ' unread'}`);
      if (move) {
        const tick = UI.checkLine('', false);
        tick.box.setAttribute('aria-label', T('Choose “{0}”', m.subject));
        tick.box.addEventListener('change', () => {
          if (tick.box.checked) picked.add(m.id); else picked.delete(m.id);
          move.disabled = !picked.size;
        });
        boxes.push(tick.box);
        row.append(tick);
      }
      const opener = el('button', 'message-open');
      opener.type = 'button';
      opener.addEventListener('click', () => go('messages', { folder: this.folder, read: m.id }));
      add(opener, UI.avatarPicture(other.userId, other.name),
        add(el('span', 'message-words'), el('span', 'message-who', m.mine ? T('To {0}', other.name) : other.name), add(el('span', 'message-line'), el('b', null, m.subject), el('span', 'message-preview', ` ${String(m.body || '').slice(0, 160)}`))),
        el('span', 'message-when', UI.whenText(m.at)));
      table.append(add(row, opener));
    }
    this.root.replaceChildren(table);
    if (last > 1) this.root.append(UI.pager(page, last, (to) => go('messages', { folder: this.folder, page: to }, { replace: true })));
  },

  async read(id) {
    const at = visit;
    this.root.replaceChildren(UI.loadingState());
    const got = await ask(api.talk('GET', `messages/${id}`));
    if (at !== visit) return;
    if (!got.ok) { feedback(got.error); this.list(); return; }
    if (got.data.counts) showCounts(got.data.counts);
    const m = got.data.message;
    const other = m.mine ? m.to : m.from;
    const list = () => go('messages', { folder: this.folder }, { replace: true });
    const tools = add(el('div', 'message-tools'), button(T('Go Back'), 'btn-secondary btn-sm', list));
    if (!m.mine) {
      add(tools, other.userId === 0 ? null : button(T('Reply'), 'btn-secondary btn-sm', () => this.write(other.name, m.subject.startsWith('RE: ') ? m.subject : `RE: ${m.subject}`, m.id)),
        button(m.archived ? T('Move to Inbox') : T('Archive'), 'btn-secondary btn-sm', async () => {
          const result = await ask(api.talk('POST', `messages/${m.id}/archive`, { archived: !m.archived }));
          if (result.ok) list(); else feedback(result.error);
        }));
    }
    this.root.replaceChildren(add(el('article', 'section-content message-full'), tools, el('h2', null, m.subject),
      add(el('div', 'message-from'), UI.avatarPicture(other.userId, other.name), add(el('div'), Lang.fill(m.mine ? T('To {0}') : '{0}', other.userId === 0 ? el('b', null, other.name) : a(['profile', { id: String(other.userId) }], 'text-link', other.name)), el('div', 'text-secondary', UI.whenText(m.at, true)))),
      el('div', 'message-body', m.body)));
  },

  write(to = '', subject = '', replyTo = null) {
    const toBox = UI.input({ max: 20, value: to, autocomplete: 'off' });
    const subjectBox = UI.input({ max: 64, value: subject });
    const bodyBox = UI.input({ rows: 9, max: 1000 });
    const send = el('button', 'btn btn-primary', T('Send'));
    const form = add(el('form', 'section-content form message-write'), el('h2', null, replyTo ? T('Reply') : T('New Message')), UI.field(T('To'), toBox), UI.field(T('Subject'), subjectBox), UI.field(T('Message'), bodyBox),
      add(el('div', 'form-buttons'), button(T('Cancel'), 'btn-secondary', () => (current.params.to !== undefined && trail.length ? back() : this.list())), send));
    form.noValidate = true;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (send.disabled) return;
      send.disabled = true;
      const result = await ask(api.talk('POST', 'messages', { to: toBox.value.trim(), subject: subjectBox.value, body: bodyBox.value, replyTo }));
      send.disabled = false;
      if (!result.ok) { feedback(result.error); return; }
      feedback(T('Message sent.'), true);
      if (showing('messages')) go('messages', { folder: 'sent' }, { replace: true });
    });
    this.root.replaceChildren(form);
    (to ? bodyBox : toBox).focus();
  },
});
