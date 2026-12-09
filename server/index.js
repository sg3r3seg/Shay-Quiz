import http from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game, HttpError } from './game.js';
import { createStore } from './store.js';

const env = process.env;
if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 8) {
  console.error('ADMIN_PASSWORD is required (at least 8 characters).');
  process.exit(1);
}
const SECRET = env.SESSION_SECRET || randomBytes(32).toString('hex');
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const store = createStore(env);
const game = new Game(await store.load());

// ---------- שמירה ----------
let dirty = false, saving = null, saveTimer = null;
async function flush() {
  clearTimeout(saveTimer); saveTimer = null;
  while (saving) await saving;
  if (!dirty) return;
  dirty = false;
  saving = store.save(game.s)
    .catch((e) => { console.error(e.message); dirty = true; schedule(3000); })
    .finally(() => { saving = null; });
  await saving;
}
function schedule(ms = 1000) { saveTimer ||= setTimeout(flush, ms); }

// ---------- זמן אמת (SSE) ----------
const clients = new Set();
let pushTimer = null, pushAt = 0, endTimer = null;
const frame = () => `data: ${JSON.stringify(game.publicState())}\n\n`;
// איחוד עדכונים: פעולות מנהל מגיעות מיד, הצבעות מקובצות כדי לחסוך תעבורה
function broadcast(delay = 150) {
  const at = Date.now() + delay;
  if (pushTimer && pushAt <= at) return;
  clearTimeout(pushTimer);
  pushAt = at;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    const f = frame();
    for (const c of clients) c.write(f);
  }, delay);
}
function changed(delay) {
  dirty = true; schedule(); broadcast(delay);
  clearTimeout(endTimer);
  const left = game.s.game.endsAt - Date.now();
  if (game.s.game.phase === 'question' && left > 0) endTimer = setTimeout(() => broadcast(0), left + 50);
}
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000).unref();

// ---------- אבטחה ----------
const sha = (v) => createHash('sha256').update(String(v)).digest();
const sign = (v) => createHmac('sha256', SECRET + env.ADMIN_PASSWORD).update(v).digest('base64url');
const makeSession = () => { const exp = String(Date.now() + 12 * 3600e3); return `${exp}.${sign(exp)}`; };
function isAdmin(req) {
  const [exp, mac] = String(req.headers.authorization || '').replace('Bearer ', '').split('.');
  return !!mac && Number(exp) > Date.now() && timingSafeEqual(sha(mac), sha(sign(exp)));
}
const hits = new Map();
function limit(req, bucket, max, windowMs) {
  // מאחורי פרוקסי של שירות האחסון הכתובת האחרונה ברשימה היא האמינה
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim();
  const key = `${bucket}:${ip}`, now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= max) throw new HttpError(429, 'יותר מדי ניסיונות, נסו שוב בעוד כמה דקות');
  list.push(now);
  hits.set(key, list);
}

const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; base-uri 'none'; form-action 'self'",
};
function json(res, status, body) {
  res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
async function readBody(req, max) {
  if (!String(req.headers['content-type']).startsWith('application/json')) throw new HttpError(415, 'JSON בלבד');
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw new HttpError(413, 'הבקשה גדולה מדי');
    chunks.push(c);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { throw new HttpError(400, 'JSON לא תקין'); }
  if (!body || typeof body !== 'object') throw new HttpError(400, 'JSON לא תקין');
  return body;
}

// ---------- API ----------
async function api(req, res, url) {
  const p = url.pathname.slice(5).split('/');
  const m = req.method;
  if (m === 'GET' && p[0] === 'state') return json(res, 200, game.publicState());
  if (m === 'GET' && p[0] === 'events') {
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 2000\n\n${frame()}`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  const body = m === 'GET' ? {} : await readBody(req, url.pathname === '/api/admin/restore' ? 5e6 : url.pathname === '/api/admin/media' ? 2e6 : 1e4);

  if (m === 'POST' && p[0] === 'join') {
    limit(req, 'join', 200, 10 * 60e3);
    const out = game.join(body.name); changed(1000);
    return json(res, 200, out);
  }
  if (p[0] === 'me' && m === 'GET') return json(res, 200, game.me(req.headers['x-viewer-token']));
  if (p[0] === 'vote' && m === 'POST') {
    game.vote(req.headers['x-viewer-token'], body.questionId, body.choice); changed(1000);
    return json(res, 200, { ok: true });
  }
  if (p[0] === 'friend' && p[1]) {
    const id = p[1];
    if (m === 'GET') { try { game.friend(id); } catch (e) { limit(req, 'badlink', 30, 10 * 60e3); throw e; } }
    if (m === 'GET') { const out = game.friendState(id); changed(); return json(res, 200, out); }
    if (p[2] === 'next') { const out = game.friendState(id, true); changed(); return json(res, 200, out); }
    if (p[2] === 'answer') { const out = game.friendAnswer(id, body.questionId, body.choice); changed(); return json(res, 200, out); }
  }

  if (p[0] === 'admin') {
    if (p[1] === 'login' && m === 'POST') {
      limit(req, 'login', 8, 10 * 60e3);
      if (!timingSafeEqual(sha(body.password), sha(env.ADMIN_PASSWORD))) throw new HttpError(401, 'סיסמה שגויה');
      return json(res, 200, { token: makeSession() });
    }
    if (!isAdmin(req)) throw new HttpError(401, 'נדרשת התחברות מנהל');
    const [, what, id, sub] = p;
    if (m === 'GET' && what === 'state') return json(res, 200, game.adminState());
    if (m === 'GET' && what === 'backup') return json(res, 200, game.s);
    if (m !== 'POST') throw new HttpError(404, 'לא נמצא');
    if (what === 'media') {
      const mid = game.uploadMedia(body);
      dirty = true;
      await flush();
      return json(res, 200, { id: mid });
    }
    if (what === 'question') {
      if (sub === 'delete') game.deleteQuestion(id);
      else if (sub === 'move') game.moveQuestion(id, body.dir);
      else game.saveQuestion(body, id);
    } else if (what === 'friend') {
      if (id) game.setFriend(id, sub); else game.addFriend(body.name);
    } else if (what === 'action') game.action(id, body);
    else if (what === 'settings') game.setSettings(body);
    else if (what === 'restore') game.restore(body);
    else throw new HttpError(404, 'לא נמצא');
    changed();
    await flush();
    return json(res, 200, game.adminState());
  }
  throw new HttpError(404, 'לא נמצא');
}

// ---------- מדיה (תמונות וקול), כולל Range עבור Safari ----------
function media(req, res, id) {
  const m = game.s.media[id];
  if (!m || req.method !== 'GET') { res.writeHead(404); return res.end(); }
  const buf = Buffer.from(m.data, 'base64');
  const hd = {
    'Content-Type': m.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (r && (r[1] || r[2])) {
    const start = r[1] === '' ? Math.max(0, buf.length - Number(r[2])) : Number(r[1]);
    const end = r[1] === '' || r[2] === '' ? buf.length - 1 : Math.min(Number(r[2]), buf.length - 1);
    if (start > end || start >= buf.length) { res.writeHead(416, { 'Content-Range': `bytes */${buf.length}` }); return res.end(); }
    res.writeHead(206, { ...hd, 'Content-Range': `bytes ${start}-${end}/${buf.length}`, 'Content-Length': end - start + 1 });
    return res.end(buf.subarray(start, end + 1));
  }
  res.writeHead(200, { ...hd, 'Content-Length': buf.length });
  res.end(buf);
}

// ---------- קבצים ----------
const PAGES = { '/': 'home', '/live': 'live', '/admin': 'admin', '/obs': 'obs' };
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
async function serve(res, pathname) {
  const page = PAGES[pathname] || (/^\/play\/friend\/[\w-]+$/.test(pathname) ? 'friend' : null);
  if (page) {
    const html = (await readFile(path.join(PUBLIC, 'index.html'), 'utf8')).replaceAll('__PAGE__', page);
    res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(html);
  }
  const name = path.basename(pathname);
  const type = TYPES[path.extname(name)];
  if (type && pathname === `/static/${name}`) {
    try {
      const data = await readFile(path.join(PUBLIC, name));
      res.writeHead(200, { ...HEADERS, 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
      return res.end(data);
    } catch { /* 404 */ }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') return json(res, 200, { ok: true, store: store.kind });
    if (url.pathname.startsWith('/media/')) return media(req, res, url.pathname.slice(7));
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    await serve(res, url.pathname);
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'שגיאת שרת' });
  }
});
server.listen(Number(env.PORT || 3000), () => console.log(`SHAY QUIZ on port ${server.address().port} (storage: ${store.kind})`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await flush(); process.exit(0); });
