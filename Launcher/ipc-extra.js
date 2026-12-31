'use strict';

// What the window asks for around accounts and pages, apart from main.js's
// own handlers: the second step of signing in, 2-step verification and linked
// accounts, a new username, warnings and bans, ad banners, the games on your
// profile and item pages. main.js calls register() once; the requests
// themselves are account.js's.
//
// The window hears of a warning or a ban through 'moderation' (null: none):
// main.js reports presence every 30 seconds and the server's answer says so,
// and so does any answer refusing a banned account (account.js onModeration).

const fs = require('fs');
const path = require('path');

const VOTES_MS = 5 * 60 * 1000;

// Only web pages, and only encrypted ones: nothing that could start a program.
function webAddress(value) {
  let url;
  try { url = new URL(String(value || '')); } catch (error) { return null; }
  return url.protocol === 'https:' && url.hostname.includes('.') && !url.username && !url.password ? url.href : null;
}

module.exports.register = ({ ipcMain, account, shell, send }) => {
  const handle = (channel, run) => ipcMain.handle(channel, (event, ...args) => run(...args));

  async function openPage(value) {
    const url = webAddress(value);
    if (!url) throw new Error('That link cannot be opened.');
    await shell.openExternal(url);
    return true;
  }

  // The page of an answer ({ url }), opened in the browser.
  async function openAnswer(answer) {
    if (!answer || !answer.url) return answer;
    await openPage(answer.url);
    return { opened: true };
  }

  let told = 'null';
  account.onModeration((moderation) => {
    const text = JSON.stringify(moderation);
    if (text === told) return;
    told = text;
    send('moderation', moderation);
  });

  handle('open:page', openPage);

  // Signing in: the second step. A challenge that ran out is { gone, error }:
  // back to the password.
  const orGone = (error) => {
    if (error.status === 410) return { gone: true, error: error.message };
    throw error;
  };
  handle('auth:verify', (options) => account.verifySignIn(options || {}).catch(orGone));
  handle('auth:approve', async (options) => openAnswer(await account.approveSignIn(options || {}).catch(orGone)));
  handle('auth:poll', (challenge) => account.pollSignIn({ challenge }));

  // Settings > Account.
  handle('security:get', () => account.security());
  // While a second step is on, changing it takes a code too: that comes back as
  // { needCode, error }, since an error on its way to the window keeps only
  // its message.
  handle('security:change', async (route, body) => {
    try {
      const answer = await account.changeSecurity(undefined, route, body);
      return route === 'account/link' ? await openAnswer(answer) : answer;
    } catch (error) {
      if (error.data && error.data.needCode) return { needCode: true, error: error.message };
      throw error;
    }
  });
  handle('security:rename', (options) => account.rename(undefined, options || {}));
  handle('security:save-codes', async (codes) => {
    const list = (Array.isArray(codes) ? codes : []).map(String).filter((code) => /^[A-Za-z0-9-]{4,24}$/.test(code)).slice(0, 20);
    if (!list.length) throw new Error('There are no codes to save.');
    const { app, dialog, BrowserWindow } = require('electron');
    const pick = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0], {
      title: 'Save your backup codes',
      defaultPath: path.join(require('./folders')(app, 'documents'), 'Radon backup codes.txt'),
      filters: [{ name: 'Text', extensions: ['txt'] }],
    });
    if (pick.canceled || !pick.filePath) return { canceled: true };
    fs.writeFileSync(pick.filePath, `Radon backup codes. Each works once.\r\n\r\n${list.join('\r\n')}\r\n`);
    return { file: path.basename(pick.filePath) };
  });

  // Warnings and bans.
  handle('moderation:acknowledge', () => account.acknowledge());
  handle('moderation:appeal', (options) => account.appeal(undefined, options || {}));

  // Ad banners: an older server, or none reached, means no ad.
  handle('ads:get', (size) => account.ad(undefined, size).catch(() => ({ ad: null })));
  handle('ads:seen', (id) => account.adSeen(undefined, id).catch(() => null));
  handle('ads:click', (id) => account.adClicked(undefined, id).catch(() => null));

  // Votes for the bars on game cards -> { placeId: { up, down } }. They come
  // from each game's page, a few at a time, and are kept for five minutes.
  const votes = new Map(); // server + placeId -> { at, up, down }
  handle('games:votes', async (placeIds) => {
    const server = account.serverUrl();
    const wanted = [...new Set((Array.isArray(placeIds) ? placeIds : []).map(String))].filter((id) => /^\d{1,15}$/.test(id)).slice(0, 200);
    const queue = wanted.filter((id) => !(votes.has(server + id) && Date.now() - votes.get(server + id).at < VOTES_MS));
    const work = async () => {
      while (queue.length) {
        const id = queue.shift();
        const page = await account.gamePage(server, id).catch(() => null);
        if (page && page.votes) votes.set(server + id, { at: Date.now(), up: page.votes.up || 0, down: page.votes.down || 0 });
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    const answer = {};
    for (const id of wanted) {
      const kept = votes.get(server + id);
      if (kept) answer[id] = { up: kept.up, down: kept.down };
    }
    return answer;
  });
  handle('games:mine', () => account.myGames());
  handle('games:on-profile', (placeIds) => account.showGames(undefined, placeIds));
  handle('catalog:browse', (options) => account.browse(undefined, options || {}));
  handle('catalog:info', (id) => account.itemInfo(undefined, id));
};
