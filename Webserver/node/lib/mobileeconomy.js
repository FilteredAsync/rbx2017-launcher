'use strict';

// The Android app's R$, Builders Club and Trade pages (the R$ button opens
// upgrades/robux, More > Builders Club mobile-app-upgrades/native-ios/bc,
// More > Trade My/Money.aspx): plain HTML and
// forms on m.<domain> with the app's session cookie (lib/mobile.js). Rules:
// lib/robux.js, lib/membership.js, lib/limiteds.js, lib/trades.js.
//
//   GET  upgrades/robux                 ways to earn, invite link, where it went
//   GET  mobile-app-upgrades/[native-ios/bc]  the tiers and your membership
//   POST mobile-app-upgrades/join       tier
//   GET  My/Money.aspx                  ?kind=inbound|outbound|completed|inactive
//   GET  my/trades/<id>                 one trade; POST my/trades/<id>/accept | decline
//   GET  my/trades/new?with=<userId>    POST my/trades/send  with, give, get (uaids), giveRobux, getRobux

const accounts = require('./accounts');
const membership = require('./membership');
const limiteds = require('./limiteds');
const trades = require('./trades');
const robux = require('./robux');
const look = require('./mobilelook');

const { escapeHtml, escapeOwn, number } = look;

module.exports = function mobileEconomy({ page, send, q, redirect, sameSite, form, backTo, siteUrl, NEXT }) {
  const rs = (n) => `R$ ${number(n)}`;
  const nameOf = (userId) => {
    const found = accounts.byUserId(userId);
    return found ? found.name : 'Deleted account';
  };
  const signIn = (ctx, title) => page(ctx, title, look.empty('Sign in to the app first.'));

  const refuse = (ctx) => send(ctx, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Do this from the app.');

  // --- R$ --------------------------------------------------------------------------------------

  const plural = (n, word) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;

  function robuxPage(ctx) {
    if (ctx.method !== 'GET') return NEXT;
    const who = accounts.fromRequest(ctx.req);
    // The PC client's purchase prompt opens the same address: routes.js has its page.
    if (!who && !/android|iphone|ipad/i.test(String(ctx.req.headers['user-agent'] || ''))) return NEXT;
    if (!who) return page(ctx, 'ROBUX', look.empty('Sign up to earn ROBUX.'));
    robux.checkIn(who.userId);
    const { earn, invites, history } = robux.summary(who.userId);

    // Today's ways to earn, each with how far you are.
    const row = (what, amount, state, done) => `<div class="line"><div class="t"><div>${what}</div><div class="sub">${done ? look.ICONS.check : ''}${state}</div></div><div class="side price">${look.robux(amount)}</div></div>`;
    const ofDay = `${number(earn.playToday)} of ${number(earn.playMax)} today`;
    const full = earn.playToday >= earn.playMax;
    const together = earn.friendToday >= earn.friendMinutes;
    const ways = [
      earn.daily && row('Visit every day', earn.daily, earn.dailyDone ? 'Done today' : 'Not yet', earn.dailyDone),
      earn.streak && row(`Visit ${earn.streakDays} days in a row`, earn.streak, `Day ${earn.streakDay} of ${earn.streakDays}`, earn.streakDay === earn.streakDays),
      earn.playAmount && row(`Play for ${plural(earn.playEvery, 'minute')}`, earn.playAmount, ofDay, full),
      earn.badge && row('Win a badge', earn.badge, ofDay, full),
      earn.friend && row(`Play ${plural(earn.friendMinutes, 'minute')} with a friend`, earn.friend, together ? 'Done today' : `${number(earn.friendToday)} of ${number(earn.friendMinutes)} min`, together),
      earn.visitAmount && row(`Someone plays your game for ${plural(earn.visitEvery, 'minute')}`, earn.visitAmount, `${number(earn.visitToday)} of ${number(earn.visitMax)} today`, earn.visitToday >= earn.visitMax),
    ].filter(Boolean).join('');

    // The link to send, and how far each one is.
    let invite = '';
    if (earn.invite) {
      const time = earn.inviteMinutes % 60 === 0 ? plural(earn.inviteMinutes / 60, 'hour') : plural(earn.inviteMinutes, 'minute');
      invite = `${look.head('Invite a friend')}<div class="card"><p>You both get R$ ${number(earn.invite)} once they have played ${look.gap(time)} on ${look.gap(plural(earn.inviteDays, 'day'))}.</p>`
        + `<p class="after sub">Hold the link to copy it</p><p class="copy">${escapeHtml(`${siteUrl(ctx)}signup?by=${encodeURIComponent(who.name)}`)}</p></div>`;
      if (invites.length) {
        invite += `<div class="list">${invites.map((one) => `<a class="line" href="/users/${one.userId}/profile">${look.face(one.userId)}<span class="t"><b>${escapeHtml(one.name)}</b><span class="sub">`
          + `${one.done ? `${look.ICONS.check}Done` : `${number(Math.min(one.minutes, earn.inviteMinutes))} of ${number(earn.inviteMinutes)} min, day ${Math.min(one.days, earn.inviteDays)} of ${earn.inviteDays}`}</span></span></a>`).join('')}</div>`;
      }
    }

    const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const recent = history.length
      ? `<div class="list">${history.slice(0, 12).map((entry) => `<div class="line"><div class="t"><div>${escapeOwn(entry.reason)}</div><div class="sub">${day(entry.at)}</div></div>`
        + `<div class="side price${entry.amount < 0 ? ' off' : ''}">${entry.amount < 0 ? '-' : '+'}${number(Math.abs(entry.amount))}</div></div>`).join('')}</div>`
      : look.empty('Nothing yet.');

    // The app shows the balance itself, above this page.
    return page(ctx, 'ROBUX', (ways ? `${look.head('Earn ROBUX')}<div class="list">${ways}</div>` : '') + invite
      + `${look.head('Get more every day')}<div class="card"><p>Builders Club members get ROBUX every day, trade limiteds and join more groups.</p><p class="after"><a class="b" style="display:block" href="/mobile-app-upgrades/">See Builders Club</a></p></div>`
      + look.head('Recent') + recent);
  }

  // --- Builders Club ---------------------------------------------------------------------------

  function upgrades(ctx) {
    if (ctx.method !== 'GET') return NEXT;
    const who = accounts.fromRequest(ctx.req);
    if (!who) return signIn(ctx, 'Builders Club');
    const status = membership.status(who.userId);
    const until = status.until ? new Date(status.until).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '';
    page(ctx, 'Builders Club', `<h1>Builders Club</h1>${look.note(ctx)}<p class="by">${status.tier ? `${escapeHtml(status.name)} · Until ${until}` : 'Members get daily ROBUX, can trade limiteds and join more groups.'}</p><p class="by">You have ${look.gap(rs(robux.balance(who.userId)))}.</p>`
      + `<div class="list">${status.tiers.map((tier) => `<div class="line"><div class="t"><h3>${escapeHtml(tier.name)}</h3><div class="sub">${look.gap(rs(tier.daily))} a day for ${tier.days} days</div>${status.tier === tier.key ? '<div class="owned">Your membership</div>' : ''}</div>`
        + `<div class="side"><form method="post" action="/mobile-app-upgrades/join"><input type="hidden" name="tier" value="${tier.key}"><button class="b ${status.tier === tier.key ? 'grey' : 'green'}">${rs(tier.price)}</button></form></div></div>`).join('')}</div>`);
  }

  async function join(ctx) {
    if (ctx.method !== 'POST') return NEXT;
    if (!sameSite(ctx)) return refuse(ctx);
    const who = accounts.fromRequest(ctx.req);
    if (!who) return redirect(ctx, '/mobile-app-upgrades/');
    const fields = await form(ctx);
    const result = membership.buy(who.userId, String(fields.get('tier') || ''));
    return redirect(ctx, backTo('/mobile-app-upgrades/', result.error || `You're in ${result.status.name}!`, !result.error));
  }

  // --- trades ---------------------------------------------------------------------------------

  function itemBox(item, input = '') {
    const tag = input ? 'label' : 'div';
    return `<${tag} class="thing"><span class="pic fit"><img src="/asset-thumbnail/image?assetId=${encodeURIComponent(item.assetId)}&amp;width=150&amp;height=150" alt="" loading="lazy"></span>`
      + `<span class="n">${input}${escapeHtml(item.name)}</span><span class="p">#${item.serial}${item.stock ? `/${item.stock}` : ''}</span><span class="p">RAP ${rs(item.rap)}</span></${tag}>`;
  }

  function sideItems(side) {
    const items = side.uaids.map((uaid) => {
      const copy = limiteds.copyOf(uaid);
      const record = copy ? limiteds.summary(copy.assetId) : null;
      return { assetId: copy ? copy.assetId : 0, name: record ? record.name : 'Gone', serial: copy ? copy.serial : '?', stock: record ? record.stock : null, rap: limiteds.rapOf(uaid) };
    });
    return `<div class="grid">${items.map((item) => itemBox(item)).join('')}</div>${side.robux ? `<p class="price after">+ ${rs(side.robux)}</p>` : ''}`;
  }

  const KINDS = [['inbound', 'Inbound'], ['outbound', 'Outbound'], ['completed', 'Completed'], ['inactive', 'Inactive']];

  function money(ctx) {
    if (ctx.method !== 'GET') return NEXT;
    const who = accounts.fromRequest(ctx.req);
    if (!who) return signIn(ctx, 'Trades');
    const kind = KINDS.some(([key]) => key === q(ctx, 'kind')) ? q(ctx, 'kind') : 'inbound';
    let body = `<h1>Trades</h1>${look.note(ctx)}${look.tabs(KINDS.map(([key, label]) => ({ key, label, href: `/My/Money.aspx?kind=${key}` })), kind)}`;
    if (!membership.tierOf(who.userId)) body += look.empty('Trading needs Builders Club.<br><br><a class="b grey xs" href="/mobile-app-upgrades/">Builders Club</a>');
    const list = trades.list(who.userId, kind);
    if (!list.length) body += look.empty(kind === 'inbound' ? 'No trades waiting for you.' : 'Nothing here.');
    else {
      body += `<div class="list">${list.map((trade) => {
        const other = trade.from === who.userId ? trade.to : trade.from;
        return `<a class="line" href="/my/trades/${trade.id}">${look.face(other)}<span class="t"><b>${escapeHtml(nameOf(other))}</b><span class="sub">${trade.offer.uaids.length} for ${trade.request.uaids.length} · ${escapeOwn(trade.status)}</span></span></a>`;
      }).join('')}</div>`;
    }
    return page(ctx, 'Trades', `${body}<p class="sub">Start a trade from a player's profile.</p>`);
  }

  function tradePage(ctx, match) {
    if (ctx.method !== 'GET') return NEXT;
    const who = accounts.fromRequest(ctx.req);
    const trade = who ? trades.get(match[1], who.userId) : null;
    if (!trade) return page(ctx, 'Trades', look.empty('No such trade.<br><br><a href="/My/Money.aspx">Trades</a>'));
    const mine = trade.from === who.userId;
    const other = mine ? trade.to : trade.from;
    let buttons = '<a class="b grey" href="/My/Money.aspx">Back</a>';
    if (trade.status === 'open') {
      buttons += `<form method="post" action="/my/trades/${trade.id}/decline"><button class="b grey">${mine ? 'Cancel Trade' : 'Decline'}</button></form>`;
      if (!mine) buttons += `<form method="post" action="/my/trades/${trade.id}/accept"><button class="b green">Accept</button></form>`;
    }
    return page(ctx, 'Trade', `${look.note(ctx)}<h1 style="margin:0">Trade with ${escapeHtml(nameOf(other))}</h1><p class="by">${escapeOwn(trade.status)}</p>`
      + `${look.head('You give')}${sideItems(mine ? trade.offer : trade.request)}${look.head('You get')}${sideItems(mine ? trade.request : trade.offer)}`
      + `<p class="sub after">ROBUX in a trade arrive minus 30%.</p><div class="btns even">${buttons}</div>`);
  }

  async function answer(ctx, match) {
    if (ctx.method !== 'POST') return NEXT;
    if (!sameSite(ctx)) return refuse(ctx);
    const who = accounts.fromRequest(ctx.req);
    if (!who) return redirect(ctx, '/My/Money.aspx');
    const result = match[2] === 'accept' ? trades.accept(match[1], who.userId) : trades.decline(match[1], who.userId);
    return redirect(ctx, backTo(`/my/trades/${match[1]}`, result.error || (match[2] === 'accept' ? 'Trade done!' : 'Trade closed.'), !result.error));
  }

  function newTrade(ctx) {
    if (ctx.method !== 'GET') return NEXT;
    const who = accounts.fromRequest(ctx.req);
    const other = accounts.byUserId(q(ctx, 'with'));
    if (!who) return signIn(ctx, 'Trade');
    if (!other) return page(ctx, 'Trade', look.empty('No such player.'));
    const box = (words, items, field) => (items.length
      ? `<div class="grid">${items.map((item) => itemBox(item, `<input type="checkbox" name="${field}" value="${item.uaid}"> `)).join('')}</div>`
      : look.empty(`${words} no limited items.`));
    return page(ctx, 'Trade', `<h1 style="margin-bottom:6px">Trade with ${escapeHtml(other.name)}</h1>${look.note(ctx)}<p class="sub">Up to 4 items a side. ROBUX can be up to half the value of the items with them.</p>`
      + `<form method="post" action="/my/trades/send"><input type="hidden" name="with" value="${other.userId}">`
      + `${look.head('You give')}${box('You have', limiteds.inventory(who.userId), 'give')}<input class="after" type="number" name="giveRobux" min="0" placeholder="Add ROBUX">`
      + `${look.head('You get')}${box(`${escapeHtml(other.name)} has`, limiteds.inventory(other.userId), 'get')}<input class="after" type="number" name="getRobux" min="0" placeholder="Ask for ROBUX">`
      + '<p class="after"><button class="b green wide">Send Trade</button></p></form>');
  }

  async function sendTrade(ctx) {
    if (ctx.method !== 'POST') return NEXT;
    if (!sameSite(ctx)) return refuse(ctx);
    const who = accounts.fromRequest(ctx.req);
    if (!who) return redirect(ctx, '/My/Money.aspx');
    const fields = await form(ctx);
    const otherId = Number(fields.get('with'));
    const result = trades.send(who.userId, otherId,
      { uaids: fields.getAll('give'), robux: Number(fields.get('giveRobux')) || 0 },
      { uaids: fields.getAll('get'), robux: Number(fields.get('getRobux')) || 0 });
    if (result.error) return redirect(ctx, backTo(`/my/trades/new?with=${otherId}`, result.error));
    return redirect(ctx, backTo('/My/Money.aspx?kind=outbound', 'Trade sent.', true));
  }

  return {
    pageRoutes: [
      [/^upgrades\/robux(?:\.aspx)?\/?$/i, robuxPage],
      // The More tab's Builders Club tile opens mobile-app-upgrades/native-ios/bc.
      [/^mobile-app-upgrades(?:\/native-ios\/bc)?\/?$/i, upgrades],
      [/^mobile-app-upgrades\/join\/?$/i, join],
      [/^my\/money\.aspx$/i, money],
      [/^my\/trades\/new\/?$/i, newTrade],
      [/^my\/trades\/send\/?$/i, sendTrade],
      [/^my\/trades\/(\d{1,12})\/?$/i, tradePage],
      [/^my\/trades\/(\d{1,12})\/(accept|decline)\/?$/i, answer],
    ],
  };
};
