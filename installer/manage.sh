#!/usr/bin/env bash
set -Eeuo pipefail
shopt -s inherit_errexit
umask 077
DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P); cd "$DIR"
PROJECT="screenmic-${DIR##*/}"
[[ "$DIR" =~ ^/opt/screenmic/[a-z][a-z0-9-]{0,23}$ && ! -L "$DIR" && -f .screenmic-instance && ! -L .screenmic-instance && "$(cat .screenmic-instance)" == "$PROJECT" && $(stat -c %u "$DIR") == 0 && $(stat -c %a "$DIR") == 700 ]] || { echo 'Неизвестный или незащищённый экземпляр'; exit 1; }
[[ $EUID == 0 ]] || { echo 'Запустите через sudo'; exit 1; }
ask(){ local a; read -r -p "$1 [y/N] " a </dev/tty; [[ "$a" == y || "$a" == Y ]]; }
compose(){ docker compose -p "$PROJECT" "$@"; }
active(){ compose exec -T app python -c "import urllib.request,json; print(json.load(urllib.request.urlopen('http://127.0.0.1:3000/healthz'))['active'])"; }
maintenance(){ compose run --rm -T --no-deps app python -c "from pathlib import Path; p=Path('/data/maintenance'); p.touch() if '$1'=='on' else p.unlink(missing_ok=True)"; }
caddy_unapply(){ # убирает только наш блок из Caddyfile (по записи caddy-edit.info), с проверкой и откатом
  [[ -f caddy-edit.info && ! -L caddy-edit.info ]] || return 0
  local KIND CT FILE CPATH MARK BACKUP bak tmp
  # shellcheck disable=SC1091
  . ./caddy-edit.info
  [[ -f "$FILE" && ! -L "$FILE" ]] || { echo "Caddyfile $FILE не найден, удалите блок «$MARK» вручную."; return 0; }
  v(){ if [[ "$KIND" == docker ]]; then docker exec "$CT" caddy "$1" --config "$CPATH" --adapter caddyfile >/dev/null 2>&1; else caddy "$1" --config "$FILE" --adapter caddyfile >/dev/null 2>&1; fi; }
  bak="$FILE.bak-screenmic-$(date +%Y%m%d-%H%M%S)"; cp -p "$FILE" "$bak"; tmp=$(mktemp)
  awk -v b="# BEGIN $MARK" -v e="# END $MARK" 'index($0,b)==1{s=1} !s{print} index($0,e)==1{s=0}' "$FILE" | awk '{l[NR]=$0} END{n=NR; while(n>0 && l[n]=="") n--; for(i=1;i<=n;i++) print l[i]}' > "$tmp"
  cat "$tmp" > "$FILE"; rm -f "$tmp"
  if v validate && v reload; then rm -f caddy-edit.info; echo "Блок «$MARK» убран из Caddyfile (копия: $bak)"; else cat "$bak" > "$FILE"; v reload || true; echo "Caddy не принял файл без нашего блока, файл возвращён. Удалите блок «$MARK» вручную."; fi
}
LOCK=0; TMP=''
finish(){ if ((LOCK)); then maintenance off >/dev/null 2>&1 || echo 'Не удалось снять режим обслуживания. Выполните manage.sh unlock.' >&2; fi; [[ -z "$TMP" ]] || rm -rf -- "$TMP"; }
trap finish EXIT
lock(){ maintenance on; LOCK=1; local n; n=$(active) || { ask 'Приложение не отвечает. Продолжить?' || exit 1; return; }; [[ "$n" == 0 ]] || { echo "Активных записей: $n"; ask 'Прервать записи?' || exit 1; }; }
backup(){ mkdir -p backups; local target="backups/$(date +%Y%m%d-%H%M%S)-$(openssl rand -hex 4).tar.gz" tmp; tmp=$(mktemp -d); (
 trap 'rm -rf -- "$tmp"' EXIT
 compose run --rm -T --no-deps app python -c "import sqlite3,sys; s=sqlite3.connect('/data/studio.sqlite3'); t=sqlite3.connect('/tmp/snapshot'); s.backup(t); t.close(); sys.stdout.buffer.write(open('/tmp/snapshot','rb').read())" > "$tmp/studio.sqlite3"
 [[ -s "$tmp/studio.sqlite3" ]]; cp .env compose.yaml proxy-mode .screenmic-instance VERSION Caddy.snippet "$tmp/"; cp -R portal installer docs manage.sh "$tmp/"; for x in Caddyfile compose.turn.yaml turnserver.conf; do [[ ! -f "$x" ]] || cp "$x" "$tmp/"; done
 tar -czf "$target.tmp" -C "$tmp" .; mv "$target.tmp" "$target"; printf '%s\n' "$target"
 )
}
restore(){ local f="$1" tmp; [[ "$f" =~ ^backups/[0-9]{8}-[0-9]{6}-[a-f0-9]{8}\.tar\.gz$ && -f "$f" && ! -L "$f" ]] || { echo 'Укажите собственный архив из backups/'; return 1; }; tmp=$(mktemp -d); (
 trap 'rm -rf -- "$tmp"' EXIT
 # Backups are root-owned local archives. Reject path traversal and special/link entries.
 tar -tzf "$f" > "$tmp/list" || exit 1
 if grep -Eq '(^/|(^|/)\.\.(/|$))' "$tmp/list"; then echo 'Недопустимый архив'; exit 1; fi
 tar -tvzf "$f" > "$tmp/types" || exit 1
 if grep -Eq '^[^d-]' "$tmp/types"; then echo 'Ссылки и спецфайлы запрещены'; exit 1; fi
 tar -xzf "$f" -C "$tmp" --no-same-owner || exit 1; [[ "$(cat "$tmp/.screenmic-instance")" == "$PROJECT" ]] || exit 1
 compose stop app || exit 1
 compose run --rm -T --no-deps app python -c "import sys,sqlite3,os; p='/data/restore.sqlite3'; f=open(p,'wb'); import shutil; shutil.copyfileobj(sys.stdin.buffer,f); f.close(); s=sqlite3.connect(p); assert s.execute('PRAGMA integrity_check').fetchone()[0]=='ok'; s.close(); os.replace(p,'/data/studio.sqlite3'); [os.unlink('/data/studio.sqlite3'+x) for x in ('-wal','-shm') if os.path.exists('/data/studio.sqlite3'+x)]" < "$tmp/studio.sqlite3" || exit 1
 mv portal "$tmp/replaced-portal" || exit 1; cp -R "$tmp/portal" portal || exit 1; cp "$tmp/VERSION" VERSION || exit 1; compose up -d --build --wait app
 )
}
own_unmodified(){ if [[ -f Caddy.generated ]]; then cmp -s Caddyfile Caddy.generated; else cmp -s Caddyfile Caddy.snippet; fi; }
cmd=${1:-}; if [[ -z "$cmd" ]]; then echo 'ScreenMic Studio — управление'; select cmd in status start stop restart logs doctor backup certificates reset-admin uninstall; do [[ -n "$cmd" ]] && break; done; fi
case "$cmd" in
 status) compose ps;; start) compose up -d --wait;; stop) lock; compose stop app;; restart) lock; compose restart app;; logs) compose logs --tail 100 app;; unlock) maintenance off;;
 doctor) docker info --format '{{.ServerVersion}}'; compose version; compose ps; df -h "$DIR"; compose exec -T app python -c "import urllib.request,sqlite3; print(urllib.request.urlopen('http://127.0.0.1:3000/healthz').read().decode()); print(sqlite3.connect('/data/studio.sqlite3').execute('PRAGMA quick_check').fetchone())" || true; origin=$(sed -n 's/^PUBLIC_ORIGIN=//p' .env); base=$(sed -n 's/^BASE_PATH=//p' .env); args=(); [[ ! -f ca.crt ]] || args=(--cacert ca.crt); curl "${args[@]}" -fsS --max-time 10 "$origin${base}healthz" || echo 'HTTPS не проверен'; echo 'WebRTC и внешняя доступность: проверяйте с реальных устройств. TURN (если включён): docker compose logs --tail 30 turn, затем проверка ICE с устройств.'; ls -lh backups;;
 backup) backup;; restore|rollback) lock; ask 'Восстановить базу и код? Настройки прокси сохраняются.' || exit 1; backup; restore "${2:-}";;
 update) [[ -f "${2:-}/portal/server.py" ]] || exit 1; lock; b=$(backup); TMP=$(mktemp -d); mv portal "$TMP/portal"; cp -R "$2/portal" portal
  if compose build app && compose up -d --wait app; then cp "$2/installer/manage.sh" manage.sh.new; [[ ! -f "$2/VERSION" ]] || cp "$2/VERSION" VERSION; chmod 700 manage.sh.new; mv manage.sh.new manage.sh; echo "Обновлено. Резервная копия $b"; else echo "Сбой обновления; восстанавливаю код и SQLite из $b"; if restore "$b"; then echo 'Откат выполнен'; else echo "Откат не завершён. Сохранена резервная копия $b"; fi; exit 1; fi;;
 certificates) if [[ $(cat proxy-mode) == own ]]; then compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./ca.crt; chmod 644 ca.crt; openssl x509 -in ca.crt -noout -fingerprint -sha256 -dates; else echo 'Сертификат управляется существующим прокси. Получите CA из доверенного источника.'; fi;;
 reset-admin) read -rs -p 'Новый пароль (12+ символов, 3 группы или 18+): ' p </dev/tty; echo; printf '%s\n' "$p" | compose run --rm -T --no-deps app python server.py reset; unset p;;
 uninstall)
  lock; ask 'Удалить контейнер приложения, сохранив базу и резервные копии?' || exit 1
  caddy_unapply
  if [[ ${2:-} == --purge ]]; then
   # Full purge refuses modified own Caddy: another application may depend on it.
   if [[ $(cat proxy-mode) == own ]]; then own_unmodified || { echo 'Собственный Caddy изменён: автоматическое полное удаление запрещено.'; exit 1; }; ask 'Подтвердите, что собственный Caddy не обслуживает другие приложения и его сертификаты можно удалить' || exit 1; fi
   read -r -p "Введите точное имя $PROJECT для удаления БД и файлов (резервные копии будут перенесены): " answer </dev/tty; [[ "$answer" == "$PROJECT" ]] || exit 1
   backup; BACKROOT=/opt/screenmic-backups; [[ ! -L "$BACKROOT" ]]; if [[ ! -e "$BACKROOT" ]]; then install -d -m 700 "$BACKROOT"; fi; [[ $(stat -c %u "$BACKROOT") == 0 && $(stat -c %a "$BACKROOT") == 700 ]]; saved=$(mktemp -d "$BACKROOT/$PROJECT.XXXXXX"); cp -a backups/. "$saved/"; echo "Резервные копии: $saved"
   # Compose removes only its own non-external resources. Refuse unexpected declared services.
   services=$(compose config --services); if grep -Ev '^(app|caddy|turn)$' <<< "$services" | grep -q .; then echo 'Неожиданные сервисы в Compose, удаление запрещено'; exit 1; fi
   volumes=$(compose config --volumes); if grep -Ev '^(data|caddy_data|caddy_config)$' <<< "$volumes" | grep -q .; then echo 'Неожиданные тома, удаление запрещено'; exit 1; fi
   # Never use down --volumes: a modified Compose may reference foreign resources.
   services=$(compose config --services); volumes=$(compose config --volumes); for v in $volumes; do name="${PROJECT}_$v"; if docker volume inspect "$name" >/dev/null 2>&1; then [[ $(docker volume inspect -f '{{index .Labels "com.docker.compose.project"}}' "$name") == "$PROJECT" ]] || { echo "Чужой том $name"; exit 1; }; fi; done
   for service in $services; do compose rm -sf "$service"; done
   for v in $volumes; do name="${PROJECT}_$v"; if docker volume inspect "$name" >/dev/null 2>&1; then docker volume rm "$name"; fi; done
   name="${PROJECT}_default"; if docker network inspect "$name" >/dev/null 2>&1 && [[ $(docker network inspect -f '{{index .Labels "com.docker.compose.project"}}' "$name") == "$PROJECT" ]]; then docker network rm "$name" || echo 'Сеть используется, оставлена'; fi
   img="${PROJECT}-app"; if docker image inspect "$img" >/dev/null 2>&1 && [[ $(docker image inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$img") == "$PROJECT" ]]; then docker rmi "$img" >/dev/null || true; fi
   LOCK=0; cd /; [[ -d "$DIR" && ! -L "$DIR" && "$(cat "$DIR/.screenmic-instance")" == "$PROJECT" ]]; rm -rf -- "$DIR"; echo 'Экземпляр удалён; ручные маршруты Caddy удалите самостоятельно.'
  else
   compose rm -sf app; if [[ -f compose.turn.yaml ]]; then compose rm -sf turn; fi
   if [[ $(cat proxy-mode) == own ]] && own_unmodified && ask 'Остановить и удалить собственный Caddy (убедитесь, что нет других сайтов)?'; then compose rm -sf caddy; fi
   echo 'База и конфигурация сохранены. Ручной маршрут Caddy удалите самостоятельно.'
  fi;;
 *) echo 'status start stop restart logs doctor backup restore update rollback certificates reset-admin uninstall unlock'; exit 2;;
esac
