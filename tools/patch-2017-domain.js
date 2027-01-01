'use strict';

// Points a 2017 program at a server's public names, so that it needs no local
// web proxy (the localhost. names) at all, or back at localhost.:
//
//   node tools/patch-2017-domain.js <exe> --domain rbx2017.com [--scheme https]
//   node tools/patch-2017-domain.js <exe> --local
//
// Run it last, after the other patches of that program. Beside the exe it sets
// AppSettings.xml's BaseUrl (http://m.<domain>/, as Roblox's was http; <scheme>
// for Studio) and, for the game client and Studio, writes ClientDirect.txt:
// <scheme>://m.<domain>/, the address the launcher starts the client with
// (lib/joining.js; http on Windows 7 and 8), and its sign that the program needs
// no proxy, and turns off the reports to Google in its ClientSettings. The
// strings and what they become are in Webserver/node/lib/addresses.js. Running
// it again changes nothing.
//
// Until 3.1.0 the domain had a second client next to the localhost. one
// (RobloxPlayerBetaDirect.exe, AppSettingD.xml): those two are removed.

const fs = require('fs');
const path = require('path');
const addresses = require('../Webserver/node/lib/addresses');

const OLD_FILES = ['RobloxPlayerBetaDirect.exe', 'AppSettingD.xml', 'ClientDomain.txt'];

function main(args) {
  const options = { scheme: 'https' };
  const files = [];
  while (args.length) {
    const arg = args.shift();
    if (arg === '--local') options.domain = null;
    else if (['--domain', '--scheme'].includes(arg) && args.length) options[arg.slice(2)] = args.shift().trim().toLowerCase();
    else files.push(arg);
  }
  if (files.length !== 1 || files[0].startsWith('--') || options.domain === undefined || !/^https?$/.test(options.scheme)) {
    throw new Error('usage: node tools/patch-2017-domain.js <exe> --domain <domain> [--scheme https|http], or <exe> --local');
  }
  const [exe] = files;
  const { domain, scheme } = options;
  const folder = path.dirname(path.resolve(exe));
  const said = [];

  const data = fs.readFileSync(exe);
  const program = addresses.programOf(data);
  const changes = addresses.point(data, domain, scheme);
  const settings = path.join(folder, 'AppSettings.xml');
  // Studio signs in on these pages, so it gets the scheme; Roblox's client had http.
  const text = addresses.pointSettings(fs.readFileSync(settings, 'latin1'), domain, program === 'studio' ? scheme : 'http');
  if (changes.length) fs.writeFileSync(exe, data);
  said.push(...changes);
  fs.writeFileSync(settings, text, 'latin1');
  said.push(/<BaseUrl>[^<]*<\/BaseUrl>/.exec(text)[0]);
  // The server asks for its settings; the client and Studio have a file.
  const flags = path.join(folder, 'ClientSettings', 'ClientAppSettings.json');
  if (program !== 'server' && fs.existsSync(flags)) {
    const now = JSON.parse(fs.readFileSync(flags, 'utf8'));
    const quiet = Object.assign({}, now, addresses.NO_ANALYTICS);
    if (JSON.stringify(quiet) !== JSON.stringify(now)) {
      fs.writeFileSync(flags, JSON.stringify(quiet));
      said.push('no reports to Google');
    }
  }
  if (program !== 'server') {
    const start = path.join(folder, 'ClientDirect.txt');
    if (domain === null) fs.rmSync(start, { force: true });
    else fs.writeFileSync(start, `${scheme}://m.${domain}/\n`);
    for (const name of OLD_FILES.filter((old) => fs.existsSync(path.join(folder, old)))) {
      fs.rmSync(path.join(folder, name));
      said.push(`removed ${name}`);
    }
  }
  return `${path.basename(exe)}: ${said.join('; ')}`;
}

try {
  console.log(main(process.argv.slice(2)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
