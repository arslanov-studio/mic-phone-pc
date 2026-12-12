<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Мастер установки: Телефон как микрофон</title>
<style>
:root{--bg:#fff;--surface:#fffaf5;--ink:#2b1d14;--muted:#6b594b;--line:#e4d8ca;--accent:#a8531a;--accent-ink:#fff;--ok:#2e7a46;--warn:#8a6d00;--bad:#b3261e;--tint:#fbf1e6;
 --sans:Roboto,system-ui,-apple-system,"Segoe UI",Arial,sans-serif;--mono:"Roboto Mono",ui-monospace,Menlo,Consolas,monospace;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#1c1511;--surface:#261d17;--ink:#f3e9df;--muted:#b3a294;--line:#3a2e25;--accent:#f0a35e;--accent-ink:#2a1604;--ok:#6fcf8f;--warn:#e6c14d;--bad:#ff8b80;--tint:#2f2319;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 var(--sans);padding:16px max(16px,env(safe-area-inset-right)) 40px max(16px,env(safe-area-inset-left))}
.wrap{max-width:1180px;margin:0 auto;display:flex;flex-direction:column;gap:16px}
h1,h2,h3{margin:0;font-weight:600;line-height:1.25}h1{font-size:1.4rem}h2{font-size:1.1rem}h3{font-size:.95rem}p{margin:0}
.muted{color:var(--muted)}.small{font-size:.85rem}.mono{font-family:var(--mono)}[hidden]{display:none!important}
.cols{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:16px;align-items:start}
@media (max-width:900px){.cols{grid-template-columns:minmax(0,1fr)}}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:18px;display:flex;flex-direction:column;gap:14px;min-width:0}
fieldset{border:1px solid var(--line);border-radius:10px;padding:10px 14px;margin:0;display:flex;flex-direction:column;gap:2px;min-width:0}legend{font-weight:500;font-size:.9rem;padding:0 6px}
label{font-weight:500;font-size:.9rem}.field{display:flex;flex-direction:column;gap:6px;min-width:0}
input[type=text],input[type=password],select{width:100%;font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:9px 12px;min-height:42px}
input:focus-visible,select:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.opt{display:flex;gap:10px;align-items:flex-start;font-weight:400;padding:6px 0;cursor:pointer}.opt input{margin-top:4px;accent-color:var(--accent);width:17px;height:17px;flex:none}
.opt b{font-weight:500}.opt span{display:block}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.row>input{flex:1 1 160px;min-width:0}
.btn{appearance:none;font:500 .92rem var(--sans);color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:9px 14px;min-height:42px;cursor:pointer}
.btn:hover{border-color:var(--muted)}.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}.btn:disabled{opacity:.45;cursor:not-allowed}
.err{color:var(--bad);font-size:.85rem}.note{background:var(--tint);border:1px solid var(--line);border-radius:8px;padding:10px 14px;font-size:.9rem}
.tabs{display:flex;gap:4px;overflow-x:auto;border-bottom:1px solid var(--line)}
.tabs button{appearance:none;background:none;border:0;border-bottom:3px solid transparent;color:var(--muted);font:500 .95rem var(--sans);padding:10px 14px;cursor:pointer;white-space:nowrap;min-height:44px}
.tabs button[aria-selected=true]{color:var(--ink);border-bottom-color:var(--accent)}
pre{margin:0;padding:12px;background:var(--bg);border:1px solid var(--line);border-radius:10px;font:.8rem/1.5 var(--mono);overflow:auto;max-height:340px;white-space:pre}
ol,ul{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:16px}.grid2>*{min-width:0}
.toast{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(16px + env(safe-area-inset-bottom));background:var(--ink);color:var(--bg);padding:10px 16px;border-radius:10px;font-size:.9rem;max-width:min(90vw,420px)}
code{font-family:var(--mono);font-size:.9em}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>Мастер установки: Телефон как микрофон</h1>
    <p class="muted">Один файл, работает без интернета и ничего не отправляет. Он формирует скрипт для Linux-сервера (Ubuntu 24.04 или Debian 13); сам по себе ничего не устанавливает. Файлы портала уже внутри скрипта (<span id="payload-size"></span>).</p>
  </header>
  <div class="cols">
    <form class="panel" id="form" autocomplete="off" onsubmit="return false">
      <h2>1. Как будет открываться портал</h2>
      <fieldset><legend>Тип установки</legend>
        <label class="opt"><input type="radio" name="type" value="domain" checked><span><b>На домен</b><span class="muted small">Адрес вида mic.example.com, сертификат Let's Encrypt выпустит Caddy.</span></span></label>
        <label class="opt"><input type="radio" name="type" value="extip"><span><b>На внешний IP</b><span class="muted small">Открывается по публичному IP-адресу сервера, сертификат Let's Encrypt для IP.</span></span></label>
        <label class="opt"><input type="radio" name="type" value="intip"><span><b>На внутренний IP или за VPN</b><span class="muted small">Адрес из локальной сети или VPN, нужен свой сертификат и его установка на телефон.</span></span></label>
      </fieldset>
      <div class="field"><label for="addr" id="addr-l">Домен</label><input id="addr" type="text" spellcheck="false" autocapitalize="none" placeholder="mic.example.com"><p class="err" id="addr-e" hidden></p></div>
      <fieldset><legend>Где открыть</legend>
        <label class="opt"><input type="radio" name="place" value="own" checked><span><b id="own-l">Отдельный адрес</b><span class="muted small" id="own-d">Свой блок в Caddy, ничего не пересекается с другими сайтами.</span></span></label>
        <label class="opt"><input type="radio" name="place" value="path"><span><b>Путь /mic/ на уже существующем адресе</b><span class="muted small">Скрипт сам Caddyfile не меняет: покажет фрагмент для вставки в ваш блок.</span></span></label>
      </fieldset>
      <div class="field" id="port-f" hidden><label for="port" id="port-l">Порт</label><input id="port" type="text" inputmode="numeric" value="8443"><p class="err" id="port-e" hidden></p></div>
      <div class="field"><label for="caddy">Caddy</label>
        <select id="caddy"><option value="find">Найти существующий и добавить настройки (если нет, создать свой)</option><option value="create">Создать свой Caddy (когда на сервере его ещё нет)</option><option value="snippet">Ничего не менять, только дать фрагмент</option></select>
        <p class="muted small" id="caddy-d"></p></div>
      <fieldset id="cert-f" hidden><legend>Сертификат для внутренней сети</legend>
        <label class="opt"><input type="radio" name="cert" value="internal" checked><span><b>Внутренний центр Caddy (tls internal)</b><span class="muted small">Ничего создавать не нужно. Скрипт возьмёт корневой сертификат Caddy и предложит скачать его на телефоне.</span></span></label>
        <label class="opt"><input type="radio" name="cert" value="own"><span><b>Свой сертификат через OpenSSL</b><span class="muted small">Скрипт создаст центр сертификации и сертификат на 825 дней. Нужен, если политика сети требует свой CA.</span></span></label>
      </fieldset>
      <h2>2. Сервер и доступ</h2>
      <div class="grid2">
        <div class="field"><label for="dir">Папка установки</label><input id="dir" type="text" value="/opt/mic-portal" spellcheck="false"><p class="err" id="dir-e" hidden></p></div>
        <div class="field"><label for="tz">Часовой пояс</label><select id="tz"><option>Asia/Yekaterinburg</option><option>Europe/Moscow</option><option>Asia/Almaty</option><option>Asia/Novosibirsk</option><option>Asia/Tashkent</option><option>Europe/Berlin</option><option>UTC</option></select><p class="muted small">Доступ на N дней действует до 23:59 по этому поясу.</p></div>
      </div>
      <div class="grid2">
        <div class="field"><label for="alogin">Логин администратора</label><input id="alogin" type="text" value="admin" spellcheck="false" autocapitalize="none"><p class="err" id="alogin-e" hidden></p></div>
        <div class="field"><label for="aemail">Почта администратора</label><input id="aemail" type="text" spellcheck="false" autocapitalize="none" placeholder="you@example.com"><p class="err" id="aemail-e" hidden></p></div>
      </div>
      <div class="field"><label for="apass">Пароль администратора</label>
        <div class="row"><input id="apass" type="password" spellcheck="false" autocomplete="new-password"><button class="btn" id="gen" type="button">Сгенерировать</button><label class="opt" style="padding:0"><input type="checkbox" id="show"> Показать</label></div>
        <p class="muted small">От 8 символов; нельзя пробел, кавычки, $, обратную косую и обратный апостроф. Пароль попадёт в файл .env на сервере (доступ только root).</p><p class="err" id="apass-e" hidden></p></div>
      <label class="opt" id="turn-f"><input type="checkbox" id="turn"><span><b>Установить TURN-сервер (coturn)</b><span class="muted small">Нужен, только если телефон и компьютер бывают в разных сетях. В одной сети и за VPN не нужен.</span></span></label>
    </form>

    <section class="panel" id="out">
      <div class="tabs" role="tablist" id="tabs">
        <button type="button" role="tab" data-t="install" aria-selected="true">Установка</button>
        <button type="button" role="tab" data-t="caddy" aria-selected="false">Caddy</button>
        <button type="button" role="tab" data-t="help" aria-selected="false">Инструкция</button>
        <button type="button" role="tab" data-t="remove" aria-selected="false">Удаление</button>
      </div>
      <div id="t-install" class="tabpane">
        <p class="note" id="invalid" hidden>Заполните адрес, почту и пароль администратора слева, и здесь появятся кнопки.</p>
        <div id="ready" style="display:flex;flex-direction:column;gap:14px">
          <h3>Что сделает скрипт</h3><ol id="plan"></ol>
          <div class="row"><button class="btn primary" id="dl" type="button">Скачать install-mic-portal.sh</button><button class="btn" id="cp" type="button">Копировать для вставки в SSH</button></div>
          <details><summary class="small muted" style="cursor:pointer">Начало скрипта (файлы портала внутри не показаны)</summary><pre id="preview"></pre></details>
        </div>
      </div>
      <div id="t-caddy" class="tabpane" hidden></div>
      <div id="t-help" class="tabpane" hidden></div>
      <div id="t-remove" class="tabpane" hidden>
        <p>Удаляет контейнеры портала и свой блок из Caddyfile. Чужие сайты не затрагиваются. Данные (пользователи, база) остаются, пока вы не добавите <code>--purge</code>.</p>
        <p class="small muted">Тот же скрипт уже лежит на сервере: <code class="mono">sudo bash &lt;папка&gt;/uninstall.sh</code>. Отдельный файл нужен, если папку удалили.</p>
        <div class="row"><button class="btn primary" id="dl-un" type="button">Скачать uninstall-mic-portal.sh</button><button class="btn" id="cp-un" type="button">Копировать для вставки в SSH</button></div>
      </div>
    </section>
  </div>
</div>
<div class="toast" id="toast" role="status" hidden></div>
<script>
"use strict";
const BASH_INSTALL = __BASH_INSTALL__;
const BASH_UNINSTALL = __BASH_UNINSTALL__;
const PAYLOAD_B64 = "__PAYLOAD__";

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const shq = (v) => "'" + String(v).replace(/'/g, "'\\''") + "'";
const fill = (tpl, map) => Object.keys(map).reduce((t, k) => t.split("@@" + k + "@@").join(map[k]), tpl);
const wrap76 = (s) => s.replace(/.{1,76}/g, "$&\n").trimEnd();

const RE = {
  domain: /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i,
  ipv4: /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/,
  host: /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i,
  dir: /^\/[A-Za-z0-9_\-./]{1,100}$/,
  login: /^[a-z0-9_.-]{3,24}$/,
  email: /^[^\s@'"$`\\]+@[^\s@'"$`\\]+\.[^\s@'"$`\\]{2,}$/,
  pass: /^[A-Za-z0-9!@#%^&*()_+=.,:;?\/~-]{8,64}$/,
};

function collect() {
  const v = (n) => document.querySelector('input[name=' + n + ']:checked').value;
  return { type: v("type"), place: v("place"), cert: v("cert"), addr: $("#addr").value.trim(), port: $("#port").value.trim(), caddy: $("#caddy").value,
    dir: $("#dir").value.trim(), tz: $("#tz").value, login: $("#alogin").value.trim().toLowerCase(), email: $("#aemail").value.trim().toLowerCase(),
    pass: $("#apass").value, turn: $("#turn").checked && v("type") !== "intip" };
}

function validate(p) {
  const e = {};
  if (p.type === "domain") { if (!RE.domain.test(p.addr)) e.addr = "Введите домен, например mic.example.com."; }
  else if (p.type === "extip") { if (!RE.ipv4.test(p.addr)) e.addr = "Введите IPv4-адрес сервера, например 203.0.113.10."; }
  else if (!RE.ipv4.test(p.addr) && !(RE.host.test(p.addr) && p.addr.includes("."))) e.addr = "Введите внутренний IP (192.168.1.10) или имя из вашей сети (mic.lan).";
  if (p.type !== "domain") {
    const need = p.place === "own";
    if (need || p.port) { const n = Number(p.port); if (!/^\d{1,5}$/.test(p.port) || n < 1 || n > 65535) e.port = "Порт от 1 до 65535."; else if (need && p.type === "extip" && (n === 80)) e.port = "Порт 80 нужен Caddy для сертификата, выберите другой."; }
  }
  if (!RE.dir.test(p.dir)) e.dir = "Абсолютный путь, например /opt/mic-portal.";
  if (!RE.login.test(p.login)) e.login = "Логин: 3–24 символа, латиница, цифры, _ . -";
  if (!RE.email.test(p.email) || p.email.length > 120) e.email = "Введите почту, например you@example.com.";
  if (!RE.pass.test(p.pass)) e.pass = "Пароль 8–64 символа без пробелов, кавычек, $, \\ и `.";
  return e;
}

function params(p) {
  const portNeeded = p.type !== "domain";
  return { INSTALL_TYPE: p.type, ADDR: p.addr, PLACE: p.place, PORT: portNeeded ? p.port : "", CADDY_MODE: p.caddy, CERT_MODE: p.type === "intip" ? p.cert : "internal",
    INSTALL_DIR: p.dir, TZ_NAME: p.tz, ADMIN_LOGIN: p.login, ADMIN_EMAIL: p.email, ADMIN_PASSWORD: p.pass, WITH_TURN: p.turn ? "1" : "0" };
}

function generate(p, opts) {
  opts = opts || {};
  const stamp = new Date().toLocaleString("ru-RU");
  const map = params(p); const q = {};
  Object.keys(map).forEach((k) => { q[k] = shq(map[k]); });
  q.GENERATED = stamp;
  const un = fill(BASH_UNINSTALL, { GENERATED: stamp, INSTALL_DIR: q.INSTALL_DIR });
  const base = fill(BASH_INSTALL, Object.assign({}, q, { UNINSTALL: "@@U@@", PAYLOAD: "@@P@@" }));
  const install = base.split("@@U@@").join(un).split("@@P@@").join(opts.noPayload ? "(файлы портала: " + Math.round(PAYLOAD_B64.length / 1365) + " КБ в сжатом виде, здесь не показаны)" : wrap76(PAYLOAD_B64));
  return { install, uninstall: un };
}

function urlOf(p) {
  const suffix = p.type !== "domain" && p.port && p.port !== "443" ? ":" + p.port : "";
  return "https://" + p.addr + suffix + (p.place === "path" ? "/mic/" : "/");
}
function snippetOf(p, own) {
  const up = "mic-portal:3000";
  if (p.place === "path") return "    # внутрь уже существующего блока " + p.addr + " добавьте:\n    handle_path /mic/* {\n        reverse_proxy " + up + "\n    }";
  const site = p.type === "domain" ? p.addr : "https://" + p.addr + ":" + p.port;
  const tls = p.type === "intip" ? "\n    tls " + (p.cert === "own" ? "/etc/caddy/mic-certs/mic.crt /etc/caddy/mic-certs/mic.key" : "internal") : "";
  return site + " {" + tls + "\n    reverse_proxy " + up + "\n}";
}

function planOf(p) {
  const a = [];
  a.push("Проверит систему и права; при ключе --dry-run только покажет план и ничего не изменит.");
  a.push("Установит Docker из официального репозитория, если его нет.");
  if (p.caddy === "snippet") a.push("Caddy не тронет: запустит портал и покажет фрагмент для вставки.");
  else if (p.caddy === "create") a.push("Создаст свой Caddy (контейнер mic-caddy). Если на сервере уже есть Caddy, остановится и объяснит почему.");
  else if (p.place === "path") a.push("Найдёт ваш Caddy и подключит к нему портал, но Caddyfile не изменит: покажет фрагмент для существующего блока.");
  else a.push("Найдёт ваш Caddy (контейнер или служба). Добавит один блок между метками # BEGIN/END mic-portal, сделав копию Caddyfile. Другие сайты и контейнеры не затрагиваются. Если Caddy не найден, создаст свой.");
  if (p.caddy !== "snippet" && p.place !== "path") a.push("Проверит новый конфиг командой caddy validate; при ошибке вернёт файл из копии. Применит через caddy reload, без перезапуска.");
  a.push("Развернёт портал в " + p.dir + ", создаст администратора " + p.login + " и запустит контейнер mic-portal (порт наружу не публикуется).");
  if (p.type === "intip") a.push(p.cert === "own" ? "Создаст свой центр сертификации и сертификат для " + p.addr + ", положит ca.crt в портал." : "Возьмёт корневой сертификат Caddy и положит ca.crt в портал: телефон скачает его по ссылке " + urlOf(p) + "ca.crt.");
  if (p.turn) a.push("Запустит coturn (TURN/STUN). Откройте в файрволе UDP 3478 и UDP 49160-49200.");
  a.push("Проверит, что " + urlOf(p) + " отвечает, и выведет итог.");
  return a;
}

function certHelp(p) {
  if (p.type !== "intip") return "";
  const u = urlOf(p);
  return '<div class="note">Адрес внутренней сети: телефону нужно доверять сертификату. Корневой сертификат (файл <code>ca.crt</code>) скачивается на телефоне по ссылке <b>' + u + 'ca.crt</b> (на странице предупреждения выберите «Дополнительно», «Всё равно перейти»; это нужно один раз).</div>' +
    '<div class="grid2"><div><h3>iPhone</h3><ol><li>Откройте ссылку на сертификат в Safari, нажмите «Разрешить» и «Закрыть».</li><li>«Настройки», вверху «Профиль загружен», «Установить», код-пароль, ещё раз «Установить».</li><li>«Основные → Об этом устройстве → Доверие сертификатов», включите переключатель.</li><li>Откройте ' + u + ' в Safari. Предупреждения быть не должно.</li></ol></div>' +
    '<div><h3>Android</h3><ol><li>Скачайте ca.crt по ссылке выше.</li><li>«Настройки → Безопасность → Шифрование и учётные данные → Установить сертификат → Сертификат ЦС». Названия зависят от производителя.</li><li>Подтвердите предупреждение и выберите файл.</li><li>Перезапустите Chrome и откройте ' + u + '.</li></ol></div></div>' +
    '<h3>Если сертификат Caddy нужно взять вручную</h3><pre>docker cp ИМЯ_КОНТЕЙНЕРА_CADDY:/data/caddy/pki/authorities/local/root.crt ./ca.crt\ndocker cp ./ca.crt mic-portal:/data/ca.crt</pre>' +
    '<h3>Свой сертификат вручную (OpenSSL)</h3><pre>openssl genrsa -out ca.key 4096\nopenssl req -x509 -new -key ca.key -sha256 -days 3650 -subj "/CN=Mic Portal CA" -out ca.crt\nopenssl genrsa -out mic.key 2048\nopenssl req -new -key mic.key -subj "/CN=' + p.addr + '" -out mic.csr\nprintf "subjectAltName=' + (RE.ipv4.test(p.addr) ? "IP:" : "DNS:") + p.addr + '\\nextendedKeyUsage=serverAuth\\nbasicConstraints=CA:FALSE\\n" > ext.cnf\nopenssl x509 -req -in mic.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out mic.crt -days 825 -sha256 -extfile ext.cnf</pre>' +
    '<p class="small muted">Адрес сервера обязательно указывается в subjectAltName, иначе браузер отвергнет сертификат. Через 825 дней выпустите сертификат заново; ca.crt на телефонах менять не придётся.</p>';
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function helpHtml(p) {
  return '<h3>Установка по шагам</h3><ol>' +
    '<li>Нажмите «Скачать install-mic-portal.sh» на вкладке «Установка» и перенесите файл на сервер: <code>scp install-mic-portal.sh пользователь@сервер:~</code>. Либо нажмите «Копировать для вставки в SSH» и вставьте текст в окно терминала на сервере (он занимает несколько сотен килобайт, вставка идёт медленно).</li>' +
    '<li>На сервере сначала проверка без изменений: <code>sudo bash install-mic-portal.sh --dry-run</code>. Прочитайте отчёт: что найдено, что будет сделано.</li>' +
    '<li>Если отчёт верный: <code>sudo bash install-mic-portal.sh</code>.</li>' +
    '<li>Откройте <b>' + esc(urlOf(p)) + '</b> и войдите как <b>' + esc(p.login) + '</b>.</li>' +
    (p.type === "intip" ? '<li>Установите сертификат на телефоны (ниже).</li>' : '') +
    '<li>Пользователи регистрируются сами, вы одобряете заявки в разделе «Админ» и выбираете срок в днях.</li></ol>' +
    '<h3>Полезные команды</h3><pre>cd ' + esc(p.dir) + '\ndocker compose ps\ndocker compose logs --tail 50\ndocker compose restart\ncat /var/log/mic-portal-install.log</pre>' +
    '<p class="small muted">Звук и видео на сервере не сохраняются. Файл с телефона хранится до скачивания, но не дольше двух часов. За префиксом /mic/ адрес открывайте со слэшем на конце.</p>' + certHelp(p);
}

function render() {
  const pe = $("#port");
  if (pe.dataset.t !== "1") { const want = document.querySelector("input[name=place]:checked").value === "path" ? "" : "8443"; if (pe.value !== want) pe.value = want; }
  const p = collect(), e = validate(p);
  const t = p.type;
  $("#addr-l").textContent = { domain: "Домен", extip: "Внешний IP сервера", intip: "Внутренний IP, адрес в VPN или имя в сети" }[t];
  $("#addr").placeholder = { domain: "mic.example.com", extip: "203.0.113.10", intip: "192.168.1.10" }[t];
  $("#own-l").textContent = t === "domain" ? "Отдельный домен или поддомен" : "Отдельный порт";
  $("#own-d").textContent = t === "domain" ? "Свой блок в Caddy с этим доменом." : "Свой блок https://адрес:порт, не пересекается с другими сайтами.";
  $("#port-f").hidden = !(t !== "domain" && (p.place === "own" || p.place === "path"));
  $("#port-l").textContent = p.place === "own" ? "Порт для портала" : "Порт существующего блока (пусто, если 443)";
  $("#cert-f").hidden = t !== "intip"; $("#turn-f").hidden = t === "intip";
  $("#caddy-d").textContent = { find: "Безопаснее всего: ваш Caddy не перезапускается, блок добавляется между метками и убирается при удалении.", create: "Для сервера, где Caddy ещё нет. Если он есть, скрипт остановится.", snippet: "Скрипт запустит только портал, а фрагмент вы вставите сами." }[p.caddy];
  [["addr", e.addr], ["port", e.port], ["dir", e.dir], ["alogin", e.login], ["aemail", e.email], ["apass", e.pass]].forEach(([id, m]) => {
    const el = $("#" + id + "-e"); if (!el) return;
    const touched = $("#" + id).dataset.t === "1";
    el.hidden = !(m && touched); el.textContent = m || "";
  });
  const ok = Object.keys(e).length === 0;
  $("#invalid").hidden = ok; $("#ready").hidden = !ok;
  if (ok) {
    $("#plan").innerHTML = planOf(p).map((x) => "<li>" + esc(x) + "</li>").join("");
    $("#preview").textContent = generate(p, { noPayload: true }).install.split("\n").slice(0, 60).join("\n") + "\n...";
    $("#t-caddy").innerHTML = '<p>Блок, который попадёт в Caddyfile (если выбрано автоматическое добавление, он будет внутри меток <code>' + "# BEGIN mic-portal</code> и <code># END mic-portal</code>):</p><pre>" + esc(snippetOf(p)) + '</pre><p class="small muted">Контейнер портала называется <code>mic-portal</code>. Caddy должен видеть его в одной Docker-сети: скрипт подключает портал к сети вашего Caddy, а если Caddy в стандартной сети, подключает Caddy к сети mic-net без перезапуска.</p>' +
      (p.type === "extip" ? '<div class="note">Сертификат Let\'s Encrypt для IP-адреса короткоживущий, Caddy продлевает его сам, пока снаружи открыты порты 80 и 443. Если Caddy не выпустит сертификат на IP, используйте домен или тип «внутренний IP».</div>' : "") +
      (p.type === "intip" && p.cert === "own" ? '<div class="note">Для своих сертификатов Caddy должен видеть папку /etc/caddy как каталог. Если у вашего Caddy подключён только файл Caddyfile, скрипт переключится на tls internal и сообщит об этом.</div>' : "");
    $("#t-help").innerHTML = helpHtml(p);
  }
  $("#dl").disabled = !ok; $("#cp").disabled = !ok;
}

function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 3200); }
function download(name, text) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/x-shellscript;charset=utf-8" })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function copy(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg); return; } catch (_) { /* запасной способ */ }
  const ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0"; document.body.appendChild(ta); ta.select();
  try { document.execCommand("copy"); toast(okMsg); } catch (_) { toast("Не удалось скопировать, скачайте файл"); }
  ta.remove();
}
const forSsh = (name, body, delim) => "cat > " + name + " <<'" + delim + "'\n" + body + "\n" + delim + "\nchmod +x " + name + "\necho Готово: sudo bash " + name + " --dry-run\n";

$("#dl").onclick = () => { download("install-mic-portal.sh", generate(collect()).install + "\n"); toast("Файл скачан. Дальше: инструкция на соседней вкладке."); };
$("#cp").onclick = () => copy(forSsh("install-mic-portal.sh", generate(collect()).install, "MIC_INSTALL_EOF"), "Скопировано. Вставьте в терминал на сервере.");
$("#dl-un").onclick = () => download("uninstall-mic-portal.sh", generate(collectSafe()).uninstall + "\n");
$("#cp-un").onclick = () => copy(forSsh("uninstall-mic-portal.sh", generate(collectSafe()).uninstall, "MIC_UNINSTALL_FILE_EOF"), "Скопировано.");
function collectSafe() { const p = collect(); if (!RE.dir.test(p.dir)) p.dir = "/opt/mic-portal"; return p; }
$("#gen").onclick = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789", r = new Uint32Array(16); crypto.getRandomValues(r);
  $("#apass").value = Array.from(r, (n) => chars[n % chars.length]).join(""); $("#apass").dataset.t = "1"; $("#show").checked = true; $("#apass").type = "text"; render();
};
$("#show").onchange = (e) => { $("#apass").type = e.target.checked ? "text" : "password"; };
$$("#tabs button").forEach((b) => { b.onclick = () => {
  $$("#tabs button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
  $$(".tabpane").forEach((x) => { x.hidden = x.id !== "t-" + b.dataset.t; });
}; });
$$("#form input, #form select").forEach((el) => { el.addEventListener("input", () => { el.dataset.t = "1"; render(); }); el.addEventListener("change", render); el.addEventListener("blur", () => { el.dataset.t = "1"; render(); }); });
$("#payload-size").textContent = Math.round(PAYLOAD_B64.length / 1365) + " КБ";
window.MicWizard = { generate, validate, collect, params };
render();
</script>
</body>
</html>
