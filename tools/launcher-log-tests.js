'use strict';

// More of tools/launcher-tests.js, which runs these: logs that go to the
// server (Launcher/scrub.js, logsender.js, Webserver/node/lib/clientlogs.js).

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const LAUNCHER = path.join(__dirname, '..', 'Launcher');
const LIB = path.join(__dirname, '..', 'Webserver', 'node', 'lib');
const scrubber = require(path.join(LAUNCHER, 'scrub.js'));
const logSender = require(path.join(LAUNCHER, 'logsender.js'));
const clientLogs = require(path.join(LIB, 'clientlogs.js'));

const HOUR = 3600 * 1000;
const packed = (entry) => zlib.gzipSync(JSON.stringify(Object.assign({ version: '3.0.0', kind: 'game', end: 'closed', launcherLog: 'l', gameLog: 'g' }, entry)));

module.exports = ({ test, folder }) => {
  test('logs: names, addresses, e-mails, tickets, tokens, cookies and keys are taken out', () => {
    const scrub = scrubber({ names: ['Jane Doe', 'JANES-PC', 'x'], home: 'D:\\People\\jd' });
    const hex = 'ab12'.repeat(8);
    const lines = [
      ['folder C:\\Users\\Jane Doe\\AppData\\Local\\Programs, game files', 'folder C:\\Users\\<user>\\AppData\\Local\\Programs, game files'],
      ['"C:\\\\Users\\\\someone\\\\x.txt" C:/Users/other one/y', '"C:\\\\Users\\\\<user>\\\\x.txt" C:/Users/<user>/y'],
      ['Dmp.ashx?filename=C%3A%5CUsers%5Cjdoe%5CAppData%5Clog', 'Dmp.ashx?filename=C%3A%5CUsers%5C<user>%5CAppData%5Clog'],
      ['/home/jane/.local/share', '/home/<user>/.local/share'],
      ['d:\\people\\JD\\Games and D%3A%5CPeople%5Cjd%5C', '<home>\\Games and <home>%5C'],
      ['on JANES-PC for jane doe, Jane%20Doe', 'on <user> for <user>, <user>'],
      ['C:\\Users\\Public\\x', 'C:\\Users\\Public\\x'],
      ['Connecting to 203.0.113.9:53640, web http://127.0.0.1:18100 and 0.0.0.0', 'Connecting to <address>:53640, web http://127.0.0.1:18100 and 0.0.0.0'],
      ['https://203-0-113-9.sslip.io/', 'https://<address>.sslip.io/'],
      ['peer 2001:db8::8a2e:370:7334 fe80::1 ::1 at 12:34:56 RBX::Network::Client', 'peer <address> <address> ::1 at 12:34:56 RBX::Network::Client'],
      ['version 0.300.0.138971, Windows 10.0.26300, Launcher 3.0.0', 'version 0.300.0.138971, Windows 10.0.26300, Launcher 3.0.0'],
      ['mail jane.doe+x@mail.example.com, jd%40example.com', 'mail <e-mail>, <e-mail>'],
      ['placelauncher.ashx/?gameId=8c5b9d7e6&ticket=9f8e7d6c&connect=direct', 'placelauncher.ashx/?gameId=8c5b9d7e6&ticket=<removed>&connect=direct'],
      ['join.php?placeid=7&t=abcdef&sig=Zz_-9&id=3', 'join.php?placeid=7&t=<removed>&sig=<removed>&id=3'],
      ['app=http%3A%2F%2Fm.x%2Favatar-fetch%2F%3FplaceId%3D7%26sig%3Dabc-_9%26id%3D2', 'app=http%3A%2F%2Fm.x%2Favatar-fetch%2F%3FplaceId%3D7%26sig%3D<removed>%26id%3D2'],
      ['{"jobId":"8c5b","authenticationTicket":"Top secret","message":null}', '{"jobId":"8c5b","authenticationTicket":"<removed>","message":null}'],
      ['{\\"token\\":\\"abc\\"}', '{\\"token\\":\\"<removed>\\"}'],
      ['BatchAddToSequencesV2?apiKey=76E5A40C-3AE1-4028&x=1', 'BatchAddToSequencesV2?apiKey=<removed>&x=1'],
      ['Authorization: Bearer 1234567890abcdef', 'Authorization: <removed>'],
      ['Cookie: .ROBLOSECURITY=abc; other=1', 'Cookie: <removed>'],
      ['.ROBLOSECURITY=_|WARNING:-DO-NOT-SHARE-THIS.--Sharing-this|_ABCDEF0123', '.ROBLOSECURITY=<removed>'],
      ['rbx2017://play?place=7&code=K7QP-22', 'rbx2017://play?place=7&code=<removed>'],
      ['password: hunter22 done', 'password: <removed> done'],
      [`key ${hex} and session eyJhbGciOiJI.eyJzdWIiOiIx.abc_1`, 'key <key> and session <removed>'],
      ['https://discord.com/api/webhooks/123/abc-DEF', 'https://discord.com/api/webhooks/<removed>'],
      ['ServerReplicator:processTicket', 'ServerReplicator:processTicket'],
      ['Joining game \'7fd1df2-4c5-9d1c-7cee-1f2b3b\' place 1818', 'Joining game \'7fd1df2-4c5-9d1c-7cee-1f2b3b\' place 1818'],
      ['Error: Animation "http://m.x.com//asset/?id=180435571&serverplaceid=7" failed to load', 'Error: Animation "http://m.x.com//asset/?id=180435571&serverplaceid=7" failed to load'],
    ];
    for (const [line, wanted] of lines) assert.strictEqual(scrub(line), wanted);
    assert.strictEqual(scrub(lines.map(([line]) => line).join('\r\n')), lines.map(([, wanted]) => wanted).join('\r\n'));
  });

  const sender = (options = {}) => {
    const root = folder({ 'launcher.log': '2026-12-01 10:00:00  launcher Launcher 2.5.0 started (old).\nold\n2026-12-31 10:00:00  launcher Launcher 3.0.0 started (new).\nJoining as jane\n' });
    const [dir, game] = [path.join(root, 'unsent'), path.join(root, 'game')];
    fs.mkdirSync(game);
    const sent = [];
    const state = { on: true, fail: null };
    const make = () => logSender(Object.assign({
      dir, launcherLog: () => path.join(root, 'launcher.log'), gameLogDirs: () => [game], version: '3.0.0', system: 'Windows 10', settleMs: 0, on: () => state.on, scrub: scrubber({ names: ['jane'] }),
      post: async (bytes) => { if (state.fail) throw state.fail; assert.ok(bytes.length <= logSender.PACKED_MAX); sent.push(JSON.parse(zlib.gunzipSync(bytes))); },
    }, options));
    return Object.assign(state, { root, dir, game, sent, make, left: () => fs.readdirSync(dir).filter((name) => name.endsWith('.gz')) });
  };

  test('logs: after a game the launcher\'s log of this run and the game\'s own go out, cleaned', async () => {
    const kit = sender();
    const logs = kit.make();
    fs.writeFileSync(path.join(kit.game, 'log_00AAA_1.txt'), 'an older game');
    fs.utimesSync(path.join(kit.game, 'log_00AAA_1.txt'), 1, 1);
    const startedAt = Date.now();
    fs.writeFileSync(path.join(kit.game, 'log_1B2C3_1.txt'), 'Connecting to 203.0.113.9|53640');
    fs.writeFileSync(path.join(kit.game, 'log_1B2C3_2.txt'), 'second');
    fs.writeFileSync(path.join(kit.game, 'log_1B2C3 0, 300, 0, 138971.Crash.dmp'), 'memory');
    await logs.game({ startedAt, seconds: 61.4, code: 3221225477, stopped: false, problem: null, game: { placeId: 1818, name: 'Crossroads' } });
    const [entry] = kit.sent;
    assert.deepStrictEqual([entry.kind, entry.end, entry.code, entry.seconds, entry.game, entry.version], ['game', 'crashed', 3221225477, 61, { placeId: '1818', name: 'Crossroads' }, '3.0.0']);
    assert.strictEqual(entry.launcherLog, '2026-12-31 10:00:00  launcher Launcher 3.0.0 started (new).\nJoining as <user>\n');
    assert.strictEqual(entry.gameLog, '--- log_1B2C3_1.txt\nConnecting to <address>|53640\n--- log_1B2C3_2.txt\nsecond');
    assert.deepStrictEqual(kit.left(), []);
    await logs.game({ startedAt: Date.now() + 60000, seconds: 1, code: 0, stopped: false, problem: null, game: null });
    assert.deepStrictEqual([kit.sent[1].end, kit.sent[1].gameLog], ['closed', '']);
  });

  test('logs: long ones are cut in the middle, and never more than the server takes', async () => {
    const kit = sender();
    fs.writeFileSync(path.join(kit.game, 'log_1B2C3_1.txt'), `FIRST ${require('crypto').randomBytes(3 * 1048576).toString('base64').replace(/(.{30})/g, '$1 ')} LAST`);
    await kit.make().game({ startedAt: Date.now() - 1000, seconds: 5, code: 0, stopped: true, problem: null, game: null });
    assert.ok(/LAST$/.test(kit.sent[0].gameLog));
    assert.ok(kit.sent[0].gameLog.length < 800 * 1024);
  });

  test('logs: without a connection they wait, for 2 hours; switched off nothing is kept or sent', async () => {
    const kit = sender();
    let logs = kit.make();
    kit.fail = Object.assign(new Error('away'), { offline: true });
    for (let n = 0; n < 8; n += 1) { await logs.failed('join', `why ${n}`); await new Promise((resolve) => setTimeout(resolve, 3)); }
    assert.strictEqual(kit.left().length, 5);
    await logs.failed('join', 'why 7'); // the same again
    assert.strictEqual(kit.left().length, 5);
    fs.renameSync(path.join(kit.dir, kit.left()[0]), path.join(kit.dir, `${Date.now() - 3 * HOUR}.gz`));
    kit.fail = null;
    logs = kit.make();
    await logs.started();
    assert.deepStrictEqual(kit.sent.map((entry) => entry.problem), ['why 4', 'why 5', 'why 6', 'why 7']);
    assert.deepStrictEqual(kit.left(), []);
    kit.on = false;
    await logs.failed('launcher', 'off');
    assert.deepStrictEqual([kit.sent.length, kit.left().length], [4, 0]);
    kit.on = true;
    // The server does not take it: not tried again.
    kit.fail = Object.assign(new Error('too old'), { status: 404 });
    await logs.failed('launcher', 'old server');
    assert.deepStrictEqual(kit.left(), []);
  });

  test('logs: a launcher that did not close as it should says so at the next start', async () => {
    const kit = sender();
    const first = kit.make();
    await first.started();
    assert.strictEqual(kit.sent.length, 0);
    await kit.make().started();
    assert.deepStrictEqual([kit.sent[0].kind, kit.sent[0].end], ['launcher', 'crashed']);
    const third = kit.make();
    third.closing();
    await kit.make().started();
    assert.strictEqual(kit.sent.length, 1);
    // The PC was shut down meanwhile: no crash.
    const before = new Date(Date.now() - os.uptime() * 1000 - 60000);
    fs.utimesSync(path.join(kit.dir, 'running'), before, before);
    await kit.make().started();
    assert.strictEqual(kit.sent.length, 1);
  });

  test('logs on the server: a line for each, the texts apart, deleted after 2 hours also after a restart', async () => {
    const dir = path.join(folder(), 'client-logs');
    let time = Date.now();
    const make = () => clientLogs({ dir, now: () => time });
    const logs = make();
    assert.deepStrictEqual(await logs.add(packed({ problem: 'a\nb', code: -5, seconds: 7, game: { placeId: '1818', name: 'Crossroads' }, extra: 1 }), { from: '1.2.3.4', player: { userId: 12, name: 'Someone' } }), { ok: true });
    time += HOUR;
    await logs.add(packed({ kind: 'nonsense', end: 'nonsense', gameLog: 'x'.repeat(1000) }), { from: '1.2.3.4' });
    const [guest, player] = logs.all();
    assert.deepStrictEqual([player.name, player.userId, player.end, player.problem, player.code, player.game.name, player.version], ['Someone', 12, 'closed', 'a b', -5, 'Crossroads', '3.0.0']);
    assert.deepStrictEqual([guest.name, guest.userId, guest.kind, guest.end], ['Guest', null, 'launcher', 'failed']);
    assert.ok(!JSON.stringify(logs.all()).includes('1.2.3.4'), 'no addresses');
    assert.ok(!fs.readdirSync(dir).some((name) => fs.readFileSync(path.join(dir, name)).includes('1.2.3.4')));
    assert.strictEqual((await logs.read(guest.id)).gameLog.length, 1000);
    assert.strictEqual(await logs.read('0'.repeat(16)), null);
    assert.ok(/Player: {3}Someone \(12\)/.test(clientLogs.asText(await logs.read(player.id))));
    time += HOUR + 1000;
    const after = make();
    assert.deepStrictEqual(after.all().map((entry) => entry.id), [guest.id]);
    time += HOUR;
    make().tidy();
    assert.deepStrictEqual(fs.readdirSync(dir), []);
    for (const bad of [Buffer.from('no'), zlib.gzipSync('[]'), zlib.gzipSync('{}'), zlib.gzipSync(Buffer.alloc(9 * 1048576, 32))]) assert.strictEqual((await logs.add(bad, { from: 'a' })).status, 400);
  });

  test('logs on the server: nobody fills the disk, and a flood costs only the one who sends it', async () => {
    const dir = path.join(folder(), 'client-logs');
    let time = Date.now();
    const logs = clientLogs({ dir, now: () => { time += 1; return time; }, each: 4, most: 10 });
    for (let n = 0; n < 9; n += 1) await logs.add(packed({}), { from: 'a', player: { userId: 1, name: 'Flood' } });
    assert.strictEqual(logs.all().length, 4);
    for (const from of ['b', 'c', 'd']) await logs.add(packed({ problem: from }), { from });
    for (let n = 0; n < 9; n += 1) await logs.add(packed({}), { from: 'e' });
    const all = logs.all();
    assert.strictEqual(all.length, 10);
    assert.deepStrictEqual(all.filter((entry) => entry.problem).map((entry) => entry.problem).sort(), ['b', 'c', 'd']);
    assert.strictEqual(fs.readdirSync(dir).length, 20);
    const small = clientLogs({ dir: path.join(folder(), 'x'), each: 100, most: 100, mostBytes: 5000 });
    for (let n = 0; n < 30; n += 1) await small.add(packed({}), { from: `${n}` });
    assert.ok(small.all().length > 2 && small.all().length < 10);
  });

  test('logs on the server: sent by anybody, read with the host key only', async () => {
    const answers = [];
    const kit = { send: (ctx, status, headers, body) => answers.push({ status, headers, body: String(body) }), sendJson: (ctx, status, body) => answers.push({ status, body }) };
    const admin = require(path.join(LIB, 'admin.js'));
    const { allowed } = admin;
    admin.allowed = (ctx) => ctx.host === true;
    try {
      const logs = clientLogs({ dir: path.join(folder(), 'client-logs') });
      const routes = clientLogs.routes(kit, { playerFor: () => ({ userId: 5, name: 'A_b' }), logs });
      const ask = async (method, url, more) => {
        const [, handler] = routes.find(([pattern]) => pattern.test(url));
        await handler(Object.assign({ method, remote: '9.9.9.9', body: async () => packed({}) }, more), routes.find(([pattern]) => pattern.test(url))[0].exec(url));
        return answers.pop();
      };
      assert.deepStrictEqual((await ask('POST', 'api/launcher/logs')).body, { ok: true });
      assert.strictEqual((await ask('GET', 'api/launcher/logs')).status, 405);
      for (const url of ['api/manage/client-logs', `api/manage/client-logs/${logs.all()[0].id}`, `api/manage/client-logs/${logs.all()[0].id}/file`]) assert.strictEqual((await ask('GET', url)).status, 403);
      const list = await ask('GET', 'api/manage/client-logs', { host: true });
      assert.deepStrictEqual([list.body.keepMinutes, list.body.logs.length, list.body.logs[0].name], [120, 1, 'A_b']);
      const file = await ask('GET', `api/manage/client-logs/${list.body.logs[0].id}/file`, { host: true });
      assert.ok(/attachment; filename="log-\d{8}-\d{4}-A_b\.txt"/.test(file.headers['Content-Disposition']));
      assert.strictEqual((await ask('GET', `api/manage/client-logs/${'0'.repeat(16)}`, { host: true })).status, 404);
    } finally {
      admin.allowed = allowed;
    }
  });
};
