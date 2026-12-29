// Local preview of the site, close to how Cloudflare Pages serves it:
// public/ with clean URLs (/games -> games.html), _headers for every static
// file, 404.html for missing pages, and the functions/ routes run in Node.
// The functions talk to the live game server unless GAME_SERVER says
// otherwise. There is no edge cache here, so every /api call goes through.
// SITE_KEY, TURNSTILE_SITE_KEY, TURNSTILE_SECRET and ADS_CLIENT pass through
// like Cloudflare's environment variables; DEV_CLIENT_IP and DEV_COUNTRY
// stand in for the visitor's address and country, which Cloudflare adds
// (CF-Connecting-IP, CF-IPCountry).
//
//   node site/dev-server.mjs [port]        (default 8788)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.argv[2]) || 8788;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json',
};

// Only the "/*" block of _headers (the pages.dev one never applies here).
function staticHeaders() {
  const headers = {};
  let on = false;
  for (const line of fs.readFileSync(path.join(PUBLIC, '_headers'), 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) { on = line.trim() === '/*'; continue; }
    const at = line.indexOf(':');
    if (on && at > 0) headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return headers;
}

function fileFor(pathname) {
  const clean = decodeURIComponent(pathname).replace(/\\/g, '/');
  if (clean.split('/').some((part) => part === '..' || part.startsWith('_'))) return null;
  const candidates = clean === '/' ? ['index.html'] : clean.endsWith('/') ? [] : [clean.slice(1), `${clean.slice(1)}.html`];
  for (const candidate of candidates) {
    const file = path.join(PUBLIC, candidate);
    if (file.startsWith(PUBLIC) && fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

function serveStatic(request) {
  const url = new URL(request.url);
  if (url.pathname.endsWith('.html') && url.pathname !== '/404.html') {
    return new Response(null, { status: 308, headers: { Location: url.pathname.slice(0, -5) || '/' } });
  }
  const file = fileFor(url.pathname);
  const status = file ? 200 : 404;
  const chosen = file || path.join(PUBLIC, '404.html');
  return new Response(fs.readFileSync(chosen), {
    status,
    headers: Object.assign({ 'Content-Type': TYPES[path.extname(chosen)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }, staticHeaders()),
  });
}

// Keep in step with public/_routes.json: Cloudflare only runs functions for
// the paths listed there (others are 404 there, though they work here).
const ROUTES = [
  [/^\/api\/(.+)$/, 'functions/api/[[path]].js'],
  [/^\/games\/(.+)$/, 'functions/games/[[path]].js'],
  [/^\/catalog\/(.+)$/, 'functions/catalog/[[path]].js'],
  [/^\/users\/(.+)$/, 'functions/users/[[path]].js'],
  [/^\/groups\/(.+)$/, 'functions/groups/[[path]].js'],
  [/^\/forum\/(.+)$/, 'functions/forum/[[path]].js'],
  [/^\/library\/(.+)$/, 'functions/library/[[path]].js'],
  [/^\/download\/latest$/, 'functions/download/latest.js'],
  [/^\/download\/win7$/, 'functions/download/win7.js'],
  [/^\/download\/linux$/, 'functions/download/linux.js'],
];

// _redirects: "<from> <to> <status>"; the query goes along.
const REDIRECTS = fs.readFileSync(path.join(PUBLIC, '_redirects'), 'utf8').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#')).map((line) => line.split(/\s+/));

async function handle(request) {
  const url = new URL(request.url);
  const moved = REDIRECTS.find(([from]) => from === url.pathname);
  if (moved) return new Response(null, { status: Number(moved[2]) || 302, headers: { Location: moved[1] + url.search } });
  for (const [pattern, file] of ROUTES) {
    const match = pattern.exec(url.pathname);
    if (!match) continue;
    const module = await import(pathToFileURL(path.join(ROOT, file)).href);
    const context = {
      request,
      params: { path: match[1] ? match[1].split('/') : [] },
      env: {
        GAME_SERVER: process.env.GAME_SERVER,
        SITE_KEY: process.env.SITE_KEY,
        TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY,
        TURNSTILE_SECRET: process.env.TURNSTILE_SECRET,
        ADS_CLIENT: process.env.ADS_CLIENT,
        ASSETS: { fetch: (target) => serveStatic(new Request(new URL(String(target.url || target), url))) },
      },
      waitUntil() {},
      next: () => serveStatic(request),
    };
    return module.onRequest(context);
  }
  return serveStatic(request);
}

http.createServer(async (req, res) => {
  const started = Date.now();
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const headers = new Headers(req.headers);
    if (process.env.DEV_CLIENT_IP) headers.set('CF-Connecting-IP', process.env.DEV_CLIENT_IP);
    if (process.env.DEV_COUNTRY) headers.set('CF-IPCountry', process.env.DEV_COUNTRY);
    const hasBody = !['GET', 'HEAD'].includes(req.method);
    const request = new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined });
    const response = await handle(request);
    const body = req.method === 'HEAD' ? null : Buffer.from(await response.arrayBuffer());
    const out = Object.fromEntries(response.headers);
    const cookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
    if (cookies.length) out['set-cookie'] = cookies;
    res.writeHead(response.status, out);
    res.end(body);
    console.log(`${req.method} ${req.url} ${response.status} ${Date.now() - started}ms`);
  } catch (error) {
    console.error(`${req.method} ${req.url} failed:`, error);
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('dev server error');
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Radon site preview: http://localhost:${PORT}`));
