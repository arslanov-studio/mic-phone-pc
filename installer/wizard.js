// ScreenMic Studio: мастер установки. Работает офлайн, ничего никуда не отправляет.
// Данные приложения (PAYLOAD, SHA, INSTALL, DOC, MANIFEST) подставляет tools/build-installer.py.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shell = (s) => "'" + String(s).replaceAll("'", "'\\''") + "'";

// ---------- настройки по умолчанию (то, что понимает install.sh) ----------
const cfg = {
  TYPE: 'domain', ADDRESS: '', HTTPS_PORT: '443', BASE: '/', MODE: 'auto', CADDY_EDIT: 'auto',
  NETWORK: '', BIND_IP: '', APP_PORT: 'auto', INSTANCE: 'main', TZ_NAME: 'Asia/Yekaterinburg',
  ADMIN_EMAIL: '', REGISTRATION: 'approval', TURN_ENABLED: 'no', TURN_BIND: '', TURN_EXTERNAL: '',
  TURN_PORT: '3478', TURN_MIN: '49160', TURN_MAX: '49200',
};
const TYPES = [
  { id: 'domain', title: 'Через свой домен', badge: 'Рекомендуем', text: 'У вас есть адрес вида screen.example.com. Защищённое соединение настроится само.' },
  { id: 'public', title: 'По IP-адресу сервера из интернета', text: 'Домена нет, но у сервера есть постоянный публичный IP. Сертификат живёт несколько дней и обновляется сам.' },
  { id: 'local', title: 'Только в моей сети или через VPN', text: 'Портал виден только дома, в офисе или по VPN. Телефону один раз нужно показать сертификат: мы подробно объясним как.' },
];
const ZONES = [
  ['Asia/Yekaterinburg', 'Екатеринбург (UTC+5)'], ['Europe/Moscow', 'Москва (UTC+3)'], ['Europe/Kaliningrad', 'Калининград (UTC+2)'],
  ['Asia/Omsk', 'Омск (UTC+6)'], ['Asia/Novosibirsk', 'Новосибирск (UTC+7)'], ['Asia/Krasnoyarsk', 'Красноярск (UTC+7)'],
  ['Asia/Irkutsk', 'Иркутск (UTC+8)'], ['Asia/Yakutsk', 'Якутск (UTC+9)'], ['Asia/Vladivostok', 'Владивосток (UTC+10)'],
  ['Asia/Almaty', 'Алма-Ата (UTC+5)'], ['Asia/Tashkent', 'Ташкент (UTC+5)'], ['Europe/Kyiv', 'Киев (UTC+2)'], ['Europe/Minsk', 'Минск (UTC+3)'],
  ['Europe/Berlin', 'Берлин (UTC+1)'], ['UTC', 'Всемирное время (UTC)'],
];
const TABS = ['Установить', 'Обновить', 'Обслуживание', 'Инструкции', 'Исходники'];
const STEPS = ['Способ входа', 'Адрес', 'Почта', 'Установка'];
let tab = 'Установить', step = 0, theme = 'system', toastTimer;
const touched = new Set();
try { theme = localStorage.getItem('screenmic-installer-theme') || 'system'; } catch (e) { /* без сохранения */ }

// ---------- проверка введённого ----------
const RE_DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const RE_IPV4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/;
const RE_EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const RE_NAME = /^[a-z][a-z0-9-]{0,23}$/;
function problems() {
  const e = {};
  if (cfg.TYPE === 'domain') {
    if (!cfg.ADDRESS) e.ADDRESS = 'Введите домен, например screen.example.com.';
    else if (RE_IPV4.test(cfg.ADDRESS)) e.ADDRESS = 'Это IP-адрес. Вернитесь на шаг 1 и выберите другой способ, либо введите домен.';
    else if (!RE_DOMAIN.test(cfg.ADDRESS)) e.ADDRESS = 'Домен выглядит неправильно. Пример: screen.example.com (без https:// и без пробелов).';
  } else if (!RE_IPV4.test(cfg.ADDRESS)) {
    e.ADDRESS = cfg.ADDRESS ? 'IP-адрес должен состоять из четырёх чисел от 0 до 255, например 192.168.1.10.' : 'Введите IP-адрес сервера, например 192.168.1.10.';
  }
  if (!RE_EMAIL.test(cfg.ADMIN_EMAIL)) e.ADMIN_EMAIL = cfg.ADMIN_EMAIL ? 'Почта выглядит неправильно. Пример: ivan@example.com.' : 'Введите вашу почту: по ней вы будете входить.';
  const port = Number(cfg.HTTPS_PORT);
  if (!/^\d{1,5}$/.test(cfg.HTTPS_PORT) || port < 1 || port > 65535) e.HTTPS_PORT = 'Порт: число от 1 до 65535. Обычно 443.';
  else if (cfg.TYPE !== 'local' && port !== 443) e.HTTPS_PORT = 'Для домена и публичного IP нужен порт 443.';
  if (!RE_NAME.test(cfg.INSTANCE)) e.INSTANCE = 'Только маленькие латинские буквы, цифры и дефис; начинать с буквы.';
  return e;
}
const stepFields = [[], ['ADDRESS'], ['ADMIN_EMAIL', 'HTTPS_PORT', 'INSTANCE'], []];
const stepOk = (n) => stepFields[n].every((k) => !problems()[k]);

// ---------- что получится ----------
const originOf = () => `https://${cfg.ADDRESS || 'адрес-сервера'}${cfg.HTTPS_PORT === '443' ? '' : ':' + cfg.HTTPS_PORT}`;
const dirOf = () => '/opt/screenmic/' + cfg.INSTANCE;
const portalUrl = () => originOf() + cfg.BASE;
const labelType = () => TYPES.find((t) => t.id === cfg.TYPE).title;
function summaryRows() {
  const caddy = cfg.CADDY_EDIT === 'manual' ? 'Покажем фрагмент, вы вставите сами' : 'Найдём ваш Caddy и аккуратно добавим настройку. Если Caddy нет, создадим свой';
  const reg = { approval: 'Вы одобряете каждого вручную', invite: 'Только по ссылкам-приглашениям', closed: 'Регистрация закрыта' }[cfg.REGISTRATION];
  return [
    ['Адрес портала', portalUrl()], ['Как открывается', labelType()], ['Администратор', cfg.ADMIN_EMAIL || 'почта пока не указана'],
    ['Регистрация', reg], ['Caddy', caddy], ['Папка на сервере', dirOf()],
  ];
}
function prerequisites() {
  if (cfg.TYPE === 'domain') return ['Домен должен уже указывать на IP вашего сервера (запись «A» у регистратора домена).', 'На сервере должны быть доступны порты 80 и 443 из интернета (сертификат выдаётся автоматически).'];
  if (cfg.TYPE === 'public') return ['Сервер должен иметь постоянный публичный IP-адрес.', 'Порты 80 и 443 должны быть доступны из интернета.', 'Если Caddy уже установлен, у него должна быть свежая версия (поддержка сертификатов для IP).'];
  return ['Телефон и компьютер должны быть в той же сети (или подключены к тому же VPN), что и сервер.', 'Сертификат придётся один раз установить на телефон и компьютер: инструкция будет в конце установки и на вкладке «Инструкции».'];
}

// ---------- сборка скрипта ----------
function generated(update = false) {
  const c = { ...cfg };
  if (update) Object.assign(c, { TYPE: 'local', ADDRESS: '192.0.2.1', ADMIN_EMAIL: 'update@example.com', HTTPS_PORT: '443', BASE: '/', MODE: 'auto', TURN_ENABLED: 'no' });
  else if (Object.keys(problems()).length) throw new Error('Не все поля заполнены');
  if (update && !RE_NAME.test(c.INSTANCE)) throw new Error('Проверьте имя установки');
  if (c.TYPE === 'public') c.HTTPS_PORT = '443';
  const lines = Object.entries(c).map(([k, v]) => `${k}=${shell(v)}`).join('\n');
  const body = PAYLOAD.match(/.{1,76}/g).join('\n');
  return INSTALL.replace('@@CONFIG@@', () => lines).replace('@@SHA@@', SHA).replace('@@PAYLOAD@@', () => body);
}
function pasteBlock(update, dry) {
  const script = generated(update);
  const flags = [update ? '--update' : '', dry ? '--dry-run' : ''].filter(Boolean).join(' ');
  return `if p=$(mktemp) && cat > "$p" <<'SCREENMIC_SCRIPT_END'\n${script}\nSCREENMIC_SCRIPT_END\nthen\n  sudo bash "$p" ${flags}; sm_rc=$?; rm -f -- "$p"; echo "ScreenMic: код завершения $sm_rc"\nelse\n  echo 'Не удалось создать временный файл'\nfi\n`;
}

// ---------- разметка ----------
function field(key, label, help, attrs = '') {
  const bad = touched.has(key) && problems()[key];
  return `<div class="field"><label for="f-${key}">${label}</label>${help ? `<p class="help">${help}</p>` : ''}
    <input id="f-${key}" data-k="${key}" value="${esc(cfg[key])}" spellcheck="false" autocomplete="off" ${attrs}>
    <p class="err" id="e-${key}" role="alert">${bad ? esc(problems()[key]) : ''}</p></div>`;
}
function select(key, label, help, options) {
  return `<div class="field"><label for="f-${key}">${label}</label>${help ? `<p class="help">${help}</p>` : ''}
    <select id="f-${key}" data-k="${key}">${options.map(([v, t]) => `<option value="${esc(v)}"${cfg[key] === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></div>`;
}
function viewInstall() {
  const bar = `<ol class="steps" aria-label="Шаги">${STEPS.map((s, i) => `<li class="${i === step ? 'now' : i < step ? 'done' : ''}" ${i === step ? 'aria-current="step"' : ''}><span>${i + 1}</span>${s}</li>`).join('')}</ol>`;
  let h = '';
  if (step === 0) {
    h = `<h2>Как вы будете открывать портал?</h2><p class="help">Выберите один вариант. Если не уверены, подойдёт «Через свой домен» (если домен есть) или «Только в моей сети».</p>
      <div class="cards" role="radiogroup" aria-label="Способ входа">${TYPES.map((t) => `<label class="choice${cfg.TYPE === t.id ? ' on' : ''}"><input type="radio" name="TYPE" value="${t.id}" ${cfg.TYPE === t.id ? 'checked' : ''}>
        <span class="ct">${t.title}${t.badge ? ` <em>${t.badge}</em>` : ''}</span><span class="cd">${t.text}</span></label>`).join('')}</div>`;
  } else if (step === 1) {
    const L = { domain: ['Ваш домен', 'Введите адрес, по которому будете открывать портал, например screen.example.com. Его запись «A» должна указывать на этот сервер.', 'screen.example.com'],
      public: ['Публичный IP-адрес сервера', 'Четыре числа через точку. Узнать можно на сервере командой: curl ifconfig.me', '203.0.113.10'],
      local: ['IP-адрес сервера в вашей сети', 'Четыре числа через точку. Узнать можно на сервере командой: hostname -I (первое число).', '192.168.1.10'] }[cfg.TYPE];
    h = `<h2>${L[0]}</h2>${field('ADDRESS', 'Адрес', L[1], `placeholder="${L[2]}" inputmode="url"`)}
      <div class="note"><b>Что нужно заранее</b><ul>${prerequisites().map((x) => `<li>${x}</li>`).join('')}</ul></div>`;
  } else if (step === 2) {
    h = `<h2>Ваша почта</h2>${field('ADMIN_EMAIL', 'Почта администратора', 'Это ваш логин в портале. Пароль вы придумаете позже, прямо на сервере: он нигде не сохраняется в открытом виде и в этом мастере его нет.', 'placeholder="ivan@example.com" inputmode="email"')}
      <details class="adv" ${touched.has('adv') ? 'open' : ''}><summary>Дополнительные настройки (можно ничего не менять)</summary>
      ${select('CADDY_EDIT', 'Как подключить к вашему веб-серверу (Caddy)', 'Caddy — программа, которая даёт сайтам защищённое соединение. Рекомендуем «автоматически»: мы найдём её на сервере, сделаем копию её настроек, добавим одну запись между понятными метками и проверим. Если что-то пойдёт не так, всё вернётся как было. Если Caddy на сервере нет, мы поставим свой.', [['auto', 'Автоматически (рекомендуется)'], ['manual', 'Только показать, что вставить, я сделаю сам']])}
      ${select('BASE', 'Где открывать портал', 'Обычно отдельный адрес. Подпапка нужна, только если на этом адресе уже работает другой сайт.', [['/', 'Отдельный адрес (рекомендуется)'], ['/screenmic/', 'В подпапке /screenmic/ существующего сайта (вставить придётся вручную)']])}
      ${select('REGISTRATION', 'Кто может зарегистрироваться', 'Вы в любом случае управляете доступом и сроками. Заявки приходят в админ-панель.', [['approval', 'Любой может подать заявку, одобряю я (рекомендуется)'], ['invite', 'Только по моим ссылкам-приглашениям'], ['closed', 'Никто, регистрация закрыта']])}
      ${select('TURN_ENABLED', 'Связь телефона и компьютера через интернет', 'Если телефон и компьютер в одной сети или на одном VPN, это не нужно. Если они в разных местах, например телефон на мобильном интернете, может понадобиться «TURN»: вспомогательный сервер, который пересылает зашифрованный звук. Файлы и записи он не хранит. Потребуется открыть порты (мы напишем какие).', [['no', 'Не нужна'], ['yes', 'Нужна, поставить TURN']])}
      ${select('TZ_NAME', 'Часовой пояс', 'По нему считается «до конца дня» при выдаче доступа на несколько дней.', ZONES)}
      ${cfg.TYPE === 'local' ? field('HTTPS_PORT', 'Порт портала', 'Обычно 443. Если на сервере 443 занят чем-то другим, укажите другой, например 8443.', 'inputmode="numeric"') : ''}
      ${field('INSTANCE', 'Имя установки', 'Нужно только если вы ставите портал на этот сервер несколько раз (например, для тестов). Иначе оставьте main.')}
      </details>`;
  } else {
    const dry = `<div class="row"><button class="primary" id="b-dry">Скопировать проверку</button></div>`;
    h = `<h2>Готово, можно ставить</h2>
      <p class="help">Дальше всё делается на сервере. Мы подготовили готовый текст: его нужно вставить в окно терминала (SSH).</p>
      <ol class="todo">
        <li><b>Подключитесь к серверу</b> по SSH так же, как обычно.</li>
        <li><b>Сначала проверка.</b> Нажмите кнопку, вставьте скопированное в терминал сервера (правая кнопка мыши или Ctrl+Shift+V) и нажмите Enter. Скрипт ничего не изменит, только расскажет, что он собирается сделать.${dry}</li>
        <li><b>Установка.</b> Если отчёт вас устраивает, скопируйте установку и вставьте так же. Скрипт попросит придумать пароль администратора (не короче 12 символов; при вводе его не видно, это нормально) и ответить «y».
          <div class="row"><button class="primary" id="b-ssh">Скопировать установку</button><button id="b-file">Скачать файл install-screenmic.sh</button></div></li>
        <li><b>Откройте адрес</b> <code>${esc(portalUrl())}</code> и войдите с почтой <code>${esc(cfg.ADMIN_EMAIL)}</code> и придуманным паролем.</li>
        ${cfg.TYPE === 'local' ? '<li><b>Установите сертификат на телефон.</b> Скрипт покажет ссылку и отпечаток. Подробная инструкция: вкладка «Инструкции».</li>' : ''}
      </ol>
      <details><summary>Не получается вставить? Другой способ</summary><p class="help">Скачайте файл, загрузите его на сервер (например, командой <code>scp install-screenmic.sh пользователь@сервер:~</code>) и выполните <code>sudo bash install-screenmic.sh --dry-run</code>, затем <code>sudo bash install-screenmic.sh</code>.</p></details>
      <details><summary>Посмотреть начало скрипта</summary><pre id="preview"></pre></details>`;
  }
  const nav = `<div class="nav">${step > 0 ? '<button id="b-back">Назад</button>' : '<span></span>'}${step < 3 ? '<button class="primary" id="b-next">Далее</button>' : ''}</div>`;
  return `<div class="card main">${bar}${h}${nav}</div><aside class="card side" aria-label="Что получится"><h3>Что получится</h3><dl id="sum"></dl></aside>`;
}
function viewUpdate() {
  return `<div class="card main"><h2>Обновление</h2>
    <p>Чтобы обновить портал, откройте <b>новый файл мастера</b> (его вам пришлют или скачаете заново), перейдите на эту вкладку и выполните то же, что при установке. База пользователей, настройки и ваши записи не пропадут. Перед обновлением автоматически делается копия, а при ошибке можно откатиться.</p>
    ${field('INSTANCE', 'Имя установки', 'Если вы ничего не меняли при установке, оставьте main.')}
    <p class="note">Если в этот момент кто-то записывает, скрипт спросит, можно ли прервать запись. Лучше обновлять, когда записей нет.</p>
    <div class="row"><button class="primary" id="b-upd">Скопировать обновление</button><button id="b-upd-file">Скачать файл</button></div></div>`;
}
function viewCare() {
  const inst = esc(dirOf());
  const items = [
    ['Проверить, всё ли в порядке', 'doctor', 'Показывает, работает ли Docker, портал, база и сертификат.'], ['Посмотреть состояние', 'status', 'Коротко: запущено или нет.'],
    ['Сделать резервную копию', 'backup', 'Сохраняет базу пользователей и настройки (записей на сервере нет).'], ['Перезапустить портал', 'restart', 'Перезапускает только портал, другие ваши сервисы не затрагиваются.'],
    ['Посмотреть журнал', 'logs', 'Что происходило в последнее время (пароли и записи в журнал не попадают).'], ['Забыл пароль администратора', 'reset-admin', 'Задать новый пароль администратору.'],
    ['Удалить портал, сохранив данные', 'uninstall', 'Останавливает портал и убирает свою запись из Caddy. База пользователей и копии остаются, поэтому повторная установка найдёт старые данные.'],
    ['Удалить полностью, как будто не ставили', 'uninstall --purge', 'Удаляет портал, базу, тома, сеть и образ. Резервную копию перед этим кладёт в /opt/screenmic-backups. Спросит подтверждение: нужно ввести имя экземпляра.'],
  ];
  return `<div class="card main wide"><h2>Обслуживание</h2><p class="help">Команды выполняются на сервере. Нажмите «Копировать» и вставьте в терминал.</p>
    <div class="care">${items.map(([t, c, d]) => `<div class="item"><div><b>${t}</b><p class="help">${d}</p><code>sudo ${inst}/manage.sh ${c}</code></div><button data-copy="sudo ${inst}/manage.sh ${c}">Копировать</button></div>`).join('')}</div>
    <p class="help">Если установка называется не main, замените имя в команде. После установки также работает короткая команда <code>sudo screenmic main doctor</code>.</p></div>`;
}
function md(text) {
  const out = []; let list = null, code = null;
  const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) { if (code === null) { close(); code = []; } else { out.push(`<pre>${esc(code.join('\n'))}</pre>`); code = null; } continue; }
    if (code !== null) { code.push(line); continue; }
    let m;
    if ((m = line.match(/^(#{1,3}) (.*)/))) { close(); out.push(`<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`); }
    else if ((m = line.match(/^- (.*)/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = line.match(/^\d+\. (.*)/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (!line.trim()) close();
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close(); return out.join('');
}
const viewDocs = () => `<div class="card main wide doc">${md(DOC)}</div>`;
function viewSource() {
  return `<div class="card main wide"><h2>Исходный код</h2>
    <p>В этом файле лежит весь код портала и сам установщик, внешних загрузок нет. Версия <b>${esc(MANIFEST.version)}</b>, файлов: ${MANIFEST.files.length}. Целостность: <span id="integrity" class="tag">проверяю…</span></p>
    <p class="help">Контрольная сумма SHA-256: <code>${esc(SHA)}</code></p>
    <div class="row"><button class="primary" id="b-src">Скачать исходники (.tar.gz)</button></div></div>`;
}

// ---------- действия ----------
function toast(m) { const t = $('toast'); t.textContent = m; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 5000); }
async function copyText(s, ok = 'Скопировано. Вставьте в терминал сервера.') {
  try { await navigator.clipboard.writeText(s); toast(ok); return; } catch (e) { /* запасной способ */ }
  const t = document.createElement('textarea'); t.value = s; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.append(t); t.select();
  let good = false; try { good = document.execCommand('copy'); } catch (e) { /* ничего */ }
  t.remove(); toast(good ? ok : 'Браузер не разрешил копирование. Нажмите «Скачать файл».');
}
function download(name, data, type = 'text/plain') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const payloadBytes = () => Uint8Array.from(atob(PAYLOAD), (c) => c.charCodeAt(0));
async function verify() {
  const el = $('integrity'); const badge = $('badge');
  try {
    const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', payloadBytes())), (x) => x.toString(16).padStart(2, '0')).join('');
    const ok = h === SHA;
    badge.textContent = ok ? 'Целостность проверена' : 'Файл повреждён'; badge.className = 'tag ' + (ok ? 'good' : 'error');
    if (el) { el.textContent = ok ? 'проверена, всё в порядке' : 'ошибка, скачайте файл заново'; el.className = 'tag ' + (ok ? 'good' : 'error'); }
  } catch (e) { badge.textContent = 'Проверится при установке'; }
}
function safe(fn) { try { fn(); } catch (e) { toast(e.message); } }

function refresh() {
  const e = problems();
  document.querySelectorAll('[data-k]').forEach((el) => { const m = $('e-' + el.dataset.k); if (m) m.textContent = touched.has(el.dataset.k) && e[el.dataset.k] ? e[el.dataset.k] : ''; });
  const sum = $('sum'); if (sum) sum.innerHTML = summaryRows().map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
  const next = $('b-next'); if (next) next.disabled = !stepOk(step);
  const pv = $('preview'); if (pv) { try { pv.textContent = generated().split('SCREENMIC_ARCHIVE_END')[0].slice(0, 2400) + '\n… сюда встроены файлы портала …'; } catch (err) { pv.textContent = err.message; } }
}
function render() {
  const view = $('view');
  view.className = 'layout' + (tab === 'Установить' ? '' : ' single');
  view.innerHTML = ({ 'Установить': viewInstall, 'Обновить': viewUpdate, 'Обслуживание': viewCare, 'Инструкции': viewDocs, 'Исходники': viewSource })[tab]();
  $('tabs').innerHTML = TABS.map((t) => `<button role="tab" aria-selected="${t === tab}" data-tab="${t}">${t}</button>`).join('');
  $('tabs').querySelectorAll('button').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; render(); }; });
  bind(); refresh(); if (tab === 'Исходники') verify();
}
function bind() {
  document.querySelectorAll('input[name=TYPE]').forEach((r) => { r.onchange = () => { cfg.TYPE = r.value; cfg.ADDRESS = ''; touched.delete('ADDRESS'); if (cfg.TYPE !== 'local') cfg.HTTPS_PORT = '443'; render(); }; });
  document.querySelectorAll('[data-k]').forEach((el) => {
    const set = () => {
      let v = el.value.trim();
      if (el.dataset.k === 'ADDRESS') v = v.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
      if (el.dataset.k === 'ADMIN_EMAIL') v = v.toLowerCase();
      cfg[el.dataset.k] = v; touched.add(el.dataset.k); refresh();
    };
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', set);
    el.addEventListener('blur', () => { touched.add(el.dataset.k); refresh(); });
  });
  const on = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  on('b-next', () => { step = Math.min(3, step + 1); render(); window.scrollTo(0, 0); });
  on('b-back', () => { step = Math.max(0, step - 1); render(); window.scrollTo(0, 0); });
  on('b-dry', () => safe(() => copyText(pasteBlock(false, true), 'Проверка скопирована. Вставьте в терминал сервера.')));
  on('b-ssh', () => safe(() => copyText(pasteBlock(false, false))));
  on('b-file', () => safe(() => { download('install-screenmic.sh', generated(false)); toast('Файл скачан.'); }));
  on('b-upd', () => safe(() => copyText(pasteBlock(true, false))));
  on('b-upd-file', () => safe(() => download('update-screenmic.sh', generated(true))));
  on('b-src', () => download('screenmic-studio-' + MANIFEST.version + '.tar.gz', payloadBytes(), 'application/gzip'));
  document.querySelectorAll('[data-copy]').forEach((b) => { b.onclick = () => copyText(b.dataset.copy, 'Команда скопирована.'); });
  const adv = document.querySelector('details.adv'); if (adv) adv.ontoggle = () => { if (adv.open) touched.add('adv'); else touched.delete('adv'); };
}
function applyTheme() {
  document.documentElement.dataset.theme = theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
  $('theme').textContent = { dark: 'Тема: тёмная', light: 'Тема: светлая', system: 'Тема: как в системе' }[theme];
}
$('theme').onclick = () => { theme = { system: 'light', light: 'dark', dark: 'system' }[theme]; try { localStorage.setItem('screenmic-installer-theme', theme); } catch (e) { /* без сохранения */ } applyTheme(); };
$('ver').textContent = 'версия ' + MANIFEST.version;
applyTheme(); render(); verify();
