'use strict';
// Собирает mic-portal-installer.html: шаблон мастера + шаблоны bash + архив портала.
const fs = require('node:fs'), path = require('node:path'), { execFileSync } = require('node:child_process');
const here = __dirname, out = process.argv[2] || path.join(here, 'mic-portal-installer.html');
const root = path.join(here, '..');
// корень архива переименован в mic-portal/, как ждёт скрипт установки (--strip-components=1)
const tar = execFileSync('tar', ['--exclude=node_modules', '--exclude=data', '--exclude=test', '--exclude=*.zip', '--sort=name', '--mtime=2026-01-01', '--owner=0', '--group=0', '--numeric-owner', '--transform', 's,^portal,mic-portal,', '-czf', '-', '-C', root, 'portal'], { maxBuffer: 64 << 20 });
const b64 = tar.toString('base64');
const js = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
let html = fs.readFileSync(path.join(here, 'wizard.html.tpl'), 'utf8');
html = html.split('__BASH_INSTALL__').join(js(fs.readFileSync(path.join(here, 'install.sh.tpl'), 'utf8')))
  .split('__BASH_UNINSTALL__').join(js(fs.readFileSync(path.join(here, 'uninstall.sh.tpl'), 'utf8')))
  .split('__PAYLOAD__').join(b64);
fs.writeFileSync(out, html);
console.log(out, Math.round(html.length / 1024) + ' КБ, архив портала ' + Math.round(tar.length / 1024) + ' КБ');
