// Things players make, and the Library: the pages' calls, passed on to the
// game server's lib/storeapi.js with the visitor's session.
//
//   GET  /api/user-assets?type=11          yours; POST {type, name, description, file (base64), share}
//   GET|POST|DELETE /api/user-assets/<id>  POST {name?, description?, price?, forSale?, share?}
//   GET  /api/library?category=&search=&page=&by=&creator=, /api/library/<id>
//   POST|DELETE /api/library/<id>/take
//   GET  /api/user-asset/<id>/thumb|file?v=   its picture, or the file itself (a sound)
//   GET  /api/library/<id>/sound           a sound of Roblox's that is in the Library
//
// Pictures everybody may see are kept at the edge for 5 minutes, so what an
// admin takes down is soon gone. Yours that still wait for an admin
// (?own=1) come with your session and are never kept.
// Sounds come in the parts a browser asks for.
import { ask, reply, sessionOf } from './account.js';
import { cached, gameServer, image, json, SECURITY_HEADERS } from './edge.js';

// The largest file (10 MB) as base64, and the texts with it.
const MAX_UPLOAD = 14.5 * 1024 * 1024;
const MAX_BODY = 16 * 1024;
const MAX_SOUND = 8 * 1024 * 1024 + 1024;
const SHORT = 300;
const WEEK = 7 * 24 * 3600;

const ITEM = /^user-assets\/(\d{10})$/;
const FILE = /^user-asset\/(\d{10})\/(thumb|file)$/;
const LIBRARY_ITEM = /^library\/([1-9]\d{0,14})$/;
const TAKE = /^library\/([1-9]\d{0,14})\/take$/;
const SOUND = /^library\/([1-9]\d{0,14})\/sound$/;
// The numbers of things made here (the game server's lib/userassets.js).
export const madeHere = (id) => /^21[34]\d{7}$/.test(String(id));

// Changes only from this site's own pages, as in lib/account.js.
function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (origin) return origin === new URL(request.url).origin;
  return request.headers.get('Sec-Fetch-Site') === 'same-origin';
}

const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : undefined);
const flag = (value) => (typeof value === 'boolean' ? value : undefined);

// An address of the game server's -> the same under /api/ here. A key in it
// means that only the maker may see it.
function addressOf(value, kind) {
  const given = String(value || '');
  const query = new URLSearchParams(given.slice(given.indexOf('?') + 1));
  const id = query.get('assetId') || query.get('id') || '';
  if (!/^[1-9]\d{0,14}$/.test(id)) return null;
  if (!madeHere(id)) return kind === 'thumb' ? `/api/asset-thumb/${id}` : `/api/library/${id}/sound`;
  const version = /^[0-9a-z]{1,24}$/.test(query.get('v') || '') ? query.get('v') : '';
  return `/api/user-asset/${id}/${kind}?v=${version}${query.has('key') ? '&own=1' : ''}`;
}
const shown = (item) => (item && typeof item === 'object'
  ? Object.assign({}, item, { thumb: addressOf(item.thumb, 'thumb') }, item.file === undefined ? null : { file: addressOf(item.file, 'file') }) : item);

function answer(result, token) {
  if (result.status === 401) return reply({ error: 'Log in first.' }, 401, token ? '__Host-rbx2017=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax' : null);
  if (result.status === 404 && /unknown launcher request/i.test(String(result.data.error || ''))) return reply({ error: "The game server doesn't have this yet." }, 404);
  const data = Object.assign({}, result.data);
  if (Array.isArray(data.items)) data.items = data.items.map(shown);
  if (data.item) data.item = shown(data.item);
  return reply(data, result.status >= 500 ? 502 : result.status);
}

// The file goes through as it comes: reading 14 MB of JSON here would take
// longer than a function may run. The game server checks what is in it.
async function upload(context, token) {
  const { request } = context;
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') || '')) return reply({ error: 'Send JSON.' }, 415);
  const length = Number(request.headers.get('Content-Length') || 0);
  if (!(length > 0)) return reply({ error: 'Choose a file.' }, 411);
  if (length > MAX_UPLOAD) return reply({ error: 'Files can be up to 10 MB.' }, 413);
  return answer(await ask(context, 'POST', 'user-assets', { token, stream: request.body, timeoutMs: 90000 }), token);
}

async function readJson(request) {
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return null;
  const given = await request.text();
  if (given.length > MAX_BODY) return null;
  try {
    const body = JSON.parse(given || '{}');
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch (error) { return null; }
}

function soundType(bytes) {
  const head = new Uint8Array(bytes.slice(0, 4));
  if (head[0] === 0x4f && head[1] === 0x67 && head[2] === 0x67 && head[3] === 0x53) return 'audio/ogg';
  if ((head[0] === 0xff && (head[1] & 0xe0) === 0xe0) || (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33)) return 'audio/mpeg';
  return null;
}
async function sound(url, maxAge) {
  const response = await fetch(url, { headers: { 'User-Agent': 'rbx2017-site', Accept: '*/*' }, signal: AbortSignal.timeout(20000) });
  if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
  const none = { status: 404, type: 'text/plain; charset=utf-8', body: 'Not found', maxAge: SHORT };
  if (!response.ok || Number(response.headers.get('Content-Length') || 0) > MAX_SOUND) return none;
  const bytes = await response.arrayBuffer();
  const type = soundType(bytes);
  return type && bytes.byteLength <= MAX_SOUND ? { status: 200, type, body: bytes, maxAge } : none;
}

// What a player made is not kept for when the game server is down: this
// place would not hear of it if it was taken down.
export const noSpare = async (made) => Object.assign(await made, { spare: false });

// Browsers can only jump in a sound that comes in parts, and Safari plays no other.
async function inParts(context, response) {
  if (response.status !== 200 || !/^audio\//.test(response.headers.get('Content-Type') || '')) return response;
  const bytes = await response.arrayBuffer();
  const size = bytes.byteLength;
  const headers = new Headers(response.headers);
  headers.delete('Content-Length');
  headers.set('Accept-Ranges', 'bytes');
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(context.request.headers.get('Range') || '') || [];
  if (!from && !to) return new Response(bytes, { headers });
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  if (start > end) return new Response(null, { status: 416, headers: Object.assign({}, SECURITY_HEADERS, { 'Content-Range': `bytes */${size}`, 'Cache-Control': 'no-store' }) });
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  return new Response(bytes.slice(start, end + 1), { status: 206, headers });
}

// Something only its maker may see yet: with the session, never kept.
async function ownFile(context, id, path) {
  const token = sessionOf(context.request);
  if (!token) return reply({ error: 'Log in first.' }, 401);
  let response = null;
  try {
    response = await fetch(`${gameServer(context.env)}/${path}`, { headers: { 'User-Agent': 'rbx2017-site', Accept: '*/*', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  } catch (error) { return reply({ error: 'The game server did not answer.' }, 502); }
  const type = String(response.headers.get('Content-Type') || '');
  if (!response.ok || !/^(?:image\/(?:png|jpeg)|audio\/(?:mpeg|ogg)|application\/octet-stream|text\/xml)/.test(type)) return reply({ error: 'Not found.' }, 404);
  return new Response(response.body, { status: 200, headers: Object.assign({}, SECURITY_HEADERS, { 'Content-Type': /^text\/xml/.test(type) ? 'application/octet-stream' : type, 'Cache-Control': 'private, no-store' }) });
}

// What everybody may see comes from the edge; if there is nothing, and
// somebody is signed in, it may be theirs. For addresses that don't say so
// (/api/asset-thumb, /api/look: lib/account.js).
export async function publicOrOwn(context, id, path, produce) {
  const open = await produce();
  return open.status !== 200 && sessionOf(context.request) ? ownFile(context, id, path) : open;
}

const thumbPath = (id, size = '420') => `asset-thumbnail/image?assetId=${id}&width=${size}&height=${size}`;
export const thumbOf = (context, id, size) => publicOrOwn(context, id, thumbPath(id, size), () => cached(context, `/asset-thumb/${id}/${size}`, () => noSpare(image(`${gameServer(context.env)}/${thumbPath(id, size)}`, SHORT))));

async function madeFile(context, id, kind) {
  const query = new URL(context.request.url).searchParams;
  const path = kind === 'thumb' ? thumbPath(id) : `asset/?id=${id}`;
  if (query.get('own') === '1') return ownFile(context, id, path);
  const version = /^[0-9a-z]{1,24}$/.test(query.get('v') || '') ? query.get('v') : '';
  const url = `${gameServer(context.env)}/${path}`;
  return cached(context, `/user-asset/${id}/${kind}?v=${version}`, () => noSpare(kind === 'thumb' ? image(url, SHORT) : sound(url, SHORT)));
}

// Only sounds that are in the Library: this is no way around for others.
async function librarySound(context, id) {
  if (madeHere(id)) return madeFile(context, id, 'file');
  return cached(context, `/library-sound/${id}`, async () => {
    const found = await ask(context, 'GET', `library/${id}`);
    if (found.status >= 500) throw new Error(`HTTP ${found.status}`);
    if (found.status !== 200 || !found.data.item || found.data.item.type !== 3) return { status: 404, type: 'text/plain; charset=utf-8', body: 'Not found', maxAge: SHORT };
    return sound(`${gameServer(context.env)}/asset/?id=${id}`, WEEK);
  });
}

// Handles the store's routes -> a Response, or null for other routes.
export async function storeRoute(context, route) {
  if (!/^(?:user-assets?|library)(?:\/|$)/.test(route)) return null;
  const { request } = context;
  const { method } = request;
  const reading = method === 'GET' || method === 'HEAD';
  const token = sessionOf(request);
  let match;
  if ((match = FILE.exec(route))) return reading ? inParts(context, await madeFile(context, match[1], match[2])) : json({ error: 'Use GET.' }, 405);
  if ((match = SOUND.exec(route))) return reading ? inParts(context, await librarySound(context, match[1])) : json({ error: 'Use GET.' }, 405);

  if (reading) {
    const asked = new URL(request.url).searchParams;
    if (route === 'library') {
      const query = new URLSearchParams();
      for (const [key, rule] of [['category', /^[a-z]{1,20}$/], ['by', /^[a-z]{1,10}$/], ['page', /^\d{1,3}$/], ['creator', /^[^\u0000-\u001f]{1,50}$/]]) {
        const value = (asked.get(key) || '').trim();
        if (rule.test(value)) query.set(key, value);
      }
      const words = (asked.get('search') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (words) query.set('search', words);
      return answer(await ask(context, 'GET', `library?${query}`, { token, timeoutMs: 25000 }), token);
    }
    if (LIBRARY_ITEM.test(route) || ITEM.test(route)) return answer(await ask(context, 'GET', route, { token, timeoutMs: 20000 }), token);
    if (route !== 'user-assets') return reply({ error: 'Not found.' }, 404);
    if (!token) return reply({ error: 'Log in first.' }, 401);
    const type = asked.get('type') || '';
    return answer(await ask(context, 'GET', `user-assets${/^\d{1,2}$/.test(type) ? `?type=${type}` : ''}`, { token }), token);
  }

  if (method !== 'POST' && method !== 'DELETE') return reply({ error: 'Use GET, POST or DELETE.' }, 405);
  if (!sameOrigin(request)) return reply({ error: 'Do this from this site.' }, 403);
  if (!token) return reply({ error: 'Log in first.' }, 401);
  if (route === 'user-assets') return method === 'POST' ? upload(context, token) : reply({ error: 'Use POST.' }, 405);
  if (TAKE.test(route) || (ITEM.test(route) && method === 'DELETE')) return answer(await ask(context, method, route, { token, body: method === 'POST' ? {} : null, timeoutMs: 20000 }), token);
  if (ITEM.test(route)) {
    const body = await readJson(request);
    if (!body) return reply({ error: 'That was too long.' }, 400);
    return answer(await ask(context, 'POST', route, { token, body: {
      name: text(body.name, 200), description: text(body.description, 4000), forSale: flag(body.forSale), share: flag(body.share),
      // null, not left out: the game server then says what prices can be.
      price: body.price === undefined || Number.isInteger(body.price) ? body.price : -1,
    } }), token);
  }
  return reply({ error: 'Not found.' }, 404);
}
