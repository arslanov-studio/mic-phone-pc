'use strict';
// Проверка API портала: регистрация, одобрение по дням, срок, сеанс, WebSocket, загрузка и скачивание дорожки.
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const WebSocket = require('ws');

const PORT = 3917, BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-test-'));
let pass = 0, failN = 0;
const ok = (c, name) => { if (c) { pass++; console.log('  ok   ' + name); } else { failN++; console.log('  FAIL ' + name); } };

class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, body, extra = {}) {
    const headers = { 'X-Requested-With': 'mic', ...(body !== undefined && !extra.raw ? { 'Content-Type': 'application/json' } : {}), ...(this.cookie ? { Cookie: this.cookie } : {}), ...(extra.headers || {}) };
    const r = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : (extra.raw ? body : JSON.stringify(body)) });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    const buf = Buffer.from(await r.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString()); } catch { /* не JSON */ }
    return { status: r.status, json, buf };
  }
  ws() { return new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: this.cookie } }); w.q = []; w.on('message', (d) => { const m = JSON.parse(d); const f = w.waiters && w.waiters.findIndex((x) => x.t === m.t); if (f >= 0) w.waiters.splice(f, 1)[0].r(m); else w.q.push(m); }); w.on('open', () => res(w)); w.on('error', rej); w.on('unexpected-response', (_q, r) => rej(Object.assign(new Error('http ' + r.statusCode), { code: r.statusCode }))); }); }
}
const next = (w, t, ms = 3000) => new Promise((res, rej) => { const i = w.q.findIndex((m) => m.t === t); if (i >= 0) return res(w.q.splice(i, 1)[0]); (w.waiters = w.waiters || []).push({ t, r: res }); setTimeout(() => rej(new Error('timeout ' + t)), ms); });

(async () => {
  const srv = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT, DATA_DIR: DATA, COOKIE_SECURE: '0', ADMIN_LOGIN: 'admin', ADMIN_PASSWORD: 'adminpass1', ADMIN_EMAIL: 'admin@example.com' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => srv.stdout.on('data', (d) => /слушает/.test(d) && r()));
  try {
    const anon = new Client(), anna = new Client(), adm = new Client();
    console.log('Основное');
    ok((await anon.req('GET', '/healthz')).json.ok, 'healthz');
    ok((await anon.req('GET', '/')).buf.toString().includes('Телефон как микрофон'), 'главная страница отдаётся');
    ok((await anon.req('GET', '/..%2fserver.js')).status !== 200, 'выход из public закрыт');

    console.log('Регистрация');
    ok((await anna.req('POST', '/api/register', { login: 'anna', email: 'bad', password: 'password1' })).status === 400, 'плохая почта отклонена');
    ok((await anna.req('POST', '/api/register', { login: 'anna', email: 'anna@example.com', password: 'short' })).status === 400, 'короткий пароль отклонён');
    let r = await anna.req('POST', '/api/register', { login: 'Anna', email: 'Anna@Example.com', password: 'password1', note: 'тест' });
    ok(r.status === 200 && r.json.user.status === 'pending', 'заявка создана, статус «ожидает»');
    ok((await new Client().req('POST', '/api/register', { login: 'anna', email: 'x@example.com', password: 'password1' })).status === 409, 'повтор логина отклонён');
    ok((await new Client().req('POST', '/api/register', { login: 'other', email: 'anna@example.com', password: 'password1' })).status === 409, 'повтор почты отклонён');
    ok((await anna.req('POST', '/api/pair/new')).status === 403, 'ожидающий не может создать сеанс');
    ok((await anna.req('GET', '/api/admin/users')).status === 403, 'не админ не видит список');
    ok((await anon.req('POST', '/api/login', { login: 'anna', password: 'password1' }, { headers: { 'X-Requested-With': '' } })).status === 403, 'CSRF: запрос без заголовка отклонён');
    ok((await anon.req('POST', '/api/login', { login: 'anna', password: 'password1' }, { headers: { Origin: 'https://evil.example' } })).status === 403, 'CSRF: чужой Origin отклонён');

    console.log('Админ и срок');
    r = await adm.req('POST', '/api/login', { login: 'admin', password: 'adminpass1' });
    ok(r.status === 200 && r.json.user.role === 'admin', 'вход администратора');
    r = await adm.req('GET', '/api/admin/users');
    const u = r.json.users.find((x) => x.login === 'anna');
    ok(u && u.status === 'pending' && u.email === 'anna@example.com', 'в списке заявка anna с почтой');
    ok((await adm.req('POST', `/api/admin/users/${u.id}/grant`, { days: 0.5 })).status === 400, 'дробное число дней отклонено');
    r = await adm.req('POST', `/api/admin/users/${u.id}/grant`, { days: 1 });
    const end = new Date(r.json.user.until);
    const tomorrow = new Date(Date.now() + 864e5);
    ok(r.json.user.status === 'active' && end.getHours() === 23 && end.getMinutes() === 59 && end.getDate() === tomorrow.getDate(), 'доступ на 1 день до 23:59 следующего дня');
    ok((await anna.req('GET', '/api/me')).json.user.status === 'active', 'anna теперь активна без повторного входа');

    console.log('Сеанс, WebSocket, дорожка');
    r = await anna.req('POST', '/api/pair/new');
    const code = r.json.code; ok(/^\d{6}$/.test(code), 'код из шести цифр');
    const pc = await anna.ws(); pc.send(JSON.stringify({ t: 'join', role: 'pc', code }));
    ok((await next(pc, 'joined')).role === 'pc', 'компьютер вошёл в сеанс');
    const bad = await anna.ws(); bad.send(JSON.stringify({ t: 'join', role: 'phone', code: '000000' }));
    ok((await next(bad, 'error')).code === 'no-session', 'неверный код отклонён'); bad.close();
    const ph = await anna.ws(); ph.send(JSON.stringify({ t: 'join', role: 'phone', code }));
    await next(ph, 'joined'); ok((await next(pc, 'peer')).state === 'joined', 'компьютер видит телефон');
    ph.send(JSON.stringify({ t: 'ping', c: 7 })); const pong = await next(ph, 'pong'); ok(pong.c === 7 && Math.abs(pong.s - Date.now()) < 2000, 'ping и время сервера');
    ph.send(JSON.stringify({ t: 'relay', data: { k: 'offer', sdp: 'x' } }));
    ok((await next(pc, 'relay')).data.k === 'offer', 'сообщение телефон → компьютер');
    const other = new Client(); await other.req('POST', '/api/register', { login: 'eve', email: 'eve@example.com', password: 'password1' }, { headers: { 'X-Forwarded-For': '10.0.0.9' } });
    const eu = (await adm.req('GET', '/api/admin/users')).json.users.find((x) => x.login === 'eve'); await adm.req('POST', `/api/admin/users/${eu.id}/grant`, { days: 7 });
    const ew = await other.ws(); ew.send(JSON.stringify({ t: 'join', role: 'phone', code })); ok((await next(ew, 'error')).code === 'no-session', 'чужой пользователь не входит по коду'); ew.close();
    const data = Buffer.alloc(300000, 7);
    const up = await anna.req('PUT', `/api/upload/${code}`, data, { raw: true, headers: { 'Content-Type': 'audio/webm;codecs=opus' } });
    ok(up.status === 200 && up.json.size === data.length, 'загрузка дорожки');
    ok((await next(pc, 'uploaded')).size === data.length, 'компьютер получил уведомление о файле');
    const dl = await anna.req('GET', `/api/track/${code}`); ok(dl.status === 200 && dl.buf.equals(data), 'скачанный файл совпадает');
    ok((await other.req('GET', `/api/track/${code}`)).status === 404, 'чужой файл не скачать');

    console.log('Срок и блокировка');
    const db = new DatabaseSync(path.join(DATA, 'portal.db')); db.prepare("UPDATE users SET until = ? WHERE login = 'anna'").run(Date.now() - 1000); db.close();
    ok((await anna.req('GET', '/api/me')).json.user.status === 'expired', 'после даты статус «истёк»');
    ok((await anna.req('POST', '/api/pair/new')).status === 403, 'истёкший не создаёт сеанс');
    let denied = false; try { await anna.ws(); } catch (e) { denied = e.code === 403; } ok(denied, 'истёкший не открывает WebSocket');
    await adm.req('POST', `/api/admin/users/${u.id}/grant`, { days: 0 });
    ok((await anna.req('GET', '/api/me')).json.user.status === 'active' && (await anna.req('GET', '/api/me')).json.user.until === null, 'продление: бессрочно');
    await adm.req('POST', `/api/admin/users/${u.id}/block`);
    ok((await anna.req('GET', '/api/me')).json.user === null, 'блокировка завершает сессии');
    r = await anna.req('POST', '/api/login', { login: 'anna', password: 'password1' }); ok(r.json.user.status === 'blocked', 'заблокированный видит статус при входе');

    console.log('Защита входа');
    const brute = new Client(); let last;
    for (let i = 0; i < 7; i++) last = await brute.req('POST', '/api/login', { login: 'admin', password: 'wrong' + i });
    ok(last.status === 429, 'после пяти неудач вход блокируется');
  } catch (e) { failN++; console.log('  FAIL исключение: ' + e.message); }
  srv.kill(); fs.rmSync(DATA, { recursive: true, force: true });
  console.log(`\nИтого: ${pass} ок, ${failN} ошибок`);
  process.exit(failN ? 1 : 0);
})();
