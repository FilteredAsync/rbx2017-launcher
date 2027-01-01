'use strict';

// Taking private things out of a log (src/app/scrub.cpp) against the old
// launcher's scrub.js: the same text has to come out.
//   node Player/test/scrub.js <radon-test program> [a log of your own ...]
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const program = path.resolve(process.argv[2]);
const names = ['janedoe', "JANE'S-PC", 'Zoe+K'];
const home = 'D:\\People\\jane';
const made = [
  'joining https://m.example.com/game/placelauncher.ashx/?gameId=abc&ticket=0954ee86b2ef&connect=direct',
  '?t=abcd&sig=Zm9v%3D&code=9&placeId=12', 'next=%3Ft%3Dsecret%26k%3Dabc%22 and %253Fkey%253Dabc%2526x',
  'Cookie: a=b; .ROBLOSECURITY=_|WARNING:-DO-NOT-SHARE-THIS.--Sharing|_ABC"; x', 'set-cookie : session=1', 'Authorization: Bearer abcdefghijklmnop.qrst', 'authorization=basic QWxhZGRpbjpvcGVu;',
  '{"token":"abc","accessKey" : "x y z","n":5,"host_key":\'q\'}', '{\\"password\\":\\"hunter2\\"}', 'password: hunter22, api-key = abcdefg; session_id=12 token: abc', 'the ticket: none was there', 'https://discord.com/api/webhooks/123/abc-DEF "x"',
  'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSM x', 'hash 0123456789abcdef0123456789ABCDEF, 0123456789abcdef0123456789abcde', 'id AbCdefghijklmnopqrstuvwxyz0123456789_-ABCDEFG.', 'abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz stays',
  'C:\\Users\\jane doe\\AppData\\x.txt C:\\\\Users\\\\bob\\\\a C:/Users/Public/x /home/bob/x a/home/bob C%3A%5CUsers%5Cjane%5CApp', 'D:\\People\\jane\\Games D:/People/Jane/x D%3A%5CPeople%5Cjane', 'by JaneDoe and janedoe2, JANE\'S-PC; zoe+k or Zoe%2BK',
  'mail a.b+c@mail.example.co.uk, a%40b.com a@b', '10.0.0.5:53640 127.0.0.1:80 0.0.0.0 1.2.3.4.5 300.1.1.1 203.0.113.2, v0.300.0.138971 8.8.8.8x', 'https://203-0-113-7.sslip.io/a 203.0.113.7.nip.io', '00:1a:2b:3c:4d:5e 00-1A-2B-3C-4D-5E', 'fe80::1ff:fe23:4567:890a ::1 2001:db8::1 12:34:56 06:14:27 ::ffff:10.0.0.1 a::b', 'plain words, 100 % fine: nothing here = nothing',
];
const files = [path.join(os.tmpdir(), `radon-scrub-${process.pid}.txt`), ...process.argv.slice(3)];
fs.writeFileSync(files[0], `${made.join('\n')}\n${made.join('\r\n')}`);
const scrub = require('../../Launcher/scrub')({ names, home });
let wrong = 0;
for (const file of files) {
  const want = scrub(fs.readFileSync(file, 'utf8')).split('\n');
  const began = Date.now();
  const got = spawnSync(program, ['scrub', file, home, ...names], { maxBuffer: 1 << 28 }).stdout.toString('utf8').split('\n').map((line) => line.replace(/\r+$/, ''));
  const wanted = want.map((line) => line.replace(/\r$/, ''));
  let differ = 0;
  for (let i = 0; i < Math.max(got.length, wanted.length); i += 1) if (got[i] !== wanted[i]) { differ += 1; if (differ < 6) console.log(`${i}\n  want ${wanted[i]}\n  got  ${got[i]}`); }
  console.log(`${path.basename(file)}: ${wanted.length} lines, ${differ} differ, ${Date.now() - began} ms`);
  wrong += differ;
}
fs.rmSync(files[0]);
process.exitCode = wrong ? 1 : 0;
