#!/usr/bin/env python3
"""Правка существующего Caddy: добавление, повтор, откат, конфликт, удаление. Подставной caddy, настоящий bash."""
import os, re, stat, subprocess, tempfile
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
inst = (ROOT / 'installer/install.sh').read_text(encoding='utf-8')
mng = (ROOT / 'installer/manage.sh').read_text(encoding='utf-8')
region = inst[inst.index('# >>> caddy-edit'):inst.index('# <<< caddy-edit')]
unapply = mng[mng.index('caddy_unapply(){'):]; unapply = unapply[:unapply.index('\n}\n') + 3]
FAKE_CADDY = '#!/bin/bash\nf=""; p=""; for a in "$@"; do [[ "$p" == --config ]] && f="$a"; p="$a"; done\n' \
             'echo "$*" >> "$MOCKLOG"\n[[ "$1" == validate ]] && grep -q BROKEN "$f" && exit 1\nexit 0\n'
with tempfile.TemporaryDirectory() as d:
    d = Path(d); (d / 'bin').mkdir()
    (d / 'bin/caddy').write_text(FAKE_CADDY); (d / 'bin/caddy').chmod(0o755)
    (d / 'bin/systemctl').write_text('#!/bin/bash\n[[ "$1" == show ]] && echo "{ argv[]=/usr/bin/caddy run --config $CF --adapter caddyfile }"\nexit 0\n'); (d / 'bin/systemctl').chmod(0o755)
    (d / 'bin/docker').write_text(
        '#!/bin/bash\ncase "$1" in\n inspect) case "$*" in *Config.Cmd*) echo \'["caddy","run","--config","/etc/caddy/Caddyfile","--adapter","caddyfile"]\';;'
        ' *) echo "bind|$CF|/etc/caddy/Caddyfile|true";; esac;;\n exec) shift 2; exec caddy "$2" --config "$CF" --adapter caddyfile;;\nesac\n')
    (d / 'bin/docker').chmod(0o755)
    cf = d / 'Caddyfile'
    cf.write_text('other.example.com {\n    reverse_proxy app1:8080\n}\n')
    (d / 'Caddy.snippet').write_text('https://screen.example.com {\n  reverse_proxy screenmic-main:3000\n}\n')
    script = d / 'harness.sh'
    script.write_text('set -Eeuo pipefail\nPROJECT=screenmic-main; ORIGIN=https://screen.example.com; CADDY_KIND=host\n'
                      f'CADDY_FILE="{cf}"\n' + region + '\n' + unapply + '\ncase "$1" in\n'
                      ' put) caddy_auto_put(){ :; }; bak=$CADDY_FILE.b; cp -p $CADDY_FILE $bak; caddy_put_block "$CADDY_FILE"; caddy_cmd validate;;\n'
                      ' exists) site_exists "$CADDY_FILE" "$2";;\n'
                      ' unapply) . /dev/null; caddy_unapply;;\n'
                      ' autodocker) MODE=docker; CADDY_HOST=0; CADDIES=proxy1; caddy_auto;;\n'
                      ' auto) MODE=host; CADDY_HOST=1; CADDIES=""; caddy_auto;;\nesac\n')
    env = os.environ | {'PATH': f"{d/'bin'}:{os.environ['PATH']}", 'MOCKLOG': str(d / 'mock.log'), 'CF': str(cf)}
    def run(*a): return subprocess.run(['bash', str(script), *a], cwd=d, env=env, capture_output=True, text=True)
    ino = cf.stat().st_ino
    assert run('exists', 'screen.example.com').returncode == 1, 'сайта ещё нет'
    assert run('exists', 'other.example.com').returncode == 0 and run('exists', 'https://other.example.com:443').returncode == 0, 'чужой сайт должен находиться'
    for i in range(3):
        r = run('put'); assert r.returncode == 0, r.stderr
    t = cf.read_text()
    assert t.count('# BEGIN SCREENMIC STUDIO screenmic-main') == 1 and t.count('reverse_proxy screenmic-main:3000') == 1, 'блок продублирован'
    assert 'other.example.com {\n    reverse_proxy app1:8080\n}' in t, 'чужой блок изменён'
    assert '\n\n\n' not in t, 'пустые строки накапливаются'
    assert cf.stat().st_ino == ino, 'inode изменился: bind mount сломается'
    assert run('exists', 'screen.example.com').returncode == 1, 'наш блок не должен считаться чужим'
    # снятие блока
    (d / 'caddy-edit.info').write_text(f'KIND=host\nCT=\nFILE={cf}\nCPATH=\nMARK="SCREENMIC STUDIO screenmic-main"\nBACKUP=x\n')
    r = run('unapply'); assert r.returncode == 0, r.stderr
    t = cf.read_text(); assert 'SCREENMIC' not in t and t.strip().endswith('}') and 'other.example.com' in t, t
    assert not (d / 'caddy-edit.info').exists(), 'запись об установке осталась'
    assert cf.stat().st_ino == ino
    # откат при ошибке проверки: удаление блока не должно ломать файл
    cf.write_text('other.example.com {\n    BROKEN\n}\n\n# BEGIN SCREENMIC STUDIO screenmic-main (x)\nx {\n}\n# END SCREENMIC STUDIO screenmic-main\n')
    (d / 'caddy-edit.info').write_text(f'KIND=host\nCT=\nFILE={cf}\nCPATH=\nMARK="SCREENMIC STUDIO screenmic-main"\nBACKUP=x\n')
    before = cf.read_text(); r = run('unapply')
    assert cf.read_text() == before and (d / 'caddy-edit.info').exists(), 'при ошибке файл должен вернуться как был'
    # полный сценарий caddy_auto (как хост-служба)
    cf.write_text('other.example.com {\n    reverse_proxy app1:8080\n}\n'); (d / 'mock.log').write_text('')
    r = run('auto'); assert r.returncode == 0, (r.stdout, r.stderr)
    assert 'SCREENMIC STUDIO' in cf.read_text() and 'reload' in (d / 'mock.log').read_text() and (d / 'caddy-edit.info').exists()
    assert list(d.glob('Caddyfile.bak-screenmic-*')), 'нет резервной копии'
    # конфликт: такой сайт уже описан вручную, автоматически не правим
    cf.write_text('screen.example.com {\n    respond hi\n}\n'); same = cf.read_text()
    assert run('auto').returncode == 1 and cf.read_text() == same, 'конфликт должен остановить правку'
    # снимок Caddy без валидации не принимается: ломаем сам фрагмент
    cf.write_text('other.example.com {\n}\n'); same = cf.read_text(); (d / 'Caddy.snippet').write_text('BROKEN {\n}\n')
    assert run('auto').returncode == 1 and cf.read_text() == same, 'при ошибке файл должен вернуться'
    # Caddy в Docker: файл находится по точкам монтирования
    cf.write_text('other.example.com {\n    reverse_proxy app1:8080\n}\n'); (d / 'Caddy.snippet').write_text('https://screen.example.com {\n  reverse_proxy screenmic-main:3000\n}\n')
    r = run('autodocker'); assert r.returncode == 0 and 'screenmic-main:3000' in cf.read_text(), (r.stdout, r.stderr)
print('PASS: caddy_edit: добавление, повтор без дублей, чужие блоки и inode целы, поиск конфликта, снятие блока, откат при ошибке, полный сценарий для Caddy на хосте и в Docker')
