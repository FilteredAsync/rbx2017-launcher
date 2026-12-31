'use strict';

// "Report Abuse" on the website: what a player reports, and what the admins
// get to read about it (lib/reports.js keeps it, /manage shows it).
//
//   POST report { about, id, reason, text }
//     about: player (user ID or name) | game (place ID) | item (asset ID)
//            group | shout (group ID) | post (group ID + postId) | message
//            chat (with one friend) | ad (its ID)
//
// The words of a message, a post or a shout are read here, never taken from
// the page, and only from what the player can see themselves. They are kept
// apart from what the player says about it, so nobody can add to them.

const accounts = require('./accounts');
const reports = require('./reports');

const REASON_MAX = 100;
const CHAT_LINES = 30;

const fail = (status, error) => ({ status, error });

// Each -> the fields for reports.add, or { status, error }.
const KINDS = {
  player(who, body) {
    const other = body.name !== undefined ? accounts.byName(String(body.name).trim()) : accounts.byUserId(String(body.id || body.userId || ''));
    return other ? { reportedId: other.userId, text: String(body.text || '') } : fail(404, 'No such player.');
  },

  game(who, body) {
    const places = require('./places');
    const id = /^\d{1,15}$/.test(String(body.id || '')) ? String(Number(body.id)) : null;
    const known = id && places.exists() && places.load().places[id];
    const closed = known ? require('./gameaccess').check(id, who) : null;
    if (!known || (closed && ['off', 'private'].includes(closed.reason))) return fail(404, 'No such game.');
    if (known.owner && Number(known.owner.userId) === Number(who.userId)) return fail(400, 'That is yours.');
    return { reportedId: null, placeId: id, text: String(body.text || '') };
  },

  async item(who, body) {
    const userassets = require('./userassets');
    const id = String(body.id || '');
    if (userassets.known(id)) { // made by a player here
      const item = userassets.file(id, who) && userassets.get(id);
      if (!item) return fail(404, 'No such item.');
      return { reportedId: item.by, gameName: `Item "${item.name}"`, title: `${userassets.TYPES[item.type].name} ${id}, "${item.name}"`, words: item.description, target: { kind: 'upload', id: item.of || id }, text: body.text };
    }
    const info = await require('./catalog').itemInfo(String(body.id || ''));
    if (!info) return fail(404, 'No such item.');
    // Its maker is somebody on Roblox, not a player with the same name here.
    return { reportedId: null, gameName: `Item "${info.name}"`, title: `Catalog item ${info.id}, "${info.name}" by ${info.creator}`, words: info.description, target: { kind: 'item', id: info.id }, text: body.text };
  },

  group(who, body) { return groupPart(body, (group) => ({ reportedId: group.imported ? null : group.owner, words: group.description })); },
  shout(who, body) {
    return groupPart(body, (group) => (group.shout && group.shout.text ? { reportedId: group.shout.by, what: 'Shout of group', words: group.shout.text } : fail(404, 'That shout is gone.')));
  },
  post(who, body) {
    return groupPart(body, (group) => {
      const post = (group.wall || []).find((entry) => entry.id === Number(body.postId));
      return post ? { reportedId: post.from, what: 'Wall of group', words: post.text } : fail(404, 'That post is gone.');
    });
  },

  message(who, body) {
    const message = require('./messages').get(body.id, who.userId);
    if (!message || message.to !== Number(who.userId) || !(message.from > 0)) return fail(404, 'No such message.');
    return { reportedId: message.from, title: `Message "${message.subject}"`, words: message.body, text: body.text };
  },

  ad(who, body) {
    const ads = require('./ads');
    const ad = ads.get(body.id);
    if (!ad || ad.status !== 'approved') return fail(404, 'That ad is gone.');
    return { reportedId: ad.userId, title: `Ad "${ad.title}"`, target: { kind: 'ad', id: ad.id }, text: String(body.text || '') };
  },

  chat(who, body) {
    const chat = require('./chat');
    const conversation = chat.get(String(body.id || ''), who.userId);
    if (!conversation || conversation.type !== 'one') return fail(404, 'No such chat.');
    const other = conversation.members.find((id) => Number(id) !== Number(who.userId));
    return {
      reportedId: other, text: String(body.text || ''),
      messages: chat.messagesOf(conversation, { limit: CHAT_LINES }).map((line) => `${reports.nameOf(line.from) || '-'}: ${line.text}`),
    };
  },
};

function groupPart(body, pick) {
  const group = require('./groups').get(String(body.id || ''));
  if (!group) return fail(404, 'No such group.');
  const found = pick(group);
  if (found.error) return found;
  return { reportedId: Number(found.reportedId) || null, gameName: `Group "${group.name}"`, title: `${found.what || 'Group'} "${group.name}" (${group.id})`, words: found.words, target: { kind: 'group', id: group.id }, text: body.text };
}

// -> { status, body } for the page.
async function report(who, body = {}) {
  const kind = body.about === undefined ? 'player' : String(body.about);
  if (!Object.prototype.hasOwnProperty.call(KINDS, kind)) return { status: 400, body: { error: 'That can\'t be reported.' } };
  const reason = String(body.reason || '').trim().slice(0, REASON_MAX);
  if (!reason) return { status: 400, body: { error: 'Pick a reason.' } };
  const found = await KINDS[kind](who, body);
  if (found.error) return { status: found.status, body: { error: found.error } };
  if (found.reportedId !== null && Number(found.reportedId) === Number(who.userId)) return { status: 400, body: { error: kind === 'player' ? "You can't report yourself." : 'That is yours.' } };
  try {
    reports.add({
      // Launchers send no "about".
      source: body.about === undefined ? 'launcher' : 'website', reporterId: who.userId, reportedId: found.reportedId, reason,
      text: found.text, title: found.title, words: found.words, target: found.target, placeId: found.placeId, gameName: found.gameName, messages: found.messages,
    });
  } catch (error) {
    return { status: error.status || 400, body: { error: error.message } };
  }
  return { status: 200, body: { ok: true } };
}

module.exports = { report };
