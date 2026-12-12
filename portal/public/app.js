'use strict';
/* Телефон как микрофон: страницы портала. Все адреса относительные, поэтому портал работает и на корне, и за префиксом /mic/. */
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtDate = (ms) => new Date(ms).toLocaleDateString('ru-RU');
  const fmtSize = (b) => b >= 1048576 ? (b / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(b / 1024)) + ' КБ';
  const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
  const app = $('#app');
  const LABEL = { pending: 'Ожидает', active: 'Активен', expired: 'Истёк', blocked: 'Заблокирован' };
  const ERR = {
    'no-session': 'Такого сеанса нет. Проверьте код или создайте новый на компьютере.',
    'expired': 'Код истёк. Создайте новый сеанс на компьютере.',
    'too-many': 'Слишком много попыток. Подождите 10 минут.',
  };

  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }

  async function api(method, url, body) {
    const r = await fetch(url, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'mic' }, body: body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch { /* пустой ответ */ }
    if (!r.ok) throw Object.assign(new Error(j.error || 'Ошибка ' + r.status), { status: r.status });
    return j;
  }

  /* ---------- WebSocket ---------- */
  function wsUrl() { const u = new URL('ws', location.href.split('#')[0]); u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'; return u.href; }
  function openSock() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl());
      const h = {}; const pend = new Map(); let cid = 0; const backlog = [];
      const o = {
        ws, onclose: null,
        send(m) { if (ws.readyState === 1) ws.send(JSON.stringify(m)); },
        on(t, f) { h[t] = f; for (let i = 0; i < backlog.length;) { if (backlog[i].t === t) f(backlog.splice(i, 1)[0]); else i++; } },
        close() { o.onclose = null; try { ws.close(); } catch { /* закрыт */ } },
        get open() { return ws.readyState === 1; },
        request(m) {
          return new Promise((res, rej) => {
            const c = ++cid; const t = setTimeout(() => { pend.delete(c); rej(new Error('timeout')); }, 3000);
            pend.set(c, (v) => { clearTimeout(t); res(v); }); o.send({ ...m, c });
          });
        },
      };
      ws.onopen = () => resolve(o);
      ws.onerror = () => reject(new Error('Нет связи с сервером.'));
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (m.t === 'pong' && pend.has(m.c)) { pend.get(m.c)(m); pend.delete(m.c); return; }
        if (h[m.t]) h[m.t](m); else if (backlog.length < 50) backlog.push(m);
      };
      ws.onclose = (ev) => { if (o.onclose) o.onclose(ev); };
    });
  }
  function joinSock(role, code) {
    return openSock().then((s) => new Promise((res, rej) => {
      const t = setTimeout(() => { s.close(); rej(new Error('Сервер не ответил. Попробуйте ещё раз.')); }, 8000);
      s.on('joined', () => { clearTimeout(t); res(s); });
      s.on('error', (m) => { clearTimeout(t); s.close(); rej(new Error(ERR[m.code] || 'Не удалось подключиться.')); });
      s.send({ t: 'join', role, code });
    }));
  }
  async function syncClock(s) {
    let best = null;
    try {
      for (let i = 0; i < 6; i++) {
        const t0 = Date.now(); const m = await s.request({ t: 'ping' }); const t1 = Date.now();
        const rtt = t1 - t0; const off = m.s + rtt / 2 - t1;
        if (!best || rtt < best.rtt) best = { rtt, off };
      }
    } catch { /* без синхронизации */ }
    return best ? best.off : 0;
  }

  /* ---------- общие помощники для звука ---------- */
  function drawWave(cv, hist, N) {
    if (!cv || !cv.offsetParent) return;
    const d = window.devicePixelRatio || 1, r = cv.getBoundingClientRect();
    const w = Math.round(r.width * d), h = Math.round(r.height * d);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = cv.getContext('2d'), cs = getComputedStyle(document.documentElement);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = cs.getPropertyValue('--line').trim(); ctx.fillRect(0, h / 2 - d / 2, w, d);
    ctx.fillStyle = cs.getPropertyValue('--wave').trim();
    const bw = w / N;
    for (let i = 0; i < hist.length; i++) {
      const bh = Math.max(2 * d, hist[i] * h * 0.92);
      ctx.fillRect(w - (hist.length - i) * bw + bw * 0.2, h / 2 - bh / 2, bw * 0.6, bh);
    }
  }
  function levelOf(analyser, buf) {
    analyser.getByteTimeDomainData(buf);
    let sum = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
    return Math.min(1, Math.sqrt(sum / buf.length) * 4);
  }
  const newCtx = () => { const C = window.AudioContext || window.webkitAudioContext; const c = new C(); c.resume && c.resume(); return c; };
  const WAVE_N = 90;

  /* ---------- состояние приложения ---------- */
  let me = null, tab = null, cfg = null, unmountTab = null;
  const busy = { phone: false, pc: false };

  function renderShell() {
    app.innerHTML = '<header class="top"><div><h1>Телефон как микрофон</h1><p class="sub">Звук с телефона в браузер компьютера и запись экрана</p></div><div class="who" id="who"></div></header><nav class="tabs" id="tabs" role="tablist" aria-label="Разделы"></nav><main id="main" class="view"></main>';
    renderWho();
  }
  function renderWho() {
    const w = $('#who'); if (!w) return;
    if (!me) { w.innerHTML = ''; return; }
    const until = me.role === 'admin' ? '' : (me.until ? ' до ' + fmtDate(me.until) : (me.status === 'active' ? ' бессрочно' : ''));
    w.innerHTML = '<span><b>' + esc(me.login) + '</b></span><span class="pill s-' + me.status + '">' + (me.role === 'admin' ? 'Администратор' : LABEL[me.status] + until) + '</span><button class="btn ghost" id="logout" type="button">Выйти</button>';
    $('#logout').onclick = async () => {
      if (busy.phone || busy.pc) return toast('Сначала нажмите «Стоп».');
      try { await api('POST', 'api/logout'); } catch { /* вышли в любом случае */ }
      me = null; route();
    };
  }

  async function refreshMe() { const j = await api('GET', 'api/me'); me = j.user; return me; }

  function route() {
    if (unmountTab) { unmountTab(); unmountTab = null; }
    if (!me) return renderAuth();
    if (me.status !== 'active') return renderGate();
    renderApp();
  }

  /* ---------- вход и регистрация ---------- */
  function renderAuth() {
    renderShell();
    $('#tabs').hidden = true;
    $('#main').innerHTML =
      '<div class="grid2">' +
      '<form class="panel" id="f-login" autocomplete="on"><h2>Вход</h2>' +
      '<div class="field"><label for="l-login">Логин</label><input id="l-login" name="username" type="text" autocomplete="username" autocapitalize="none" spellcheck="false"></div>' +
      '<div class="field"><label for="l-pass">Пароль</label><input id="l-pass" name="password" type="password" autocomplete="current-password"></div>' +
      '<p class="err" id="l-err" role="alert" hidden></p><button class="btn primary" type="submit">Войти</button></form>' +
      '<form class="panel" id="f-reg" autocomplete="off"><h2>Регистрация</h2>' +
      '<div class="field"><label for="r-login">Логин</label><input id="r-login" type="text" autocapitalize="none" spellcheck="false" placeholder="латиница, цифры, _ . -"></div>' +
      '<div class="field"><label for="r-email">Электронная почта</label><input id="r-email" type="email" autocapitalize="none" spellcheck="false" placeholder="name@example.com"></div>' +
      '<div class="field"><label for="r-pass">Пароль (от 8 символов)</label><input id="r-pass" type="password" autocomplete="new-password"></div>' +
      '<div class="field"><label for="r-note">Кто вы и зачем (по желанию)</label><input id="r-note" type="text" maxlength="80"></div>' +
      '<input class="hp" id="r-web" type="text" tabindex="-1" autocomplete="off" aria-hidden="true">' +
      '<p class="err" id="r-err" role="alert" hidden></p><button class="btn primary" type="submit">Отправить заявку</button>' +
      '<p class="muted small">После регистрации администратор откроет доступ на нужный срок.</p></form></div>';
    fetch('ca.crt', { method: 'HEAD' }).then((r) => { if (r.ok && $('#main')) { const p = document.createElement('p'); p.className = 'muted small'; p.innerHTML = 'Портал работает с собственным сертификатом. Если телефон пишет «соединение не защищено», <a href="ca.crt">скачайте сертификат ca.crt</a> и установите его (инструкция в разделе «Помощь» после входа).'; $('#main').appendChild(p); } }).catch(() => {});
    $('#f-login').onsubmit = async (e) => {
      e.preventDefault(); const err = $('#l-err'); err.hidden = true;
      try { const j = await api('POST', 'api/login', { login: $('#l-login').value, password: $('#l-pass').value }); me = j.user; route(); }
      catch (x) { err.textContent = x.message; err.hidden = false; }
    };
    $('#f-reg').onsubmit = async (e) => {
      e.preventDefault(); const err = $('#r-err'); err.hidden = true;
      try {
        const j = await api('POST', 'api/register', { login: $('#r-login').value, email: $('#r-email').value, password: $('#r-pass').value, note: $('#r-note').value, website: $('#r-web').value });
        me = j.user; route();
      } catch (x) { err.textContent = x.message; err.hidden = false; }
    };
  }

  function renderGate() {
    renderShell(); $('#tabs').hidden = true;
    const msg = {
      pending: ['warn', 'Заявка ожидает одобрения.', 'Администратор откроет доступ на нужное число дней. Страницу можно закрыть и зайти позже, она проверяет статус сама.'],
      expired: ['bad', 'Срок доступа закончился' + (me.until ? ' ' + fmtDate(me.until) : '') + '.', 'Попросите администратора продлить доступ.'],
      blocked: ['bad', 'Доступ закрыт администратором.', ''],
    }[me.status];
    $('#main').innerHTML = '<div class="state ' + msg[0] + '"><b>' + esc(msg[1]) + '</b><span class="muted">' + esc(msg[2]) + '</span></div>';
  }

  /* ---------- основное приложение ---------- */
  function renderApp() {
    renderShell();
    const h = location.hash || '';
    const m = h.match(/^#phone(?:=(\d{6}))?/);
    const tabs = [];
    if (me.role === 'admin') tabs.push(['admin', 'Админ']);
    tabs.push(['phone', 'Телефон'], ['pc', 'Компьютер'], ['help', 'Помощь']);
    const want = m ? 'phone' : h.slice(1);
    tab = tabs.some((t) => t[0] === want) ? want : (me.role === 'admin' ? 'admin' : 'pc');
    const prefill = m && m[1] ? m[1] : '';
    $('#tabs').innerHTML = tabs.map((t) => '<button type="button" role="tab" data-tab="' + t[0] + '" aria-selected="' + (t[0] === tab) + '">' + t[1] + (t[0] === 'admin' ? '<span class="badge" id="badge" hidden>0</span>' : '') + '</button>').join('');
    $$('#tabs button').forEach((b) => { b.onclick = () => {
      if (b.dataset.tab === tab) return;
      if (busy.phone || busy.pc) return toast('Сначала нажмите «Стоп».');
      history.replaceState(null, '', location.pathname + location.search + '#' + b.dataset.tab);
      route();
    }; });
    const main = $('#main');
    if (tab === 'admin') unmountTab = mountAdmin(main);
    else if (tab === 'phone') unmountTab = mountPhone(main, prefill);
    else if (tab === 'pc') unmountTab = mountPC(main);
    else unmountTab = mountHelp(main);
  }

  /* ---------- админ ---------- */
  function mountAdmin(el) {
    el.innerHTML = '<div class="panel"><div class="uhead"><h2>Пользователи</h2><span class="muted small">Срок действует до конца последнего дня (23:59)</span></div><div id="ulist"><p class="empty">Загрузка…</p></div></div>';
    let users = [], timer = 0, alive = true;
    const addDays = (n) => { const d = new Date(Date.now() + n * 864e5); d.setHours(23, 59, 59, 999); return d; };
    async function load() {
      try { users = (await api('GET', 'api/admin/users')).users; } catch (e) { if (e.status === 401) { me = null; route(); } return; }
      if (alive) draw();
    }
    function draw() {
      const list = $('#ulist', el);
      const pend = users.filter((u) => u.status === 'pending').length;
      const bd = $('#badge'); if (bd) { bd.textContent = pend; bd.hidden = !pend; }
      if (!users.length) { list.innerHTML = '<p class="empty">Пока никто не зарегистрировался.</p>'; return; }
      const open = new Map($$('.urow', list).map((r) => [r.dataset.id, { sel: $('.days', r).value, num: $('.custom', r).value }]));
      list.innerHTML = users.map((u) => {
        const until = u.until ? 'до ' + fmtDate(u.until) + (u.status === 'active' ? ' (ещё ' + Math.max(0, Math.ceil((u.until - Date.now()) / 864e5)) + ' дн.)' : '') : (u.status === 'active' ? 'бессрочно' : '—');
        const label = u.status === 'pending' ? 'Одобрить' : (u.status === 'blocked' ? 'Вернуть доступ' : 'Продлить');
        return '<article class="urow" data-id="' + u.id + '"><div class="uhead"><div><b>' + esc(u.login) + '</b> <span class="muted small">' + esc(u.note || 'без заметки') + '</span><br><span class="muted small mono">' + esc(u.email) + '</span></div>' +
          '<div class="row"><span class="pill s-' + u.status + '">' + LABEL[u.status] + '</span><span class="small muted">' + until + '</span></div></div>' +
          '<div class="uact"><select class="days" aria-label="Срок доступа для ' + esc(u.login) + '"><option value="1">1 день</option><option value="7" selected>7 дней</option><option value="30">30 дней</option><option value="90">90 дней</option><option value="custom">Своё число…</option><option value="inf">Бессрочно</option></select>' +
          '<input class="custom" type="number" min="1" max="3650" value="14" aria-label="Число дней" hidden>' +
          '<button class="btn primary" data-act="grant" type="button">' + label + '</button>' +
          (u.status === 'active' || u.status === 'expired' ? '<button class="btn" data-act="block" type="button">Заблокировать</button>' : '') +
          '<button class="btn ghost danger" data-act="delete" type="button">' + (u.status === 'pending' ? 'Отклонить' : 'Удалить') + '</button></div><div class="preview"></div></article>';
      }).join('');
      $$('.urow', list).forEach((r) => { const o = open.get(r.dataset.id); if (o) { $('.days', r).value = o.sel; $('.custom', r).value = o.num; } preview(r); });
    }
    const daysOf = (r) => { const v = $('.days', r).value; if (v === 'inf') return 0; if (v === 'custom') { const n = parseInt($('.custom', r).value, 10); return n >= 1 && n <= 3650 ? n : NaN; } return parseInt(v, 10); };
    function preview(r) {
      const n = daysOf(r); $('.custom', r).hidden = $('.days', r).value !== 'custom';
      $('.preview', r).textContent = n === 0 ? 'Доступ без срока.' : (isNaN(n) ? 'Введите число дней от 1 до 3650.' : 'Доступ будет открыт до ' + fmtDate(addDays(n)) + ', 23:59.');
    }
    const list = $('#ulist', el);
    list.onchange = list.oninput = (e) => { const r = e.target.closest('.urow'); if (r) preview(r); };
    list.onclick = async (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const r = b.closest('.urow'), id = r.dataset.id;
      try {
        if (b.dataset.act === 'grant') { const n = daysOf(r); if (isNaN(n)) return toast('Введите число дней от 1 до 3650'); await api('POST', 'api/admin/users/' + id + '/grant', { days: n }); toast('Доступ обновлён'); }
        else if (b.dataset.act === 'block') { await api('POST', 'api/admin/users/' + id + '/block'); toast('Пользователь заблокирован'); }
        else { if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.textContent = 'Точно?'; setTimeout(() => { b.dataset.confirm = ''; draw(); }, 3000); return; } await api('POST', 'api/admin/users/' + id + '/delete'); toast('Запись удалена'); }
      } catch (x) { toast(x.message); }
      load();
    };
    load(); timer = setInterval(load, 15000);
    return () => { alive = false; clearInterval(timer); };
  }

  /* ---------- телефон ---------- */
  function mountPhone(el, prefill) {
    el.innerHTML =
      '<div class="phone">' +
      '<div id="ph-idle"><h2>Подключить микрофон</h2><p class="muted small">Введите код с компьютера или откройте ссылку из QR-кода.</p>' +
      '<div class="field"><label for="ph-code">Код сеанса</label><input id="ph-code" class="mono" type="text" inputmode="numeric" autocomplete="off" maxlength="7" placeholder="000 000"></div>' +
      '<p class="err" id="ph-err" role="alert" hidden></p><button class="btn primary big" id="ph-start" type="button">Начать передачу</button>' +
      '<details class="opts"><summary>Настройки звука</summary><label class="chk"><input type="checkbox" id="o-ns" checked> Шумоподавление</label><label class="chk"><input type="checkbox" id="o-ec" checked> Эхоподавление</label><label class="chk"><input type="checkbox" id="o-ag" checked> Автоусиление</label><p class="muted small">Для музыки их лучше выключить.</p></details></div>' +
      '<div id="ph-live" hidden><div class="livehead"><span class="rec"><i></i>ИДЁТ ЗАПИСЬ</span><span class="timer mono" id="ph-time">00:00</span></div>' +
      '<canvas id="ph-cv" aria-label="Волны звука с микрофона"></canvas><div class="meter" aria-hidden="true"><div id="ph-lvl"></div></div>' +
      '<p class="conn" id="ph-conn"></p><p class="warnbox" id="ph-silent" hidden>Звук не поступает. Проверьте, что микрофон не закрыт.</p>' +
      '<p class="warnbox" id="ph-hidden" hidden>Браузер был свёрнут, звук мог прерваться. Не сворачивайте его, пока идёт запись.</p>' +
      '<button class="btn big stop" id="ph-stop" type="button">Стоп</button><p class="muted small">Экран не гаснет, пока идёт запись. Чистый звук пишется на телефоне.</p></div>' +
      '<div id="ph-done" hidden><h2 id="ph-done-t">Отправляю запись на компьютер</h2><div class="bar" aria-hidden="true"><div id="ph-bar"></div></div><p class="muted small" id="ph-done-s"></p>' +
      '<p class="err" id="ph-up-err" role="alert" hidden></p><div class="row"><button class="btn primary" id="ph-retry" type="button" hidden>Отправить ещё раз</button><button class="btn" id="ph-new" type="button" hidden>Новая запись</button></div></div></div>';
    const q = (s) => $(s, el);
    const codeIn = q('#ph-code');
    if (prefill) codeIn.value = prefill.slice(0, 3) + ' ' + prefill.slice(3);
    codeIn.oninput = (e) => { let v = e.target.value.replace(/\D/g, '').slice(0, 6); if (v.length > 3) v = v.slice(0, 3) + ' ' + v.slice(3); e.target.value = v; };

    const ph = { sock: null, pc: null, stream: null, ctx: null, analyser: null, buf: null, rec: null, chunks: [], mime: '', live: false, stopping: false, t0: 0, startServer: 0, offset: 0, wake: null, loop: 0, quietSince: 0, blob: null, code: '', hist: [], peerHere: false, retry: 0, dead: false, hiddenFlag: false };
    const perr = (m) => { const e = q('#ph-err'); e.textContent = m; e.hidden = !m; };

    function setConn() {
      const c = q('#ph-conn'); if (!c) return;
      let dot = 'warn', text;
      if (!ph.sock || !ph.sock.open) text = 'Связь потеряна. Запись продолжается на телефоне';
      else if (!ph.peerHere) text = 'Компьютер не в сети. Запись идёт на телефоне';
      else {
        const s = ph.pc ? ph.pc.connectionState : 'new';
        if (s === 'connected') { dot = 'ok'; text = 'Подключено к компьютеру'; }
        else if (s === 'failed' || s === 'disconnected' || s === 'closed') text = 'Живой звук не идёт. Запись продолжается на телефоне';
        else text = 'Соединяюсь с компьютером…';
      }
      c.innerHTML = '<i class="dot ' + dot + '"></i><span>' + text + '</span>';
    }
    const sendRec = () => ph.sock && ph.sock.send({ t: 'relay', data: { k: 'rec-start', s: ph.startServer, type: ph.mime } });

    function connectPeer() {
      if (!ph.live || !ph.sock) return;
      try { ph.pc && ph.pc.close(); } catch { /* закрыт */ }
      const pc = new RTCPeerConnection({ iceServers: cfg.iceServers });
      ph.pc = pc;
      ph.stream.getAudioTracks().forEach((t) => pc.addTrack(t, ph.stream));
      pc.onicecandidate = (e) => { if (e.candidate && ph.sock) ph.sock.send({ t: 'relay', data: { k: 'ice', c: e.candidate } }); };
      pc.onconnectionstatechange = setConn;
      pc.createOffer().then((o) => pc.setLocalDescription(o)).then(() => ph.sock && ph.sock.send({ t: 'relay', data: { k: 'offer', sdp: pc.localDescription } })).catch(() => {});
      setConn();
    }
    function attachSock(s) {
      ph.sock = s;
      s.on('peer', (m) => {
        if (m.role !== 'pc') return;
        ph.peerHere = m.state === 'joined';
        if (ph.peerHere) { sendRec(); connectPeer(); }
        setConn();
      });
      s.on('relay', (m) => {
        const d = m.data || {};
        if (d.k === 'answer' && ph.pc) ph.pc.setRemoteDescription(d.sdp).catch(() => {});
        else if (d.k === 'ice' && ph.pc) ph.pc.addIceCandidate(d.c).catch(() => {});
      });
      s.on('denied', () => { toast('Доступ закрыт администратором'); });
      s.onclose = () => { if (ph.dead || ph.stopping) return; ph.peerHere = false; setConn(); reconnectLater(); };
      setConn();
    }
    function reconnectLater() {
      if (ph.dead || ph.stopping || !ph.live) return;
      setTimeout(async () => {
        if (ph.dead || ph.stopping || !ph.live) return;
        try { const s = await joinSock('phone', ph.code); attachSock(s); sendRec(); } catch (e) { if (e.message && /Такого сеанса|Код истёк/.test(e.message)) { setConn(); return; } reconnectLater(); }
      }, 3000);
    }

    function startRecorder() {
      const cands = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
      ph.mime = (window.MediaRecorder && cands.find((m) => MediaRecorder.isTypeSupported(m))) || '';
      ph.rec = new MediaRecorder(ph.stream, ph.mime ? { mimeType: ph.mime, audioBitsPerSecond: 128000 } : undefined);
      ph.chunks = [];
      ph.rec.ondataavailable = (e) => { if (e.data && e.data.size) ph.chunks.push(e.data); };
      ph.rec.start(1000);
      ph.t0 = Date.now(); ph.startServer = Date.now() + ph.offset;
    }

    async function lockScreen() {
      try { if (navigator.wakeLock) ph.wake = await navigator.wakeLock.request('screen'); } catch { /* не поддерживается */ }
    }
    const onVis = () => {
      if (!ph.live) return;
      if (document.hidden) ph.hiddenFlag = true;
      else { if (ph.hiddenFlag) q('#ph-hidden').hidden = false; lockScreen(); }
    };
    document.addEventListener('visibilitychange', onVis);
    const onUnload = (e) => { if (ph.live || ph.blob) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', onUnload);

    function tick() {
      if (!ph.live) return;
      const a = ph.analyser ? levelOf(ph.analyser, ph.buf) : 0;
      ph.hist.push(a); if (ph.hist.length > WAVE_N) ph.hist.shift();
      if (a < 0.02) { if (!ph.quietSince) ph.quietSince = Date.now(); } else ph.quietSince = 0;
      q('#ph-silent').hidden = !(ph.quietSince && Date.now() - ph.quietSince > 10000);
      q('#ph-time').textContent = mmss(Date.now() - ph.t0);
      q('#ph-lvl').style.width = Math.min(100, a * 100) + '%';
      drawWave(q('#ph-cv'), ph.hist, WAVE_N);
    }

    function cleanup() {
      ph.live = false; busy.phone = false;
      clearInterval(ph.loop);
      try { ph.rec && ph.rec.state !== 'inactive' && ph.rec.stop(); } catch { /* уже остановлен */ }
      if (ph.stream) ph.stream.getTracks().forEach((t) => t.stop());
      try { ph.pc && ph.pc.close(); } catch { /* закрыт */ }
      if (ph.sock) ph.sock.close();
      try { ph.ctx && ph.ctx.close(); } catch { /* закрыт */ }
      try { ph.wake && ph.wake.release(); } catch { /* нет блокировки */ }
      Object.assign(ph, { sock: null, pc: null, stream: null, ctx: null, analyser: null, rec: null, wake: null });
    }

    q('#ph-start').onclick = async () => {
      perr('');
      const raw = codeIn.value.replace(/\D/g, '');
      if (raw.length !== 6) return perr('Введите шесть цифр кода.');
      if (!navigator.mediaDevices || !window.isSecureContext) return perr('Для микрофона портал нужно открыть по HTTPS. Если сертификат самописный, установите его на телефон (раздел «Помощь»).');
      if (!window.MediaRecorder || !window.RTCPeerConnection) return perr('Этот браузер не поддерживает запись звука. Откройте портал в Safari (iPhone) или Chrome (Android).');
      q('#ph-start').disabled = true;
      ph.dead = false; ph.stopping = false; ph.code = raw; ph.hist = []; ph.hiddenFlag = false;
      ph.ctx = newCtx();
      try {
        ph.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: q('#o-ec').checked, noiseSuppression: q('#o-ns').checked, autoGainControl: q('#o-ag').checked, channelCount: 1 } });
      } catch (e) { cleanup(); q('#ph-start').disabled = false; return perr(e && e.name === 'NotAllowedError' ? 'Доступ к микрофону запрещён. Разрешите его в настройках браузера и попробуйте снова.' : 'Микрофон не найден или занят другой программой.'); }
      try {
        cfg = cfg || await api('GET', 'api/config');
        const s = await joinSock('phone', raw);
        ph.offset = await syncClock(s);
        ph.analyser = ph.ctx.createAnalyser(); ph.analyser.fftSize = 1024; ph.buf = new Uint8Array(ph.analyser.fftSize);
        ph.ctx.createMediaStreamSource(ph.stream).connect(ph.analyser);
        startRecorder();
        ph.live = true; busy.phone = true;
        q('#ph-idle').hidden = true; q('#ph-live').hidden = false;
        attachSock(s); sendRec();
        ph.loop = setInterval(tick, 50);
        lockScreen();
      } catch (e) { cleanup(); q('#ph-start').disabled = false; perr(e.message || 'Не удалось подключиться.'); }
    };

    q('#ph-stop').onclick = async () => {
      if (ph.stopping) return;
      ph.stopping = true; ph.live = false; clearInterval(ph.loop);
      const blob = await new Promise((res) => { ph.rec.onstop = () => res(new Blob(ph.chunks, { type: ph.mime || 'audio/webm' })); try { ph.rec.stop(); } catch { res(new Blob(ph.chunks, { type: ph.mime || 'audio/webm' })); } });
      const dur = Date.now() - ph.t0;
      if (ph.sock) ph.sock.send({ t: 'relay', data: { k: 'rec-stop', dur } });
      ph.stream.getTracks().forEach((t) => t.stop());
      try { ph.pc && ph.pc.close(); } catch { /* закрыт */ }
      try { ph.wake && ph.wake.release(); } catch { /* нет блокировки */ }
      ph.blob = blob;
      q('#ph-live').hidden = true; q('#ph-done').hidden = false;
      q('#ph-done-s').textContent = 'Запись ' + mmss(dur) + ', ' + fmtSize(blob.size) + '. Не закрывайте страницу.';
      upload();
    };

    function upload() {
      q('#ph-up-err').hidden = true; q('#ph-retry').hidden = true; q('#ph-done-t').textContent = 'Отправляю запись на компьютер';
      const x = new XMLHttpRequest();
      x.open('PUT', 'api/upload/' + ph.code);
      x.setRequestHeader('X-Requested-With', 'mic');
      x.setRequestHeader('Content-Type', (ph.blob.type || 'audio/webm').split(';')[0]);
      x.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const p = Math.round(e.loaded / e.total * 100);
        q('#ph-bar').style.width = p + '%';
        if (ph.sock && p % 5 === 0) ph.sock.send({ t: 'relay', data: { k: 'progress', p } });
      };
      x.onload = () => {
        if (x.status === 200) {
          q('#ph-bar').style.width = '100%';
          q('#ph-done-t').textContent = 'Запись передана на компьютер';
          q('#ph-done-s').textContent = 'Можно закрывать страницу.';
          ph.blob = null; busy.phone = false;
          q('#ph-new').hidden = false;
        } else {
          let m = 'Не удалось отправить.'; try { m = JSON.parse(x.responseText).error || m; } catch { /* не JSON */ }
          failUp(m);
        }
      };
      x.onerror = () => failUp('Нет связи с сервером. Запись сохранена на телефоне, отправьте её ещё раз.');
      x.send(ph.blob);
    }
    function failUp(m) { const e = q('#ph-up-err'); e.textContent = m; e.hidden = false; q('#ph-retry').hidden = false; q('#ph-done-t').textContent = 'Запись не отправлена'; }
    q('#ph-retry').onclick = upload;
    q('#ph-new').onclick = () => { cleanup(); route(); };

    return () => { ph.dead = true; document.removeEventListener('visibilitychange', onVis); window.removeEventListener('beforeunload', onUnload); cleanup(); busy.phone = false; };
  }

  /* ---------- компьютер ---------- */
  function mountPC(el) {
    el.innerHTML =
      '<div class="grid2"><div class="panel"><h2>Сеанс</h2><div><button class="btn primary" id="pc-new" type="button">Новый сеанс</button></div>' +
      '<div id="pc-sess" class="stack" hidden><div class="code mono" id="pc-code"></div><div class="qr" id="pc-qr" aria-label="QR-код для телефона"></div>' +
      '<div class="row"><input id="pc-link" type="text" readonly aria-label="Ссылка для телефона"><button class="btn" id="pc-copy" type="button">Копировать</button></div>' +
      '<p><span class="pill p-muted" id="pc-state"></span></p><p class="muted small">Код одноразовый и действует 10 минут. На телефоне откройте ссылку или наведите камеру на QR-код и войдите под своей учётной записью.</p></div></div>' +
      '<div class="panel"><h2>Запись</h2><fieldset><legend>Режим</legend>' +
      '<label class="chk"><input type="radio" name="mode" value="screen" checked> Экран + звук телефона</label><label class="chk"><input type="radio" name="mode" value="audio"> Только звук</label>' +
      '<label class="chk"><input type="checkbox" id="pc-listen"> Слушать звук телефона в колонках</label><label class="chk"><input type="checkbox" id="pc-mic"> Добавить микрофон компьютера</label><label class="chk"><input type="checkbox" id="pc-tab"> Звук вкладки или системы</label></fieldset>' +
      '<video class="preview-v" id="pc-video" muted playsinline hidden></video><canvas id="pc-cv" aria-label="Волны входящего звука"></canvas>' +
      '<div class="livehead"><span class="rec" id="pc-rec" hidden><i></i>ЗАПИСЬ</span><span class="timer mono" id="pc-time">00:00</span></div>' +
      '<div class="row"><button class="btn primary" id="pc-start" type="button" disabled>Старт</button><button class="btn" id="pc-pause" type="button" disabled>Пауза</button><button class="btn danger" id="pc-stop" type="button" disabled>Стоп</button></div>' +
      '<p class="muted small" id="pc-note"></p>' +
      '<div class="done" id="pc-done" hidden><strong id="pc-done-t"></strong><div class="row"><a class="btn primary" id="pc-dl-video" href="#" download>Скачать видео</a><a class="btn" id="pc-dl-track" href="#" hidden>Скачать чистую дорожку</a></div>' +
      '<div id="pc-wait" class="muted small"></div><div class="bar" id="pc-prog" hidden><div id="pc-prog-b"></div></div>' +
      '<div id="pc-cmd-box" hidden><p class="small">Совместить видео и чистую дорожку без потери качества (нужен ffmpeg):</p><pre id="pc-cmd"></pre><button class="btn" id="pc-cmd-copy" type="button">Копировать команду</button></div></div>' +
      '<p class="muted small">Чтобы телефон работал микрофоном в Zoom или Telegram, нужен виртуальный аудиокабель: VB-Cable (Windows), BlackHole (Mac) или виртуальное устройство PipeWire (Linux).</p></div></div>';
    const q = (s) => $(s, el);
    const S = { sock: null, code: '', rtc: null, iceQ: [], ctx: null, analyser: null, buf: null, remote: null, audioEl: null, remoteSrc: null, dest: null, offset: 0, hist: [], phoneRec: null, phoneState: 'none', rtcOk: false, dead: false, closing: false,
      rec: { on: false, paused: false, t0: 0, acc: 0, usedPause: false, pcStart: 0, name: '', mime: '' }, recorder: null, chunks: [], display: null, mic: null, track: null, videoUrl: '', loop: 0 };

    const note = (m) => { q('#pc-note').textContent = m || ''; };
    function setPill() {
      const p = q('#pc-state'); if (!p) return;
      const map = {
        wait: ['Ждём телефон', 'p-warn'], joining: ['Телефон подключается…', 'p-warn'], ok: ['Телефон подключён, звук идёт', 'p-ok'],
        nolive: ['Телефон на связи, но живой звук не соединился. Чистая дорожка придёт после остановки', 'p-warn'], left: ['Телефон отключился', 'p-muted'], lost: ['Связь с сервером потеряна, переподключаюсь…', 'p-warn'],
      };
      let k = 'wait';
      if (S.phoneState === 'left') k = 'left';
      else if (S.phoneState === 'joined') k = S.rtcOk ? 'ok' : (S.rtc && ['failed', 'disconnected'].includes(S.rtc.connectionState) ? 'nolive' : 'joining');
      if (S.lost) k = 'lost';
      p.textContent = map[k][0]; p.className = 'pill ' + map[k][1];
    }
    function updButtons() {
      const has = !!S.code, r = S.rec;
      q('#pc-start').disabled = !has || r.on;
      q('#pc-pause').disabled = !r.on; q('#pc-pause').textContent = r.paused ? 'Продолжить' : 'Пауза';
      q('#pc-stop').disabled = !r.on;
      q('#pc-rec').hidden = !(r.on && !r.paused);
      busy.pc = r.on;
      if (!r.on) note(has ? (S.rtcOk ? 'Телефон подключён. Нажмите «Старт».' : 'Можно начинать: если живой звук не подключится, чистая дорожка придёт с телефона после остановки.') : 'Сначала создайте сеанс.');
    }

    function ensureAudio() {
      if (!S.ctx) { S.ctx = newCtx(); S.analyser = S.ctx.createAnalyser(); S.analyser.fftSize = 1024; S.buf = new Uint8Array(S.analyser.fftSize); }
      if (S.ctx.state === 'suspended') S.ctx.resume();
    }
    function attachRemote(stream) {
      ensureAudio();
      S.remote = stream;
      if (!S.audioEl) { S.audioEl = new Audio(); S.audioEl.autoplay = true; }
      S.audioEl.srcObject = stream; S.audioEl.muted = !q('#pc-listen').checked; S.audioEl.play().catch(() => {});
      try { S.remoteSrc && S.remoteSrc.disconnect(); } catch { /* не подключён */ }
      S.remoteSrc = S.ctx.createMediaStreamSource(stream);
      S.remoteSrc.connect(S.analyser);
      if (S.dest) S.remoteSrc.connect(S.dest);
    }
    q('#pc-listen').onchange = (e) => { if (S.audioEl) S.audioEl.muted = !e.target.checked; };

    async function handleOffer(sdp) {
      try { S.rtc && S.rtc.close(); } catch { /* закрыт */ }
      const rtc = new RTCPeerConnection({ iceServers: cfg.iceServers });
      S.rtc = rtc; S.iceQ = []; S.rtcOk = false;
      rtc.ontrack = (e) => attachRemote(e.streams[0] || new MediaStream([e.track]));
      rtc.onicecandidate = (e) => { if (e.candidate && S.sock) S.sock.send({ t: 'relay', data: { k: 'ice', c: e.candidate } }); };
      rtc.onconnectionstatechange = () => { S.rtcOk = rtc.connectionState === 'connected'; setPill(); updButtons(); };
      await rtc.setRemoteDescription(sdp);
      for (const c of S.iceQ) await rtc.addIceCandidate(c).catch(() => {});
      S.iceQ = [];
      const ans = await rtc.createAnswer(); await rtc.setLocalDescription(ans);
      S.sock.send({ t: 'relay', data: { k: 'answer', sdp: rtc.localDescription } });
    }

    function attachSock(s) {
      S.sock = s; S.lost = false;
      s.on('peer', (m) => { if (m.role === 'phone') { S.phoneState = m.state; if (m.state === 'left') S.rtcOk = false; setPill(); updButtons(); } });
      s.on('relay', (m) => {
        const d = m.data || {};
        if (d.k === 'offer') handleOffer(d.sdp).catch(() => toast('Не удалось принять звук с телефона'));
        else if (d.k === 'ice') { if (S.rtc && S.rtc.remoteDescription) S.rtc.addIceCandidate(d.c).catch(() => {}); else S.iceQ.push(d.c); }
        else if (d.k === 'rec-start') { S.phoneRec = { start: d.s, type: d.type || '', stop: null }; }
        else if (d.k === 'rec-stop') { if (S.phoneRec) S.phoneRec.stop = d.dur; showWait('Телефон остановил запись и отправляет файл…'); }
        else if (d.k === 'progress' && !S.track) { q('#pc-prog').hidden = false; q('#pc-prog-b').style.width = d.p + '%'; }
      });
      s.on('uploaded', (m) => trackReady(m));
      s.on('denied', () => { toast('Доступ закрыт администратором'); });
      s.onclose = () => { if (S.dead || S.closing) return; S.lost = true; S.rtcOk = false; setPill(); reconnect(); };
      setPill();
    }
    function reconnect() {
      setTimeout(async () => {
        if (S.dead || S.closing || !S.code) return;
        try { const s = await joinSock('pc', S.code); attachSock(s); } catch (e) { if (/Такого сеанса|Код истёк/.test(e.message)) { S.lost = false; S.code = ''; q('#pc-sess').hidden = true; updButtons(); toast('Сеанс завершён. Создайте новый.'); return; } reconnect(); }
      }, 3000);
    }

    async function newSession() {
      if (S.rec.on) return toast('Сначала остановите запись.');
      q('#pc-new').disabled = true;
      try {
        cfg = cfg || await api('GET', 'api/config');
        ensureAudio();
        teardownSession();
        const j = await api('POST', 'api/pair/new');
        const s = await joinSock('pc', j.code);
        S.code = j.code; S.phoneState = 'none'; S.phoneRec = null; S.rtcOk = false; S.track = null; S.closing = false;
        attachSock(s);
        S.offset = await syncClock(s);
        const url = location.href.split('#')[0] + '#phone=' + j.code;
        q('#pc-code').textContent = j.code.slice(0, 3) + ' ' + j.code.slice(3);
        q('#pc-link').value = url;
        try {
          const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
          q('#pc-qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
        } catch { q('#pc-qr').textContent = 'QR-код недоступен'; }
        q('#pc-sess').hidden = false; q('#pc-done').hidden = true;
        setPill(); updButtons();
      } catch (e) { toast(e.message); }
      q('#pc-new').disabled = false;
    }
    function teardownSession() {
      S.closing = true;
      if (S.sock) S.sock.close();
      try { S.rtc && S.rtc.close(); } catch { /* закрыт */ }
      S.sock = null; S.rtc = null; S.rtcOk = false;
    }
    q('#pc-new').onclick = newSession;
    q('#pc-copy').onclick = async () => {
      const i = q('#pc-link');
      try { await navigator.clipboard.writeText(i.value); toast('Ссылка скопирована'); } catch { i.select(); toast('Ссылка выделена, нажмите Ctrl+C'); }
    };

    /* --- запись --- */
    function pickMime(list) { return list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || ''; }
    function elapsed() { const r = S.rec; return r.acc + (r.on && !r.paused ? Date.now() - r.t0 : 0); }

    q('#pc-start').onclick = async () => {
      const mode = el.querySelector('input[name=mode]:checked').value;
      if (!window.MediaRecorder) return toast('Этот браузер не поддерживает запись. Откройте портал в Chrome, Edge или Firefox.');
      if (mode === 'screen' && !(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)) return toast('Запись экрана недоступна в этом браузере. Выберите режим «Только звук» или откройте портал на компьютере.');
      ensureAudio();
      S.dest = S.ctx.createMediaStreamDestination();
      if (S.remote) { S.remoteSrc.connect(S.dest); }
      let videoTracks = [];
      try {
        if (mode === 'screen') {
          S.display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: q('#pc-tab').checked });
          videoTracks = S.display.getVideoTracks();
          if (S.display.getAudioTracks().length) S.ctx.createMediaStreamSource(new MediaStream(S.display.getAudioTracks())).connect(S.dest);
          videoTracks[0].onended = () => stopRec('Захват экрана остановлен');
        }
        if (q('#pc-mic').checked) {
          S.mic = await navigator.mediaDevices.getUserMedia({ audio: true });
          S.ctx.createMediaStreamSource(S.mic).connect(S.dest);
        }
      } catch (e) { releaseStreams(); return toast(e && e.name === 'NotAllowedError' ? 'Доступ не разрешён.' : 'Не удалось начать: ' + (e && e.message || 'ошибка')); }
      const stream = new MediaStream([...videoTracks, ...S.dest.stream.getAudioTracks()]);
      const mime = mode === 'screen' ? pickMime(['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']) : pickMime(['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm']);
      S.recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      S.chunks = [];
      S.recorder.ondataavailable = (e) => { if (e.data && e.data.size) S.chunks.push(e.data); };
      S.recorder.onstop = finalize;
      const ext = /mp4/.test(mime) ? 'mp4' : 'webm';
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      Object.assign(S.rec, { on: true, paused: false, acc: 0, t0: Date.now(), usedPause: false, pcStart: Date.now() + S.offset, mime: mime || (mode === 'screen' ? 'video/webm' : 'audio/webm'), name: (mode === 'screen' ? 'screen-' : 'audio-') + stamp + '.' + ext });
      S.recorder.start(1000);
      const v = q('#pc-video');
      if (videoTracks.length) { v.srcObject = new MediaStream(videoTracks); v.hidden = false; v.play().catch(() => {}); } else v.hidden = true;
      q('#pc-done').hidden = true;
      el.querySelectorAll('input[name=mode],#pc-mic,#pc-tab').forEach((i) => { i.disabled = true; });
      updButtons(); note('Идёт запись. Чистая дорожка пишется на телефоне.');
    };
    q('#pc-pause').onclick = () => {
      const r = S.rec; if (!r.on || !S.recorder) return;
      if (r.paused) { S.recorder.resume(); r.paused = false; r.t0 = Date.now(); }
      else { S.recorder.pause(); r.acc += Date.now() - r.t0; r.paused = true; r.usedPause = true; note('После паузы видео и чистую дорожку придётся совмещать вручную: время паузы в видео не пишется.'); }
      updButtons();
    };
    function stopRec() { if (S.rec.on && S.recorder && S.recorder.state !== 'inactive') { S.rec.acc = elapsed(); S.rec.on = false; S.recorder.stop(); } }
    q('#pc-stop').onclick = () => stopRec();
    function releaseStreams() {
      [S.display, S.mic].forEach((st) => st && st.getTracks().forEach((t) => t.stop()));
      S.display = null; S.mic = null;
      try { S.remoteSrc && S.dest && S.remoteSrc.disconnect(S.dest); } catch { /* не подключён */ }
      S.dest = null;
    }
    function finalize() {
      releaseStreams();
      const r = S.rec; r.on = false; r.paused = false;
      el.querySelectorAll('input[name=mode],#pc-mic,#pc-tab').forEach((i) => { i.disabled = false; });
      q('#pc-video').hidden = true; q('#pc-video').srcObject = null;
      const blob = new Blob(S.chunks, { type: r.mime });
      if (S.videoUrl) URL.revokeObjectURL(S.videoUrl);
      S.videoUrl = URL.createObjectURL(blob);
      const a = q('#pc-dl-video'); a.href = S.videoUrl; a.download = r.name; a.textContent = 'Скачать ' + (/^audio/.test(r.mime) ? 'звук' : 'видео');
      q('#pc-done-t').textContent = 'Запись готова: ' + mmss(r.acc) + ', ' + fmtSize(blob.size);
      q('#pc-done').hidden = false;
      q('#pc-time').textContent = '00:00';
      if (S.track) trackReady(S.track); else showWait('Ждём чистую дорожку с телефона. Телефон отправит её после нажатия «Стоп».');
      updButtons();
    }
    function showWait(t) { q('#pc-wait').textContent = t; }
    function ffmpegCmd(ext) {
      const r = S.rec, pr = S.phoneRec;
      if (!pr || !pr.start || !r.pcStart || r.usedPause) return '';
      const d = (r.pcStart - pr.start) / 1000;
      const aud = d >= 0 ? '-ss ' + d.toFixed(3) + ' -i phone-track-' + S.code + '.' + ext : '-itsoffset ' + (-d).toFixed(3) + ' -i phone-track-' + S.code + '.' + ext;
      return 'ffmpeg -i ' + r.name + ' ' + aud + ' -map 0:v -map 1:a -c copy result.mkv';
    }
    function trackReady(m) {
      S.track = m;
      const a = q('#pc-dl-track'); a.href = 'api/track/' + S.code; a.download = ''; a.hidden = false;
      q('#pc-prog').hidden = true;
      showWait('Чистая дорожка с телефона получена (' + fmtSize(m.size) + '). Файл на сервере хранится недолго, скачайте его сейчас.');
      if (S.rec.name && !/^audio/.test(S.rec.mime)) {
        const c = ffmpegCmd(m.ext || 'webm');
        q('#pc-cmd-box').hidden = !c; q('#pc-cmd').textContent = c;
      }
      q('#pc-done').hidden = false;
    }
    q('#pc-cmd-copy').onclick = async () => { try { await navigator.clipboard.writeText(q('#pc-cmd').textContent); toast('Команда скопирована'); } catch { toast('Выделите команду и скопируйте'); } };

    S.loop = setInterval(() => {
      if (S.analyser && S.remote) { S.hist.push(levelOf(S.analyser, S.buf)); } else S.hist.push(0.02);
      if (S.hist.length > WAVE_N) S.hist.shift();
      drawWave(q('#pc-cv'), S.hist, WAVE_N);
      if (S.rec.on) q('#pc-time').textContent = mmss(elapsed());
    }, 50);
    const onUnload = (e) => { if (S.rec.on) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', onUnload);
    updButtons();

    return () => {
      S.dead = true; clearInterval(S.loop); window.removeEventListener('beforeunload', onUnload);
      try { S.recorder && S.recorder.state !== 'inactive' && S.recorder.stop(); } catch { /* остановлен */ }
      releaseStreams(); teardownSession();
      try { S.ctx && S.ctx.close(); } catch { /* закрыт */ }
      if (S.videoUrl) URL.revokeObjectURL(S.videoUrl);
      busy.pc = false;
    };
  }

  /* ---------- помощь ---------- */
  function mountHelp(el) {
    el.innerHTML =
      '<div class="panel"><h2>Как записать</h2><ol class="steps">' +
      '<li>На компьютере откройте вкладку «Компьютер» и нажмите «Новый сеанс». Появятся код и QR-код.</li>' +
      '<li>На телефоне наведите камеру на QR-код (или введите код на вкладке «Телефон») и войдите под своей учётной записью.</li>' +
      '<li>Нажмите «Начать передачу» и разрешите доступ к микрофону. Должны появиться волны звука и красная метка записи.</li>' +
      '<li>На компьютере выберите режим и нажмите «Старт». Закончив, нажмите «Стоп» на компьютере, затем «Стоп» на телефоне.</li>' +
      '<li>Скачайте видео и чистую дорожку с телефона. Видео уже содержит живой звук, чистая дорожка лучше по качеству.</li></ol>' +
      '<p class="muted small">Не блокируйте экран телефона и не сворачивайте браузер, пока идёт запись. Звук на сервере не сохраняется: файл с телефона хранится только до скачивания, но не дольше двух часов.</p></div>' +
      '<div class="panel"><h2>Сертификат на телефоне</h2><p class="muted small">Нужен только если портал открыт во внутренней сети или по VPN с самописным сертификатом. Без него телефон пишет «соединение не защищено» и не включает микрофон. Файл ca.crt можно скачать на странице входа, если администратор его загрузил, или получить от администратора.</p>' +
      '<div class="grid2"><div><h3>iPhone</h3><ol class="steps"><li>Откройте ca.crt в Safari по ссылке, нажмите «Разрешить» и «Закрыть».</li><li>«Настройки», вверху «Профиль загружен», «Установить», код-пароль, ещё раз «Установить».</li><li>«Основные → Об этом устройстве → Доверие сертификатов», включите переключатель.</li><li>Откройте адрес портала в Safari. Предупреждения быть не должно.</li></ol></div>' +
      '<div><h3>Android</h3><ol class="steps"><li>Сохраните ca.crt в память телефона.</li><li>«Настройки → Безопасность → Шифрование и учётные данные → Установить сертификат → Сертификат ЦС». Названия зависят от производителя.</li><li>Подтвердите предупреждение и выберите файл.</li><li>Перезапустите Chrome и откройте адрес портала.</li></ol></div></div></div>' +
      '<div class="panel"><h2>Если что-то не работает</h2><ul class="notes"><li><b>«Соединение не защищено»:</b> не установлен сертификат или не включено доверие.</li><li><b>Нет запроса на микрофон:</b> адрес открыт без https://.</li><li><b>Звук пропадает:</b> заблокировался экран телефона или браузер свёрнут.</li><li><b>Живой звук не соединился:</b> телефон и компьютер в разных сетях. Запись всё равно идёт на телефоне, дорожка придёт после остановки.</li><li><b>«Срок доступа закончился»:</b> попросите администратора продлить доступ.</li></ul></div>';
    return () => {};
  }

  /* ---------- запуск ---------- */
  async function boot() {
    try { await refreshMe(); } catch { me = null; }
    route();
    setInterval(async () => {
      if (!me) return;
      const prev = me.status;
      try { await refreshMe(); } catch (e) { if (e.status === 401) { me = null; if (!busy.phone && !busy.pc) route(); } return; }
      if (!me) { route(); return; }
      renderWho();
      if (me.status !== prev && !(busy.phone || busy.pc)) route();
    }, 20000);
  }
  boot();
})();
