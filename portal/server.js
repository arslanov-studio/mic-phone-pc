'use strict';
/*
 * Телефон как микрофон: сервер портала.
 * Регистрация, одобрение по дням, сигнализация WebRTC, приём чистой дорожки с телефона.
 * Зависимость одна: ws. SQLite встроен в Node.js (node:sqlite).
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { DatabaseSync } = require('node:sqlite');
const { WebSocketServer } = require('ws');

const scrypt = promisify(crypto.scrypt);

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const COOKIE_NAME = 'micportal_sid';
const COOKIE_SECURE = process.env.COOKIE_SECURE !== '0';
const TRUST_PROXY = process.env.TRUST_PROXY !== '0';
const MAX_UPLOAD = (Number(process.env.MAX_UPLOAD_MB) || 1024) * 1024 * 1024;
const SESSION_TTL = 12 * 3600e3;
const CODE_TTL = 10 * 60e3;
const FILE_TTL = 2 * 3600e3;
const AFTER_DOWNLOAD_TTL = 10 * 60e3;
const ICE_SERVERS = (() => {
  try { const v = JSON.parse(process.env.ICE_SERVERS || '[]'); return Array.isArray(v) ? v : []; }
  catch { console.warn('ICE_SERVERS: неверный JSON, игнорирую'); return []; }
})();

fs.mkdirSync(path.join(DATA_DIR, 'tmp'), { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'portal.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    pass TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'user',
    approved INTEGER NOT NULL DEFAULT 0,
    blocked INTEGER NOT NULL DEFAULT 0,
    until INTEGER,
    created INTEGER NOT NULL,
    last_login INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessions (
    hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT ''
  );
`);

const Q = {
  userById: db.prepare('SELECT * FROM users WHERE id = ?'),
  userByLogin: db.prepare('SELECT * FROM users WHERE login = ?'),
  userByEmail: db.prepare('SELECT id FROM users WHERE email = ?'),
  insertUser: db.prepare('INSERT INTO users (login,email,pass,note,role,approved,blocked,until,created) VALUES (?,?,?,?,?,?,0,NULL,?)'),
  allUsers: db.prepare('SELECT id,login,email,note,role,approved,blocked,until,created,last_login FROM users ORDER BY created DESC'),
  setAccess: db.prepare('UPDATE users SET approved = 1, blocked = 0, until = ? WHERE id = ?'),
  setBlocked: db.prepare('UPDATE users SET blocked = 1 WHERE id = ?'),
  deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
  touchLogin: db.prepare('UPDATE users SET last_login = ? WHERE id = ?'),
  insertSession: db.prepare('INSERT INTO sessions (hash,user_id,expires) VALUES (?,?,?)'),
  sessionByHash: db.prepare('SELECT user_id, expires FROM sessions WHERE hash = ?'),
  deleteSession: db.prepare('DELETE FROM sessions WHERE hash = ?'),
  deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
  purgeSessions: db.prepare('DELETE FROM sessions WHERE expires < ?'),
  adminCount: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'"),
  audit: db.prepare('INSERT INTO audit (ts,actor,action,target) VALUES (?,?,?,?)'),
};

const log = (actor, action, target = '') => Q.audit.run(Date.now(), actor, action, target);

/* ---------- пользователи и пароли ---------- */
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return 's1$' + salt.toString('hex') + '$' + key.toString('hex');
}
const DUMMY = 's1$' + '00'.repeat(16) + '$' + '00'.repeat(64);
async function verifyPassword(pw, stored) {
  const [v, saltHex, keyHex] = String(stored).split('$');
  if (v !== 's1') return false;
  const key = await scrypt(pw, Buffer.from(saltHex, 'hex'), 64);
  const want = Buffer.from(keyHex, 'hex');
  return want.length === key.length && crypto.timingSafeEqual(key, want);
}

function endOfDay(ms) { const d = new Date(ms); d.setHours(23, 59, 59, 999); return d.getTime(); }
function statusOf(u) {
  if (u.blocked) return 'blocked';
  if (!u.approved) return 'pending';
  if (u.until && u.until < Date.now()) return 'expired';
  return 'active';
}
const publicUser = (u) => ({ id: u.id, login: u.login, email: u.email, note: u.note, role: u.role, status: statusOf(u), until: u.until, created: u.created, lastLogin: u.last_login });

async function bootstrapAdmin() {
  if (Q.adminCount.get().n > 0) return;
  const login = (process.env.ADMIN_LOGIN || '').toLowerCase();
  const pass = process.env.ADMIN_PASSWORD || '';
  if (!login || pass.length < 8) {
    console.warn('Администратора нет. Задайте ADMIN_LOGIN и ADMIN_PASSWORD (от 8 символов) и перезапустите контейнер.');
    return;
  }
  const email = (process.env.ADMIN_EMAIL || login + '@localhost.invalid').toLowerCase();
  Q.insertUser.run(login, email, await hashPassword(pass), 'Администратор', 'admin', 1, Date.now());
  log('system', 'admin-created', login);
  console.log('Создан администратор:', login);
}

/* ---------- сессии, cookie ---------- */
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function parseCookies(h) {
  const out = {};
  String(h || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
function userFromReq(req) {
  const tok = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!tok) return null;
  const s = Q.sessionByHash.get(sha(tok));
  if (!s || s.expires < Date.now()) return null;
  return Q.userById.get(s.user_id) || null;
}
function setSessionCookie(res, token, maxAgeSec) {
  const parts = [`${COOKIE_NAME}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

/* ---------- ограничения частоты ---------- */
const hits = new Map();
function over(key, max, windowMs) {
  const now = Date.now();
  let e = hits.get(key);
  if (!e || e.reset < now) { e = { n: 0, reset: now + windowMs }; hits.set(key, e); }
  e.n += 1;
  return e.n > max;
}
const peek = (key, max) => { const e = hits.get(key); return !!e && e.reset > Date.now() && e.n >= max; };
function clientIp(req) {
  if (TRUST_PROXY) {
    const x = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (x) return x;
  }
  return req.socket.remoteAddress || '?';
}

/* ---------- HTTP-помощники ---------- */
const json = (res, code, obj) => {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
};
const fail = (res, code, error) => json(res, code, { error });
function readJson(req, limit = 10000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('big'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('json'), { status: 400 })); } });
    req.on('error', reject);
  });
}
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === (req.headers['x-forwarded-host'] || req.headers.host); } catch { return false; }
}
function csrfOk(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  return req.headers['x-requested-with'] === 'mic' && sameOrigin(req);
}

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'microphone=(self), display-capture=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/* ---------- сеансы связи (код → телефон и компьютер) ---------- */
const sessions = new Map();
function dropSession(s) {
  if (s.file) fs.promises.unlink(s.file.path).catch(() => {});
  [s.pc, s.phone].forEach((w) => { if (w && w.readyState === 1) w.close(4001, 'ended'); });
  sessions.delete(s.code);
}
function newSession(userId) {
  for (const s of [...sessions.values()]) if (s.userId === userId) dropSession(s);
  let code;
  do { code = String(crypto.randomInt(100000, 1000000)); } while (sessions.has(code));
  const s = { code, userId, created: Date.now(), joinBy: Date.now() + CODE_TTL, phoneJoined: false, pc: null, phone: null, file: null };
  sessions.set(code, s);
  return s;
}
const wsSend = (w, obj) => { if (w && w.readyState === 1) w.send(JSON.stringify(obj)); };

/* ---------- API ---------- */
const LOGIN_RE = /^[a-z0-9_.-]{3,24}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function api(req, res, url) {
  const p = url.pathname;
  const ip = clientIp(req);
  if (!csrfOk(req)) return fail(res, 403, 'Запрос отклонён: неверный источник.');

  if (p === '/api/me' && req.method === 'GET') {
    const u = userFromReq(req);
    return json(res, 200, { user: u ? publicUser(u) : null });
  }

  if (p === '/api/register' && req.method === 'POST') {
    if (over('reg:' + ip, 5, 3600e3)) return fail(res, 429, 'Слишком много заявок с этого адреса. Попробуйте позже.');
    const b = await readJson(req);
    if (b.website) return json(res, 200, { ok: true }); // поле-ловушка для ботов
    const login = String(b.login || '').trim().toLowerCase();
    const email = String(b.email || '').trim().toLowerCase();
    const pass = String(b.password || '');
    const note = String(b.note || '').trim().slice(0, 80);
    if (!LOGIN_RE.test(login)) return fail(res, 400, 'Логин: от 3 до 24 символов, латиница, цифры и _ . -');
    if (!EMAIL_RE.test(email) || email.length > 120) return fail(res, 400, 'Введите адрес почты, например name@example.com.');
    if (pass.length < 8 || pass.length > 200) return fail(res, 400, 'Пароль должен быть не короче 8 символов.');
    if (Q.userByLogin.get(login)) return fail(res, 409, 'Такой логин уже занят.');
    if (Q.userByEmail.get(email)) return fail(res, 409, 'Эта почта уже зарегистрирована.');
    Q.insertUser.run(login, email, await hashPassword(pass), note, 'user', 0, Date.now());
    log(login, 'register');
    return startSession(res, Q.userByLogin.get(login));
  }

  if (p === '/api/login' && req.method === 'POST') {
    const b = await readJson(req);
    const login = String(b.login || '').trim().toLowerCase();
    const k1 = 'lf:' + login + ':' + ip, k2 = 'lf:' + ip;
    if (peek(k1, 5) || peek(k2, 30)) return fail(res, 429, 'Слишком много неудачных попыток. Подождите 15 минут.');
    const u = Q.userByLogin.get(login);
    const ok = await verifyPassword(String(b.password || ''), u ? u.pass : DUMMY);
    if (!u || !ok) {
      over(k1, 5, 15 * 60e3); over(k2, 30, 15 * 60e3);
      return fail(res, 401, 'Неверный логин или пароль.');
    }
    Q.touchLogin.run(Date.now(), u.id);
    return startSession(res, u);
  }

  if (p === '/api/logout' && req.method === 'POST') {
    const tok = parseCookies(req.headers.cookie)[COOKIE_NAME];
    if (tok) Q.deleteSession.run(sha(tok));
    setSessionCookie(res, '', 0);
    return json(res, 200, { ok: true });
  }

  const user = userFromReq(req);
  if (!user) return fail(res, 401, 'Нужно войти.');

  /* админ */
  if (p === '/api/admin/users' && req.method === 'GET') {
    if (user.role !== 'admin') return fail(res, 403, 'Только для администратора.');
    return json(res, 200, { users: Q.allUsers.all().filter((u) => u.role !== 'admin').map(publicUser) });
  }
  let m = p.match(/^\/api\/admin\/users\/(\d+)\/(grant|block|delete)$/);
  if (m && req.method === 'POST') {
    if (user.role !== 'admin') return fail(res, 403, 'Только для администратора.');
    const target = Q.userById.get(Number(m[1]));
    if (!target || target.role === 'admin') return fail(res, 404, 'Пользователь не найден.');
    if (m[2] === 'grant') {
      const b = await readJson(req);
      const days = Number(b.days);
      if (!Number.isInteger(days) || days < 0 || days > 3650) return fail(res, 400, 'Число дней: от 1 до 3650, или 0 для бессрочного доступа.');
      const until = days === 0 ? null : endOfDay(Date.now() + days * 86400e3);
      Q.setAccess.run(until, target.id);
      log(user.login, 'grant ' + (days === 0 ? 'unlimited' : days + 'd'), target.login);
    } else if (m[2] === 'block') {
      Q.setBlocked.run(target.id);
      Q.deleteUserSessions.run(target.id);
      log(user.login, 'block', target.login);
    } else {
      Q.deleteUserSessions.run(target.id);
      for (const s of [...sessions.values()]) if (s.userId === target.id) dropSession(s);
      Q.deleteUser.run(target.id);
      log(user.login, 'delete', target.login);
    }
    return json(res, 200, { ok: true, user: Q.userById.get(target.id) ? publicUser(Q.userById.get(target.id)) : null });
  }

  /* функции для активных пользователей */
  if (statusOf(user) !== 'active') return fail(res, 403, 'Доступ закрыт или ещё не открыт.');

  if (p === '/api/config' && req.method === 'GET') return json(res, 200, { iceServers: ICE_SERVERS, maxUploadMb: MAX_UPLOAD / 1048576 });

  if (p === '/api/pair/new' && req.method === 'POST') {
    const s = newSession(user.id);
    return json(res, 200, { code: s.code, expiresAt: s.joinBy });
  }

  m = p.match(/^\/api\/upload\/(\d{6})$/);
  if (m && req.method === 'PUT') return upload(req, res, user, m[1]);

  m = p.match(/^\/api\/track\/(\d{6})$/);
  if (m && req.method === 'GET') return download(req, res, user, m[1]);

  return fail(res, 404, 'Не найдено.');
}

function startSession(res, u) {
  const token = crypto.randomBytes(32).toString('base64url');
  Q.insertSession.run(sha(token), u.id, Date.now() + SESSION_TTL);
  setSessionCookie(res, token, SESSION_TTL / 1000);
  return json(res, 200, { user: publicUser(u) });
}

const EXT = { 'audio/webm': 'webm', 'video/webm': 'webm', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav' };

async function upload(req, res, user, code) {
  const s = sessions.get(code);
  if (!s || s.userId !== user.id) return fail(res, 404, 'Сеанс не найден или завершён.');
  const len = Number(req.headers['content-length'] || 0);
  if (len > MAX_UPLOAD) return fail(res, 413, 'Файл слишком большой.');
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = EXT[type] || 'bin';
  const tmp = path.join(DATA_DIR, 'tmp', `${code}-${crypto.randomBytes(6).toString('hex')}.part`);
  let size = 0;
  const counter = new Transform({
    transform(chunk, _e, cb) {
      size += chunk.length;
      if (size > MAX_UPLOAD) cb(Object.assign(new Error('big'), { status: 413 })); else cb(null, chunk);
    },
  });
  try {
    await pipeline(req, counter, fs.createWriteStream(tmp));
  } catch (e) {
    fs.promises.unlink(tmp).catch(() => {});
    return fail(res, e.status || 500, e.status === 413 ? 'Файл слишком большой.' : 'Загрузка прервалась.');
  }
  if (!sessions.has(code)) { fs.promises.unlink(tmp).catch(() => {}); return fail(res, 410, 'Сеанс уже завершён.'); }
  const final = tmp.replace(/\.part$/, '.' + ext);
  await fs.promises.rename(tmp, final);
  if (s.file) fs.promises.unlink(s.file.path).catch(() => {});
  s.file = { path: final, type: type || 'application/octet-stream', ext, size, at: Date.now(), downloadedAt: 0 };
  wsSend(s.pc, { t: 'uploaded', size, ext });
  return json(res, 200, { ok: true, size });
}

function download(req, res, user, code) {
  const s = sessions.get(code);
  if (!s || s.userId !== user.id || !s.file) return fail(res, 404, 'Файл ещё не передан или уже удалён.');
  const f = s.file;
  res.writeHead(200, {
    'Content-Type': f.type, 'Content-Length': f.size, 'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="phone-track-${code}.${f.ext}"`,
  });
  const rs = fs.createReadStream(f.path);
  rs.on('error', () => res.destroy());
  res.on('finish', () => { f.downloadedAt = Date.now(); });
  rs.pipe(res);
}

/* ---------- статические файлы ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Метод не поддерживается.');
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return fail(res, 403, 'Нельзя.');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return fail(res, 404, 'Не найдено.');
    const ext = path.extname(file);
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size, 'Last-Modified': st.mtime.toUTCString(), 'Cache-Control': ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache' };
    const ims = req.headers['if-modified-since'];
    if (ims && new Date(ims) >= new Date(Math.floor(st.mtimeMs / 1000) * 1000)) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

/* Корневой сертификат для телефонов (публичный файл, кладётся мастером установки в /data/ca.crt) */
function serveCa(req, res) {
  const f = path.join(DATA_DIR, 'ca.crt');
  fs.stat(f, (err, st) => {
    if (err || !st.isFile()) return fail(res, 404, 'Сертификат не загружен.');
    res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Length': st.size, 'Content-Disposition': 'attachment; filename="ca.crt"', 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(f).pipe(res);
  });
}

/* ---------- HTTP-сервер ---------- */
const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/healthz') return json(res, 200, { ok: true });
    if (url.pathname === '/ca.crt') return serveCa(req, res);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    return serveStatic(req, res, url);
  } catch (e) {
    if (res.headersSent) return res.destroy();
    if (e && e.status) return fail(res, e.status, e.status === 413 ? 'Слишком большой запрос.' : 'Неверный запрос.');
    console.error(e);
    return fail(res, 500, 'Ошибка сервера.');
  }
});

/* ---------- WebSocket: сигнализация ---------- */
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  const u = url.pathname === '/ws' && sameOrigin(req) ? userFromReq(req) : null;
  if (!u || statusOf(u) !== 'active') { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return socket.destroy(); }
  wss.handleUpgrade(req, socket, head, (ws) => { ws.userId = u.id; ws.isAlive = true; wss.emit('connection', ws, req); });
});

wss.on('connection', (ws) => {
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    if (m.t === 'ping') return wsSend(ws, { t: 'pong', c: m.c, s: Date.now() });
    if (m.t === 'join') return join(ws, m);
    if (m.t === 'relay' && ws.session) {
      const peer = ws.role === 'pc' ? ws.session.phone : ws.session.pc;
      wsSend(peer, { t: 'relay', data: m.data });
    }
  });
  ws.on('close', () => {
    const s = ws.session;
    if (!s) return;
    if (s[ws.role] === ws) { s[ws.role] = null; wsSend(ws.role === 'pc' ? s.phone : s.pc, { t: 'peer', role: ws.role, state: 'left' }); }
  });
});

function join(ws, m) {
  const role = m.role === 'phone' ? 'phone' : 'pc';
  const code = String(m.code || '');
  const s = sessions.get(code);
  if (!s || s.userId !== ws.userId) {
    if (role === 'phone' && over('pair:' + ws.userId, 10, 600e3)) return wsSend(ws, { t: 'error', code: 'too-many' });
    return wsSend(ws, { t: 'error', code: 'no-session' });
  }
  if (role === 'phone' && !s.phoneJoined && Date.now() > s.joinBy) return wsSend(ws, { t: 'error', code: 'expired' });
  const old = s[role];
  if (old && old !== ws && old.readyState === 1) { old.session = null; old.close(4000, 'replaced'); }
  s[role] = ws; ws.session = s; ws.role = role;
  if (role === 'phone') s.phoneJoined = true;
  wsSend(ws, { t: 'joined', role, hasFile: !!s.file });
  const other = role === 'pc' ? s.phone : s.pc;
  wsSend(other, { t: 'peer', role, state: 'joined' });
  if (other) wsSend(ws, { t: 'peer', role: role === 'pc' ? 'phone' : 'pc', state: 'joined' });
}

/* ---------- фоновые задачи ---------- */
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
    const u = Q.userById.get(ws.userId);
    if (!u || statusOf(u) !== 'active') { wsSend(ws, { t: 'denied' }); ws.close(4403, 'denied'); }
  }
}, 30e3).unref();

setInterval(() => {
  const now = Date.now();
  Q.purgeSessions.run(now);
  for (const s of [...sessions.values()]) {
    const idle = !s.pc && !s.phone;
    const fileOld = s.file && (now - s.file.at > FILE_TTL || (s.file.downloadedAt && now - s.file.downloadedAt > AFTER_DOWNLOAD_TTL));
    if (fileOld) { fs.promises.unlink(s.file.path).catch(() => {}); s.file = null; }
    if ((idle && now - s.created > FILE_TTL) || now - s.created > 8 * 3600e3 || (!s.phoneJoined && now > s.joinBy + 60e3 && idle)) dropSession(s);
  }
  for (const [k, e] of hits) if (e.reset < now) hits.delete(k);
  fs.readdir(path.join(DATA_DIR, 'tmp'), (err, names) => {
    if (err) return;
    names.forEach((n) => {
      const f = path.join(DATA_DIR, 'tmp', n);
      fs.stat(f, (e, st) => { if (!e && now - st.mtimeMs > FILE_TTL && ![...sessions.values()].some((s) => s.file && s.file.path === f)) fs.unlink(f, () => {}); });
    });
  });
}, 60e3).unref();

/* ---------- запуск ---------- */
bootstrapAdmin().then(() => {
  server.listen(PORT, () => console.log(`mic-portal слушает порт ${PORT}, данные в ${DATA_DIR}`));
});

function shutdown() { server.close(); wss.close(); try { db.close(); } catch { /* уже закрыто */ } process.exit(0); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

module.exports = { statusOf, endOfDay };
