#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
# Configuration is inserted by the offline wizard; never contains passwords.
@@CONFIG@@
: "${CADDY_EDIT:=auto}"
EXPECTED='@@SHA@@'
VERSION='0.1.0'
PROJECT="screenmic-$INSTANCE"
DIR="/opt/screenmic/$INSTANCE"
DRY=0; UPDATE=0
for arg in "$@"; do case "$arg" in --dry-run) DRY=1;; --update) UPDATE=1;; *) echo "Unknown option: $arg" >&2; exit 2;; esac; done
fail(){ printf 'ОШИБКА: %s\n' "$*" >&2; exit 1; }
confirm(){ local answer; read -r -p "$1 [y/N] " answer </dev/tty || fail 'Нужен интерактивный SSH'; [[ "$answer" =~ ^[yY]$ ]] || fail 'Отменено'; }
leftovers(){ # остатки прошлой установки этого же экземпляра: показать и предложить удалить
 local f="label=com.docker.compose.project=$PROJECT" c v n i
 c=$(docker ps -aq --filter "$f"); v=$(docker volume ls -q --filter "$f"); n=$(docker network ls -q --filter "$f")
 i=$({ docker images -q --filter "$f"; docker images -q "$PROJECT-app" 2>/dev/null; } | sort -u)
 [[ -n "$c$v$n$i" ]] || return 0
 echo "Найдены остатки прошлой установки $PROJECT:"
 [[ -z "$c" ]] || docker ps -a --filter "$f" --format '  контейнер {{.Names}}'
 [[ -z "$v" ]] || docker volume ls --filter "$f" --format '  том {{.Name}} (в нём база и пользователи)'
 [[ -z "$n" ]] || docker network ls --filter "$f" --format '  сеть {{.Name}}'
 [[ -z "$i" ]] || echo '  образ приложения'
 (( ! DRY )) || fail 'Остатки мешают установке. Запустите без --dry-run: скрипт предложит их удалить.'
 confirm 'Удалить эти остатки (данные в них будут потеряны) и установить заново?'
 [[ -z "$c" ]] || docker rm -f $c >/dev/null
 [[ -z "$v" ]] || docker volume rm $v >/dev/null
 [[ -z "$n" ]] || docker network rm $n >/dev/null || true
 [[ -z "$i" ]] || docker rmi $i >/dev/null || true
 echo 'Остатки удалены.'
}
[[ "$INSTANCE" =~ ^[a-z][a-z0-9-]{0,23}$ ]] || fail 'Имя экземпляра'
[[ "$ADDRESS" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$ && "$ADDRESS" != *..* && "$ADDRESS" != *- ]] || fail 'Адрес (IPv4 или DNS)'
[[ "$TYPE" =~ ^(domain|public|local)$ && "$MODE" =~ ^(auto|own|host|docker)$ && "$BASE" =~ ^(/|/screenmic/)$ && "$REGISTRATION" =~ ^(approval|invite|closed)$ ]] || fail 'Неверный режим'
[[ "$HTTPS_PORT" =~ ^[0-9]{1,5}$ ]] && ((10#$HTTPS_PORT>=1 && 10#$HTTPS_PORT<=65535)) || fail 'Порт HTTPS'
HTTPS_PORT=$((10#$HTTPS_PORT))
[[ "$APP_PORT" == auto || "$APP_PORT" =~ ^[0-9]{1,5}$ ]] || fail 'Порт приложения'
if [[ "$APP_PORT" != auto ]]; then ((10#$APP_PORT>=1024 && 10#$APP_PORT<=65535)) || fail 'Порт приложения'; APP_PORT=$((10#$APP_PORT)); fi
[[ "$ADMIN_EMAIL" =~ ^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$ ]] || fail 'Email'
[[ "$TZ_NAME" =~ ^[A-Za-z0-9_+/-]+$ && "$TZ_NAME" != *..* && -f "/usr/share/zoneinfo/$TZ_NAME" ]] || fail 'Часовой пояс'
[[ -z "$NETWORK" || "$NETWORK" =~ ^[a-zA-Z0-9_.-]+$ ]] || fail 'Имя сети'
[[ -z "$BIND_IP" || "$BIND_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || fail 'IP интерфейса'
[[ "$TURN_ENABLED" =~ ^(no|yes)$ ]] || fail 'Режим TURN'
[[ "$CADDY_EDIT" =~ ^(auto|manual)$ ]] || fail 'Режим правки Caddy'
if [[ "$TURN_ENABLED" == yes && -z "$TURN_BIND" ]]; then command -v ip >/dev/null || fail 'TURN: нужен iproute2'; TURN_BIND=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}'); [[ -n "$TURN_BIND" ]] || fail 'TURN: не удалось определить IP сервера'; fi
if [[ "$TURN_ENABLED" == yes && -z "$TURN_EXTERNAL" && "$TYPE" == public ]]; then TURN_EXTERNAL="$ADDRESS"; fi
if [[ "$TURN_ENABLED" == yes ]]; then
 [[ "$TURN_BIND" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ && "$TURN_BIND" != 0.0.0.0 && "$TURN_BIND" != 127.* ]] || fail 'TURN: задайте реальный IPv4 интерфейса'
 [[ -z "$TURN_EXTERNAL" || "$TURN_EXTERNAL" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || fail 'TURN: внешний IPv4'
 for n in "$TURN_PORT" "$TURN_MIN" "$TURN_MAX"; do [[ "$n" =~ ^[1-9][0-9]{3,4}$ ]] && ((n>=1024 && n<=65535)) || fail 'TURN: порты 1024–65535'; done
 (( TURN_MIN <= TURN_MAX && TURN_MAX-TURN_MIN <= 2000 && (TURN_PORT<TURN_MIN || TURN_PORT>TURN_MAX) )) || fail 'TURN: диапазон relay или порт'
 [[ "$TURN_BIND" != *:* && "$TURN_EXTERNAL" != *:* ]] || fail 'TURN: IPv4 only'
fi
[[ "$BASE" == / || "$MODE" != own ]] || fail 'Существующий путь требует ручной интеграции'
[[ "$TYPE" == local || "$HTTPS_PORT" == 443 ]] || fail 'Публичный адрес: используйте 443'
if [[ "$TURN_ENABLED" == yes ]]; then (( TURN_PORT != HTTPS_PORT && (HTTPS_PORT<TURN_MIN || HTTPS_PORT>TURN_MAX) )) || fail 'TURN: конфликт с портом HTTPS'; fi
[[ ! -L /opt/screenmic && ! -L "$DIR" ]] || fail 'Символьные ссылки запрещены'
[[ "$(realpath -m "$DIR")" == "$DIR" ]] || fail 'Неканонический путь'
if [[ -e /opt/screenmic ]]; then [[ $(stat -c %u /opt/screenmic) == 0 && $(stat -c %a /opt/screenmic) =~ ^[0-7][0145][0145]$ ]] || fail 'Родительский каталог не защищён'; fi
if [[ -e "$DIR" ]]; then [[ $(stat -c %u "$DIR") == 0 && $(stat -c %a "$DIR") == 700 ]] || fail 'Каталог экземпляра не защищён'; [[ -f "$DIR/.screenmic-instance" && ! -L "$DIR/.screenmic-instance" && "$(cat "$DIR/.screenmic-instance")" == "$PROJECT" ]] || fail 'Каталог уже занят и не принадлежит ScreenMic'; (( UPDATE )) || fail 'Экземпляр существует: выберите обновление'; else (( ! UPDATE )) || fail 'Экземпляр не найден'; fi
# >>> caddy-edit (тестируется отдельно: tests/caddy_edit.py)
MARK="SCREENMIC STUDIO $PROJECT"
site_label(){ local l="$1"; l="${l#https://}"; l="${l#http://}"; l="${l%:443}"; printf '%s' "$l"; }
site_exists(){ # $1 = Caddyfile, $2 = адрес сайта; ищет вне наших меток
  local want; want=$(site_label "$2")
  awk -v b="# BEGIN $MARK" -v e="# END $MARK" 'index($0,b)==1{s=1} !s{print} index($0,e)==1{s=0}' "$1" | awk -v want="$want" '
    function norm(t){ sub(/,$/,"",t); sub(/^https:\/\//,"",t); sub(/^http:\/\//,"",t); sub(/:443$/,"",t); return t }
    /^[^ \t#}]/ { n=split($0,a,/[ \t]+/); for(i=1;i<=n;i++){ if(a[i]=="{") break; if(norm(a[i])==want) f=1 } }
    END{ exit f?0:1 }'
}
caddy_cmd(){ # $1 = validate|reload
  if [[ "$CADDY_KIND" == docker ]]; then docker exec "$CADDY_CT" caddy "$1" --config "$CADDY_CPATH" --adapter caddyfile >/dev/null 2>&1
  else caddy "$1" --config "$CADDY_FILE" --adapter caddyfile >/dev/null 2>&1; fi
}
caddy_put_block(){ # $1 = Caddyfile; пишет наш блок между метками, остальное не трогает
  local f="$1" tmp h1 h2
  h1=$(sha256sum "$f" | cut -d' ' -f1); tmp=$(mktemp)
  { awk -v b="# BEGIN $MARK" -v e="# END $MARK" 'index($0,b)==1{s=1} !s{print} index($0,e)==1{s=0}' "$f" \
      | awk '{l[NR]=$0} END{n=NR; while(n>0 && l[n]=="") n--; for(i=1;i<=n;i++) print l[i]}'
    printf '\n# BEGIN %s (создано установщиком, не правьте внутри меток)\n' "$MARK"; cat Caddy.snippet; printf '# END %s\n' "$MARK"; } > "$tmp"
  h2=$(sha256sum "$f" | cut -d' ' -f1)
  [[ "$h1" == "$h2" ]] || { rm -f "$tmp"; echo 'Caddyfile изменили во время установки, правка отменена.'; return 1; }
  cat "$tmp" > "$f"; rm -f "$tmp"   # запись на месте: inode не меняется, контейнер видит новый файл
}
caddy_locate(){ # определяет CADDY_KIND, CADDY_CT, CADDY_FILE, CADDY_CPATH; 0 = можно править автоматически
  local cmd line type src dst rw
  CADDY_KIND=''; CADDY_CT=''; CADDY_FILE=''; CADDY_CPATH=/etc/caddy/Caddyfile
  if [[ "$MODE" == docker ]]; then
    [[ -n "$CADDIES" && $(wc -l <<< "$CADDIES") == 1 && "$CADDY_HOST" == 0 ]] || { echo 'Caddy найден неоднозначно.'; return 1; }
    CADDY_KIND=docker; CADDY_CT=$CADDIES
    cmd=$(docker inspect -f '{{json .Config.Cmd}}' "$CADDY_CT")
    if grep -q -- '"--config"' <<< "$cmd"; then CADDY_CPATH=$(sed -n 's/.*"--config","\([^"]*\)".*/\1/p' <<< "$cmd"); fi
    [[ -n "$CADDY_CPATH" ]] && ! grep -Eq '"json"|--resume|\.json"' <<< "$cmd" || { echo 'Caddy настроен через JSON или API.'; return 1; }
    while IFS='|' read -r type src dst rw; do
      [[ "$type" == bind && "$rw" == true ]] || continue
      if [[ "$dst" == "$CADDY_CPATH" ]]; then CADDY_FILE=$src; break; fi
      if [[ "$CADDY_CPATH" == "$dst"/* ]]; then CADDY_FILE=$src${CADDY_CPATH#"$dst"}; break; fi
    done < <(docker inspect -f '{{range .Mounts}}{{.Type}}|{{.Source}}|{{.Destination}}|{{.RW}}{{"\n"}}{{end}}' "$CADDY_CT")
  else
    command -v caddy >/dev/null && command -v systemctl >/dev/null || { echo 'Нет команды caddy или systemctl.'; return 1; }
    CADDY_KIND=host; CADDY_FILE=/etc/caddy/Caddyfile
    line=$(systemctl show caddy -p ExecStart --value 2>/dev/null || true)
    if grep -q -- '--config' <<< "$line"; then CADDY_FILE=$(sed -n 's/.*--config \([^ ;]*\).*/\1/p' <<< "$line"); fi
    ! grep -Eq -- '--adapter json|\.json( |$)' <<< "$line$CADDY_FILE" || { echo 'Caddy настроен через JSON.'; return 1; }
  fi
  [[ -n "$CADDY_FILE" && -f "$CADDY_FILE" && ! -L "$CADDY_FILE" && -w "$CADDY_FILE" ]] || { echo 'Не нашёл обычный файл Caddyfile, доступный для записи.'; return 1; }
}
caddy_auto(){ # 0 = блок добавлен, проверен и применён; иначе файл возвращён как был
  local bak
  caddy_locate || return 1
  echo "Caddy: $CADDY_KIND, файл $CADDY_FILE"
  if site_exists "$CADDY_FILE" "$ORIGIN"; then echo "В Caddyfile уже есть сайт $ORIGIN, автоматическая правка отменена."; return 1; fi
  caddy_cmd validate || { echo 'Исходная конфигурация Caddy не проходит проверку, не трогаю.'; return 1; }
  bak="$CADDY_FILE.bak-screenmic-$(date +%Y%m%d-%H%M%S)"; cp -p "$CADDY_FILE" "$bak" || return 1
  caddy_put_block "$CADDY_FILE" || return 1
  if ! caddy_cmd validate; then cat "$bak" > "$CADDY_FILE"; echo "Caddy не принял настройки (возможно, версия не поддерживает их). Файл возвращён, копия: $bak"; return 1; fi
  if ! caddy_cmd reload; then cat "$bak" > "$CADDY_FILE"; caddy_cmd reload || true; echo "Не удалось применить настройки, файл возвращён. Копия: $bak"; return 1; fi
  printf 'KIND=%q\nCT=%q\nFILE=%q\nCPATH=%q\nMARK=%q\nBACKUP=%q\n' "$CADDY_KIND" "$CADDY_CT" "$CADDY_FILE" "$CADDY_CPATH" "$MARK" "$bak" > caddy-edit.info
  echo "Блок добавлен и применён через reload (другие сайты не перезапускались). Копия прежнего файла: $bak"
}
# <<< caddy-edit
publish_ca(){ # корневой сертификат Caddy (только для tls internal): копия на сервере и в приложение для телефонов
  local i src
  for i in 1 2 3 4 5 6 7 8; do
    if [[ "$MODE" == own ]]; then docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./ca.crt 2>/dev/null && break
    elif [[ "$CADDY_KIND" == docker ]]; then docker cp "$CADDY_CT:/data/caddy/pki/authorities/local/root.crt" ./ca.crt 2>/dev/null && break
    else for src in /var/lib/caddy/.local/share/caddy /root/.local/share/caddy; do [[ -f "$src/pki/authorities/local/root.crt" ]] && cp "$src/pki/authorities/local/root.crt" ./ca.crt && break 2; done; fi
    sleep 2
  done
  if [[ -f ca.crt ]]; then
    chmod 644 ca.crt; docker compose cp ca.crt app:/data/ca.crt >/dev/null 2>&1 || true
    echo 'Сертификат для телефонов готов. Отпечаток SHA-256 (сверьте его при установке на телефон):'; openssl x509 -in ca.crt -noout -fingerprint -sha256
    echo "Файл телефон скачает по ссылке $ORIGIN${BASE}ca.crt"
  else echo 'Корневой сертификат Caddy не найден. Возьмите его вручную (см. «Инструкции» в мастере).'; fi
}
payload(){ cat <<'SCREENMIC_ARCHIVE_END'
@@PAYLOAD@@
SCREENMIC_ARCHIVE_END
}
echo 'ScreenMic Studio — предварительная проверка'
for cmd in base64 sha256sum tar realpath ss; do command -v "$cmd" >/dev/null || fail "Не найден $cmd"; done
[[ "$(payload | base64 -d | sha256sum | cut -d' ' -f1)" == "$EXPECTED" ]] || fail 'Контрольная сумма архива не совпала'
. /etc/os-release; echo "ОС: $PRETTY_NAME; архитектура: $(uname -m)"; df -h /opt || true
[[ "$ID:$VERSION_ID" == ubuntu:24.04 || "$ID:$VERSION_ID" == debian:13 ]] || echo 'Внимание: целевые ОС Ubuntu 24.04 / Debian 13; эта ОС не проверена.'
if [[ "$TYPE" != domain ]]; then [[ "$ADDRESS" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || fail 'Для IP укажите IPv4'; IFS=. read -r a b c d <<< "$ADDRESS"; for n in "$a" "$b" "$c" "$d"; do ((10#$n<=255)) || fail 'Некорректный IPv4'; done; fi
DOCKER=0
if command -v docker >/dev/null; then docker info >/dev/null 2>&1 || fail 'Docker установлен, но daemon недоступен. Не перезапускаю.'; docker compose version >/dev/null || fail 'Docker Compose отсутствует; установите отдельно'; DOCKER=1; docker ps --format '{{.Names}} {{.Image}} {{.Ports}}'; fi
CADDY_HOST=0; command -v caddy >/dev/null && CADDY_HOST=1; if command -v systemctl >/dev/null && systemctl cat caddy.service >/dev/null 2>&1; then CADDY_HOST=1; systemctl show caddy -p FragmentPath -p ExecStart --no-pager || true; fi
CADDIES=''; if ((DOCKER)); then CADDIES=$(docker ps --format '{{.Names}} {{.Image}}' | awk 'tolower($0) ~ /caddy/ {print $1}'); for ct in $CADDIES; do echo "Caddy: $ct"; docker inspect -f 'cmd={{json .Config.Cmd}} mounts={{json .Mounts}} networks={{json .NetworkSettings.Networks}} ports={{json .NetworkSettings.Ports}}' "$ct"; done; fi
ss -ltnH; ss -lunH
busy(){ ss -ltnH | awk -v port=":$1" '$4 ~ port "$" {f=1} END{exit !f}' && return 0; if (( DOCKER )); then docker ps --format '{{.Ports}}' | grep -E ":$1->" >/dev/null && return 0; fi; return 1; }
if [[ "$TURN_ENABLED" == yes ]] && (( ! UPDATE )); then
 command -v ip >/dev/null || fail 'TURN: нужен iproute2'
 ip -4 -o addr show | awk '{print $4}' | cut -d/ -f1 | grep -Fxq "$TURN_BIND" || fail 'TURN: IPv4 интерфейса не принадлежит серверу'
 udpbusy(){ ss -lunH | awk '{print $4}' | grep -Eq ":$1$"; }
 for p in "$TURN_PORT" $(seq "$TURN_MIN" "$TURN_MAX"); do if busy "$p" || udpbusy "$p"; then fail "TURN: порт $p занят"; fi; done
 if ((DOCKER)); then
  docker ps --format '{{.Ports}}' | grep -Eq ":$TURN_PORT->" && fail 'TURN: опубликованный Docker-порт занят'
 fi
fi
if (( UPDATE )); then echo "Обновление $DIR с сохранением конфигурации и БД"; else
 if [[ "$MODE" == auto ]]; then
  if [[ -n "$CADDIES" ]]; then
   [[ $(wc -l <<< "$CADDIES") == 1 && "$CADDY_HOST" == 0 ]] || fail 'Несколько возможных Caddy: выберите ручной режим и сеть.'
   CT=$CADDIES; NETS=(); while read -r n; do [[ -n "$n" && "$n" != bridge && "$n" != host && "$n" != none ]] || continue; if [[ $(docker network inspect -f '{{.Driver}}' "$n") == bridge ]]; then NETS+=("$n"); fi; done < <(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{println $k}}{{end}}' "$CT")
   (( ${#NETS[@]} == 1 )) || fail 'Нельзя однозначно выбрать сеть Caddy. Укажите вручную.'
   docker port "$CT" "$HTTPS_PORT/tcp" 2>/dev/null | grep -Eq ":$HTTPS_PORT$" || fail 'Caddy не публикует выбранный HTTPS-порт (1:1). Проверьте ручной маршрут.'
   MODE=docker; NETWORK=${NETS[0]}; echo "Авто: Caddy $CT, сеть $NETWORK."
  elif (( CADDY_HOST )); then MODE=host; elif [[ "$BASE" == / ]] && ! busy "$HTTPS_PORT" && { [[ "$TYPE" == local ]] || ! busy 80; }; then MODE=own; else MODE=host; fi
 fi
 if [[ "$MODE" == own ]]; then if [[ -n "$BIND_IP" ]]; then ip -4 -o addr show | awk '{print $4}' | cut -d/ -f1 | grep -Fxq "$BIND_IP" || fail 'IPv4 интерфейса не принадлежит серверу'; fi; [[ -z "$CADDIES" && "$CADDY_HOST" == 0 ]] || fail 'Caddy уже существует; выберите ручную интеграцию'; ! busy "$HTTPS_PORT" || fail 'HTTPS порт занят'; if [[ "$TYPE" != local ]]; then ! busy 80 || fail 'Порт 80 занят'; fi
 elif [[ "$MODE" == docker ]]; then ((DOCKER)) || fail 'Docker отсутствует'; [[ -n "$NETWORK" && "$NETWORK" != bridge && "$NETWORK" != host && "$NETWORK" != none ]] || fail 'Укажите пользовательскую сеть Caddy'; [[ $(docker network inspect -f '{{.Driver}}' "$NETWORK") == bridge ]] || fail 'Поддерживается пользовательская bridge-сеть'; docker network inspect -f '{{range .Containers}}{{println .Name}}{{end}}' "$NETWORK"; echo 'Убедитесь, что выбранный Caddy подключён к этой сети и публикует HTTPS.'
 else
  if [[ "$APP_PORT" == auto ]]; then for p in $(seq 3780 3980); do if ! busy "$p" && { [[ "$TURN_ENABLED" != yes ]] || ((p!=TURN_PORT && (p<TURN_MIN || p>TURN_MAX))); }; then APP_PORT=$p; break; fi; done; [[ "$APP_PORT" != auto ]] || fail 'Нет свободного порта 3780–3980'; else ! busy "$APP_PORT" || fail 'Порт приложения занят'; fi
 fi
fi
if [[ "$MODE" == host && "$TURN_ENABLED" == yes ]] && (( ! UPDATE )); then ((APP_PORT!=TURN_PORT && (APP_PORT<TURN_MIN || APP_PORT>TURN_MAX))) || fail 'HTTP порт конфликтует с TURN'; fi
ORIGIN="https://$ADDRESS"; [[ "$HTTPS_PORT" == 443 ]] || ORIGIN+=":$HTTPS_PORT"
echo "План: $PROJECT | $DIR | $ORIGIN$BASE | Caddy: $MODE | HTTP порт: $APP_PORT"
(( DOCKER )) || echo 'Docker будет установлен из официального репозитория; только если отсутствует.'
if [[ "$TURN_ENABLED" == yes ]]; then echo "TURN: $TURN_BIND:$TURN_PORT, UDP relay $TURN_MIN-$TURN_MAX, firewall не изменяется."; fi
if (( ! UPDATE && DOCKER )); then
 leftovers
fi
if [[ "$MODE" != own && "$CADDY_EDIT" == auto && "$BASE" == / ]]; then echo 'Caddy: в ваш Caddyfile будет добавлен только наш блок между метками (с копией файла, проверкой и откатом; перезапуска нет).'; elif [[ "$MODE" != own ]]; then echo 'Caddy: настройки не меняются, в конце будет показан фрагмент для ручной вставки.'; fi
echo 'Чужие контейнеры и firewall не изменяются. Пароль администратора вводится в SSH, не в мастере.'
if (( DRY )); then echo 'DRY-RUN: изменений нет.'; exit 0; fi
[[ $EUID == 0 ]] || fail 'Запустите через sudo bash'
confirm 'Продолжить после проверки плана?'
if (( ! DOCKER )); then
 for pkg in docker.io docker-ce docker-ce-cli; do if dpkg-query -W -f='${db:Status-Abbrev}' "$pkg" 2>/dev/null | grep -q '^ii'; then fail 'Пакеты Docker уже установлены, но команда docker недоступна. Восстановите вручную.'; fi; done
 [[ "$ID:$VERSION_ID" == ubuntu:24.04 || "$ID:$VERSION_ID" == debian:13 ]] || fail 'Автоустановка Docker только на целевой ОС'
 [[ ! -e /etc/apt/sources.list.d/screenmic-docker.list && ! -e /etc/apt/keyrings/screenmic-docker.asc ]] || fail 'Файлы репозитория уже существуют; проверьте вручную'
 apt-get update; apt-get install -y ca-certificates curl
 install -d -m 0755 /etc/apt/keyrings
 curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/screenmic-docker.asc; chmod 644 /etc/apt/keyrings/screenmic-docker.asc
 echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/screenmic-docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" > /etc/apt/sources.list.d/screenmic-docker.list
 apt-get update; apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin; docker info >/dev/null
fi
command -v curl >/dev/null || fail 'Для HTTPS-проверки нужен curl'
TEMP=$(mktemp -d); trap 'rm -rf -- "$TEMP"' EXIT
payload | base64 -d | tar -xz -C "$TEMP" --no-same-owner --no-same-permissions
[[ -f "$TEMP/portal/server.py" && -f "$TEMP/installer/manage.sh" ]] || fail 'Архив неполон'
if (( UPDATE )); then
 cd "$DIR"; ./manage.sh update "$TEMP"; exit
fi
# Read secret before creating infrastructure. No shell history, no environment variable, no file.
read -r -s -p 'Пароль администратора (12+ символов): ' PW </dev/tty; echo
read -r -s -p 'Повторите пароль: ' PW2 </dev/tty; echo
[[ "$PW" == "$PW2" && ${#PW} -ge 12 && ${#PW} -le 128 ]] || fail 'Пароли не совпадают или неверная длина'; unset PW2
if (( ${#PW}<18 )); then groups=0; [[ "$PW" =~ [[:upper:]] ]] && groups=$((groups+1)); [[ "$PW" =~ [[:lower:]] ]] && groups=$((groups+1)); [[ "$PW" =~ [[:digit:]] ]] && groups=$((groups+1)); [[ "$PW" =~ [^[:alnum:]] ]] && groups=$((groups+1)); ((groups>=3)) || fail 'Пароль: 18+ символов или минимум 3 группы символов'; fi
install -d -m 0755 /opt/screenmic
mkdir -m 700 "$DIR"; cd "$DIR"; printf '%s\n' "$PROJECT" > .screenmic-instance
cp -R "$TEMP/portal" "$TEMP/installer" "$TEMP/docs" .; chmod -R a+rX portal; cp installer/manage.sh manage.sh; chmod 700 manage.sh
printf '%s\n' "$VERSION" > VERSION
cat > .env <<ENV
COMPOSE_PROJECT_NAME=$PROJECT
PUBLIC_ORIGIN=$ORIGIN
BASE_PATH=$BASE
TZ=$TZ_NAME
REGISTRATION=$REGISTRATION
ADMIN_EMAIL=$ADMIN_EMAIL
ENV
printf '%s\n' "$MODE" > proxy-mode
if [[ "$TURN_ENABLED" == yes ]]; then
 command -v openssl >/dev/null || fail 'TURN: требуется openssl'
 TURN_SECRET=$(openssl rand -hex 32)
 printf 'TURN_SECRET=%s\nTURN_HOST=%s\nTURN_PORT=%s\n' "$TURN_SECRET" "$ADDRESS" "$TURN_PORT" >> .env
 cat > turnserver.conf <<TURNCONF
listening-port=$TURN_PORT
listening-ip=$TURN_BIND
relay-ip=$TURN_BIND
min-port=$TURN_MIN
max-port=$TURN_MAX
realm=$PROJECT
fingerprint
use-auth-secret
static-auth-secret=$TURN_SECRET
no-tls
no-dtls
no-cli
no-multicast-peers
no-loopback-peers
log-file=stdout
user-quota=4
total-quota=64
max-bps=2000000
stale-nonce=600
# TURN relay must not become a general proxy to private services.
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
TURNCONF
 [[ -z "$TURN_EXTERNAL" ]] || printf 'external-ip=%s/%s\n' "$TURN_EXTERNAL" "$TURN_BIND" >> turnserver.conf
 chmod 644 turnserver.conf; unset TURN_SECRET
fi
mkdir -m 700 backups
cat > compose.yaml <<'YML'
services:
  app:
    build: ./portal
    restart: unless-stopped
    env_file: .env
    volumes:
      - data:/data
    read_only: true
    tmpfs: [/tmp]
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    logging:
      driver: json-file
      options: {max-size: "10m", max-file: "3"}
YML
UPSTREAM='app:3000'
if [[ "$MODE" == host ]]; then cat >> compose.yaml <<YML
    ports:
      - "127.0.0.1:$APP_PORT:3000"
YML
 UPSTREAM="127.0.0.1:$APP_PORT"
elif [[ "$MODE" == docker ]]; then cat >> compose.yaml <<YML
    networks:
      proxy:
        aliases: [$PROJECT]
networks:
  proxy:
    external: true
    name: $NETWORK
YML
 UPSTREAM="$PROJECT:3000"
fi
TLS=''; if [[ "$TYPE" == local ]]; then TLS='  tls internal'; elif [[ "$TYPE" == public ]]; then TLS=$'  tls {\n    issuer acme {\n      dir https://acme-v02.api.letsencrypt.org/directory\n      profile shortlived\n    }\n  }'; fi
if [[ "$BASE" == /screenmic/ ]]; then printf 'redir /screenmic /screenmic/ 308\nhandle_path /screenmic/* {\n  reverse_proxy %s\n}\n' "$UPSTREAM" > Caddy.snippet; else printf '%s {\n%s\n  reverse_proxy %s\n}\n' "$ORIGIN" "$TLS" "$UPSTREAM" > Caddy.snippet; fi
if [[ "$MODE" == own ]]; then
 if [[ "$TYPE" != domain ]]; then printf '{\n  default_sni %s\n}\n\n' "$ADDRESS" > Caddyfile; cat Caddy.snippet >> Caddyfile; else cp Caddy.snippet Caddyfile; fi
 chmod 644 Caddyfile; cp Caddyfile Caddy.generated
 BIND="${BIND_IP:-0.0.0.0}"
 cat >> compose.yaml <<YML
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "$BIND:$HTTPS_PORT:$HTTPS_PORT"
YML
 if [[ "$TYPE" != local ]]; then printf '      - "%s:80:80"\n' "$BIND" >> compose.yaml; fi
 cat >> compose.yaml <<'YML'
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    logging:
      driver: json-file
      options: {max-size: "10m", max-file: "3"}
YML
fi
printf 'volumes:\n  data:\n' >> compose.yaml
if [[ "$MODE" == own ]]; then printf '  caddy_data:\n  caddy_config:\n' >> compose.yaml; fi
if [[ "$TURN_ENABLED" == yes ]]; then
 cat > compose.turn.yaml <<'YML'
services:
  turn:
    image: coturn/coturn:4.18.0-r0
    network_mode: host
    restart: unless-stopped
    volumes:
      - ./turnserver.conf:/etc/coturn/turnserver.conf:ro
    command: ["-c", "/etc/coturn/turnserver.conf"]
    logging:
      driver: json-file
      options: {max-size: "10m", max-file: "3"}
YML
 printf 'COMPOSE_FILE=compose.yaml:compose.turn.yaml\n' >> .env
 echo "TURN: при необходимости откройте TCP/UDP $TURN_PORT и UDP $TURN_MIN-$TURN_MAX вручную. Доступ к приватным peer-адресам запрещён."
fi
# Fail rather than touch another project with an identical name.
leftovers
docker compose config -q
docker compose build app
printf '%s\n' "$PW" | docker compose run --rm -T --no-deps app python server.py init; unset PW
if [[ "$MODE" == own ]]; then docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile; fi
if ! docker compose up -d --wait; then docker compose stop app; fail "Запуск не прошёл. Файлы сохранены в $DIR; диагностика: ./manage.sh doctor"; fi
CONNECTED=0
if [[ "$MODE" == own ]]; then CONNECTED=1
elif [[ "$CADDY_EDIT" == auto && "$BASE" == / ]] && caddy_auto; then CONNECTED=1; fi
if (( ! CONNECTED )); then
 echo 'УСТАНОВЛЕНО, но Caddy нужно подключить вручную. Вставьте этот фрагмент в Caddyfile:'; cat Caddy.snippet
 echo 'Затем: caddy validate, caddy reload (не restart). Подробности: раздел «Инструкции» в мастере.'
else
 if [[ "$TYPE" == local ]]; then publish_ca; fi
 TLS_ARGS=(); [[ "$TYPE" != local || ! -f ca.crt ]] || TLS_ARGS=(--cacert ca.crt)
 if curl "${TLS_ARGS[@]}" --retry 4 --retry-delay 3 --max-time 10 -fsS "$ORIGIN${BASE}healthz"; then echo; echo 'HTTPS проверен с сервера.'; else echo 'ПРЕДУПРЕЖДЕНИЕ: HTTPS пока не проверен. Выполните: sudo '"$DIR"'/manage.sh doctor (не используйте curl -k).'; fi
fi
# Optional dispatcher: never overwrite an existing command.
if ! command -v screenmic >/dev/null 2>&1 && [[ ! -e /usr/local/bin/screenmic && ! -L /usr/local/bin/screenmic && -d /usr/local/bin ]]; then
 ( set -o noclobber; cat > /usr/local/bin/screenmic <<'DISPATCH'
#!/usr/bin/env bash
set -euo pipefail
instance=${1:-main}
if (($#)); then shift; fi
[[ "$instance" =~ ^[a-z][a-z0-9-]{0,23}$ ]] || { echo 'Usage: screenmic [instance] [command]'; exit 2; }
exec "/opt/screenmic/$instance/manage.sh" "$@"
DISPATCH
 ) && chmod 755 /usr/local/bin/screenmic || echo 'Диспетчер screenmic не создан; используйте manage.sh.'
fi
echo "Управление: sudo $DIR/manage.sh | адрес: $ORIGIN$BASE"
