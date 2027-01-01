'use strict';

// Pictures that are Roblox's own: 2017's badge icons, Robux sign and Builders
// Club icons.
// They are only on the server (Webserver/node/art, which git leaves out);
// where one is missing, the pages draw a sign of their own.
//
//   GET api/launcher/art/<name>   robux.svg, badges/<key>.svg, club/<bc|tbc|obc>.svg (with
//                                 its letters), club/<...>-sign.svg (only the helmet),
//                                 both with -light for dark backgrounds

const path = require('path');
const core = require('./core');

const DIR = path.join(__dirname, '..', 'art');

// name: checked by the route in lib/launcherapi.js.
function serve(ctx, name, { sendJson, sendFile }) {
  if (ctx.method !== 'GET' && ctx.method !== 'HEAD') return sendJson(ctx, 405, { error: 'use GET' });
  const file = path.join(DIR, ...name.split('/'));
  if (!core.isFile(file)) return sendJson(ctx, 404, { error: 'This server has no such picture.' });
  return sendFile(ctx, file, {
    'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
  });
}

const has = (name) => core.isFile(path.join(DIR, ...name.split('/')));

module.exports = { serve, has };
