#!/usr/bin/env bash
# Телефон как микрофон. Скрипт установки, сформирован мастером: @@GENERATED@@
# Сначала проверка без изменений:  sudo bash install-mic-portal.sh --dry-run
# Установка:                       sudo bash install-mic-portal.sh
set -Eeuo pipefail

INSTALL_TYPE=@@INSTALL_TYPE@@   # domain | extip | intip
ADDR=@@ADDR@@
PLACE=@@PLACE@@                 # own | path
PORT=@@PORT@@                   # порт для IP-адресов (пусто для домена)
CADDY_MODE=@@CADDY_MODE@@       # find | create | snippet
CERT_MODE=@@CERT_MODE@@         # internal | own (только для внутреннего IP или VPN)
INSTALL_DIR=@@INSTALL_DIR@@
TZ_NAME=@@TZ_NAME@@
ADMIN_LOGIN=@@ADMIN_LOGIN@@
ADMIN_EMAIL=@@ADMIN_EMAIL@@
ADMIN_PASSWORD=@@ADMIN_PASSWORD@@
WITH_TURN=@@WITH_TURN@@         # 1 | 0

DRY=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    -h|--help) sed -n '2,4p' "$0"; exit 0 ;;
    *) echo "Неизвестный параметр: $a"; exit 2 ;;
  esac
done

say()  { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
ok()   { printf '  [ok] %s\n' "$*"; }
warn() { printf '  [!]  %s\n' "$*"; }
info() { printf '       %s\n' "$*"; }
die()  { printf '\n\033[31mОШИБКА: %s\033[0m\n' "$*" >&2; exit 1; }
dry()  { printf '  [dry-run] %s\n' "$*"; }
trap 'printf "\n\033[31mСбой в строке %s. Подробности в %s\033[0m\n" "$LINENO" "${LOG:-журнале}" >&2' ERR

[[ $EUID -eq 0 ]] || { echo "Запустите от root: sudo bash $0"; exit 1; }
LOG=/var/log/mic-portal-install.log
exec > >(tee -a "$LOG") 2>&1
(( DRY )) && say "РЕЖИМ ПРОВЕРКИ (--dry-run): ничего не меняю" || say "Установка: $(date '+%F %T')"

# ---------- тип установки -> адрес сайта в Caddy ----------
PORT_SUFFIX=""
if [[ -n "$PORT" && "$PORT" != 443 ]]; then PORT_SUFFIX=":$PORT"; fi
case "$INSTALL_TYPE:$PLACE" in
  domain:own) SITE="$ADDR"; URL="https://$ADDR/" ;;
  *:own)      SITE="https://$ADDR:$PORT"; URL="https://$ADDR$PORT_SUFFIX/" ;;
  *:path)     SITE="(существующий блок $ADDR)"; URL="https://$ADDR$PORT_SUFFIX/mic/" ;;
esac
if [[ "$INSTALL_TYPE:$PLACE:$PORT" == "intip:own:443" ]]; then SITE="https://$ADDR"; fi

# ---------- проверка системы ----------
say "Проверка системы"
. /etc/os-release
case "${ID}:${VERSION_ID}" in
  ubuntu:24.04|debian:13) ok "Система: $PRETTY_NAME" ;;
  *) warn "Скрипт проверен на Ubuntu 24.04 и Debian 13, у вас: $PRETTY_NAME" ;;
esac
command -v apt-get >/dev/null 2>&1 || warn "Нет apt-get: установку Docker придётся сделать вручную"

docker_ok() { command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; }
compose_ok() { docker compose version >/dev/null 2>&1; }

ensure_docker() {
  if docker_ok && compose_ok; then ok "Docker и compose уже установлены"; return; fi
  say "Установка Docker из официального репозитория"
  if (( DRY )); then dry "apt-get install docker-ce docker-ce-cli containerd.io docker-compose-plugin"; return; fi
  apt-get update -y
  apt-get install -y ca-certificates curl gnupg
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${ID} ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
  ok "Docker установлен"
}

# ---------- поиск Caddy ----------
CADDY_KIND=none; CADDY_CT=""; CADDY_FILE=""; CADDY_DIR=""; CADDY_NET=""; CADDY_MANUAL=""
CADDY_CONF=/etc/caddy/Caddyfile

inspect_caddy_container() {
  local type src dst nets
  while IFS='|' read -r type src dst; do
    [[ -z "${dst:-}" ]] && continue
    [[ "$dst" == /etc/caddy/Caddyfile ]] && CADDY_FILE="$src"
    if [[ "$dst" == /etc/caddy ]]; then CADDY_DIR="$src"; [[ -z "$CADDY_FILE" ]] && CADDY_FILE="$src/Caddyfile"; fi
  done < <(docker inspect -f '{{range .Mounts}}{{.Type}}|{{.Source}}|{{.Destination}}{{println}}{{end}}' "$CADDY_CT")
  nets="$(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{println}}{{end}}' "$CADDY_CT")"
  CADDY_NET="$(printf '%s\n' "$nets" | grep -vxE 'bridge|host|none|' | head -n1 || true)"
  if [[ -z "$CADDY_FILE" ]]; then CADDY_MANUAL="Caddyfile не подключён к контейнеру как файл или папка /etc/caddy"
  elif [[ ! -w "$CADDY_FILE" ]]; then CADDY_MANUAL="файл $CADDY_FILE не найден или недоступен для записи"
  elif grep -qE '^[[:space:]]*\{[[:space:]]*"' "$CADDY_FILE"; then CADDY_MANUAL="конфигурация Caddy в формате JSON"
  elif docker inspect -f '{{join .Config.Cmd " "}}' "$CADDY_CT" 2>/dev/null | grep -qi json; then CADDY_MANUAL="Caddy запущен с JSON-конфигурацией"
  fi
}

discover_caddy() {
  say "Поиск Caddy"
  local cts=() name image n p
  if docker_ok; then
    while read -r name image; do
      [[ "$image" == *caddy* ]] && cts+=("$name")
    done < <(docker ps --format '{{.Names}} {{.Image}}')
  fi
  if (( ${#cts[@]} )); then
    CADDY_CT="${cts[0]}"
    for n in "${cts[@]}"; do
      p="$(docker port "$n" 2>/dev/null | grep -E '^(80|443)/' || true)"
      if [[ -n "$p" ]]; then CADDY_CT="$n"; break; fi
    done
    CADDY_KIND=container
    ok "Контейнер Caddy: $CADDY_CT (найдено контейнеров Caddy: ${#cts[@]})"
    inspect_caddy_container
    [[ -n "$CADDY_FILE" ]] && info "Caddyfile на сервере: $CADDY_FILE"
    [[ -n "$CADDY_NET" ]] && info "Сеть Caddy: $CADDY_NET" || info "Caddy в стандартной сети bridge, сеть портала подключу к нему без перезапуска"
    [[ -n "$CADDY_MANUAL" ]] && warn "Автоматически править нельзя: $CADDY_MANUAL"
  elif command -v caddy >/dev/null 2>&1 || systemctl cat caddy.service >/dev/null 2>&1; then
    CADDY_KIND=host; CADDY_FILE="$CADDY_CONF"
    ok "Caddy установлен на самом сервере (служба caddy)"
    if [[ ! -w "$CADDY_FILE" ]]; then CADDY_MANUAL="файл $CADDY_FILE не найден"
    elif grep -qE '^[[:space:]]*\{[[:space:]]*"' "$CADDY_FILE"; then CADDY_MANUAL="конфигурация Caddy в формате JSON"; fi
    [[ -n "$CADDY_MANUAL" ]] && warn "Автоматически править нельзя: $CADDY_MANUAL"
  else
    info "Caddy не найден"
  fi
  if command -v ss >/dev/null 2>&1; then
    local busy; busy="$(ss -ltnpH '( sport = :80 or sport = :443 )' 2>/dev/null | awk '{print $4" "$6}' | sort -u | tr '\n' ';' || true)"
    if [[ -n "$busy" ]]; then info "Заняты порты 80/443: $busy"; else info "Порты 80 и 443 свободны"; fi
    PORTS_BUSY=$([[ -n "$busy" ]] && echo 1 || echo 0)
  else PORTS_BUSY=0; fi
}
PORTS_BUSY=0

# ---------- настройки Caddy ----------
UPSTREAM="mic-portal:3000"
CERT_FILES_READY=0
build_snippet() {
  local tls=""
  if [[ "$INSTALL_TYPE" == intip ]]; then
    if [[ "$CERT_MODE" == own && "$CERT_FILES_READY" == 1 ]]; then tls=$'\n    tls /etc/caddy/mic-certs/mic.crt /etc/caddy/mic-certs/mic.key'
    else tls=$'\n    tls internal'; fi
  fi
  if [[ "$PLACE" == path ]]; then
    SNIPPET="    # Вставьте внутрь уже существующего блока для $ADDR:
    handle_path /mic/* {
        reverse_proxy $UPSTREAM
    }"
  else
    SNIPPET="$SITE {${tls}
    reverse_proxy $UPSTREAM
}"
  fi
}

site_exists() { # $1 = файл, $2 = метка сайта; ищем вне нашего блока
  awk '/^# BEGIN mic-portal/{s=1} !s{print} /^# END mic-portal/{s=0}' "$1" |
    awk -v a="$2" '{ t=$1; sub(/,$/,"",t); if (t==a) f=1 } END{ exit f?0:1 }'
}

apply_block() { # $1 = Caddyfile; добавляет или заменяет наш блок между метками
  local f="$1" bak tmp
  bak="${f}.bak-mic-$(date +%Y%m%d-%H%M%S)"
  cp -a "$f" "$bak"; ok "Копия Caddyfile: $bak"
  tmp="$(mktemp)"
  { awk '/^# BEGIN mic-portal/{s=1} !s{print} /^# END mic-portal/{s=0}' "$f"
    printf '\n# BEGIN mic-portal (мастер установки, не правьте внутри меток)\n%s\n# END mic-portal\n' "$SNIPPET"; } > "$tmp"
  cat "$tmp" > "$f"       # запись на месте: inode не меняется, контейнер видит новый файл
  rm -f "$tmp"
  CADDY_BACKUP="$bak"
}

caddy_validate() { # возвращает 0, если конфиг корректен
  if [[ "$CADDY_KIND" == container ]]; then docker exec "$CADDY_CT" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1
  else caddy validate --config "$CADDY_FILE" --adapter caddyfile >/dev/null 2>&1; fi
}
caddy_reload() {
  if [[ "$CADDY_KIND" == container ]]; then docker exec "$CADDY_CT" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
  else systemctl reload caddy; fi
}

edit_existing_caddy() {
  say "Добавление настроек в существующий Caddy (другие сайты не затрагиваются)"
  if [[ "$PLACE" == own ]] && [[ "$SITE" != "(существующий"* ]] && [[ -f "$CADDY_FILE" ]] && site_exists "$CADDY_FILE" "$SITE"; then
    die "В Caddyfile уже есть сайт «$SITE». Выберите в мастере размещение «путь на существующем адресе» или другой порт."
  fi
  if (( DRY )); then
    dry "копия $CADDY_FILE, добавление блока между метками # BEGIN/END mic-portal"
    dry "caddy validate; при ошибке автоматический откат; затем caddy reload (без перезапуска)"
    printf '%s\n' "$SNIPPET" | sed 's/^/       | /'
    return
  fi
  apply_block "$CADDY_FILE"
  if ! caddy_validate; then
    cat "$CADDY_BACKUP" > "$CADDY_FILE"
    die "Caddy не принял настройки. Файл возвращён из копии, Caddy не тронут. Фрагмент для ручной вставки показан выше."
  fi
  if ! caddy_reload; then
    cat "$CADDY_BACKUP" > "$CADDY_FILE"; caddy_reload || true
    die "Не удалось применить настройки, файл возвращён из копии."
  fi
  ok "Настройки применены (caddy reload), остальные сайты работают без перезапуска"
  CADDY_CHANGED=1
}
CADDY_CHANGED=0; CADDY_BACKUP=""

# ---------- свои сертификаты (OpenSSL), для внутренней сети ----------
make_certs() { # $1 = каталог для mic.crt и mic.key
  local d="$1" san certs="$INSTALL_DIR/certs"
  if [[ "$ADDR" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then san="IP:$ADDR"; else san="DNS:$ADDR"; fi
  if (( DRY )); then dry "создание своего центра сертификации и сертификата для $ADDR (subjectAltName=$san)"; return; fi
  command -v openssl >/dev/null 2>&1 || apt-get install -y openssl
  mkdir -p "$certs" "$d"
  if [[ ! -f "$certs/ca.crt" ]]; then
    openssl genrsa -out "$certs/ca.key" 4096 2>/dev/null
    openssl req -x509 -new -key "$certs/ca.key" -sha256 -days 3650 -subj "/CN=Mic Portal CA" -out "$certs/ca.crt"
    chmod 600 "$certs/ca.key"; ok "Создан корневой сертификат $certs/ca.crt"
  fi
  openssl genrsa -out "$certs/mic.key" 2048 2>/dev/null
  openssl req -new -key "$certs/mic.key" -subj "/CN=$ADDR" -out "$certs/mic.csr"
  printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' "$san" > "$certs/ext.cnf"
  openssl x509 -req -in "$certs/mic.csr" -CA "$certs/ca.crt" -CAkey "$certs/ca.key" -CAcreateserial -out "$certs/mic.crt" -days 825 -sha256 -extfile "$certs/ext.cnf" 2>/dev/null
  cp "$certs/mic.crt" "$certs/mic.key" "$d/"; chmod 644 "$d/mic.crt"; chmod 640 "$d/mic.key"
  CERT_FILES_READY=1
  ok "Сертификат сервера для $ADDR выпущен на 825 дней: $d"
}

# ---------- файлы портала ----------
unpack_payload() {
  say "Файлы портала"
  if (( DRY )); then dry "распаковка файлов портала в $INSTALL_DIR"; return; fi
  mkdir -p "$INSTALL_DIR"
  base64 -d <<'MIC_PAYLOAD_EOF' | tar -xz -C "$INSTALL_DIR" --strip-components=1
@@PAYLOAD@@
MIC_PAYLOAD_EOF
  ok "Файлы распакованы в $INSTALL_DIR"
}

write_uninstall() {
  cat > "$INSTALL_DIR/uninstall.sh" <<'MIC_UNINSTALL_EOF'
@@UNINSTALL@@
MIC_UNINSTALL_EOF
  chmod 700 "$INSTALL_DIR/uninstall.sh"
}

write_env() {
  local ice="[]" secret
  if [[ "$WITH_TURN" == 1 ]]; then
    secret="$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)"
    [[ -f "$INSTALL_DIR/.turn-secret" ]] && secret="$(cat "$INSTALL_DIR/.turn-secret")"
    umask 077; printf '%s' "$secret" > "$INSTALL_DIR/.turn-secret"; umask 022
    ice="[{\"urls\":[\"stun:$ADDR:3478\",\"turn:$ADDR:3478?transport=udp\"],\"username\":\"mic\",\"credential\":\"$secret\"}]"
  fi
  if [[ -f "$INSTALL_DIR/.env" ]]; then
    warn ".env уже есть: учётную запись администратора и данные не трогаю"
    sed -i '/^COMPOSE_FILE=/d;/^ICE_SERVERS=/d' "$INSTALL_DIR/.env"
  else
    ( umask 077
      cat > "$INSTALL_DIR/.env" <<ENV_EOF
COMPOSE_PROJECT_NAME=mic-portal
TZ=$TZ_NAME
ADMIN_LOGIN=$ADMIN_LOGIN
ADMIN_PASSWORD='$ADMIN_PASSWORD'
ADMIN_EMAIL=$ADMIN_EMAIL
COOKIE_SECURE=1
ENV_EOF
    )
  fi
  printf "ICE_SERVERS='%s'\nCOMPOSE_FILE=%s\n" "$ice" "$COMPOSE_FILES" >> "$INSTALL_DIR/.env"
  chmod 600 "$INSTALL_DIR/.env"
}

write_compose_extras() { # формирует compose-файлы и список COMPOSE_FILES
  COMPOSE_FILES="docker-compose.yml"
  if [[ "$USE_OWN_CADDY" == 1 ]]; then
    local ports='      - "80:80"
      - "443:443"
      - "443:443/udp"'
    if [[ "$INSTALL_TYPE" == intip ]]; then ports="      - \"$PORT:$PORT\""
    elif [[ -n "$PORT" && "$PORT" != 443 ]]; then ports="$ports
      - \"$PORT:$PORT\""; fi
    mkdir -p "$INSTALL_DIR/caddy/certs"
    cat > "$INSTALL_DIR/compose.caddy.yml" <<YML_EOF
services:
  caddy:
    image: caddy:2
    container_name: mic-caddy
    restart: unless-stopped
    ports:
$ports
    volumes:
      - ./caddy/Caddyfile:/etc/caddy/Caddyfile
      - ./caddy/certs:/etc/caddy/mic-certs:ro
      - caddy_data:/data
      - caddy_config:/config
volumes:
  caddy_data:
  caddy_config:
YML_EOF
    COMPOSE_FILES="$COMPOSE_FILES:compose.caddy.yml"
  elif [[ "$CADDY_KIND" == container && -n "$CADDY_NET" ]]; then
    cat > "$INSTALL_DIR/compose.proxy.yml" <<YML_EOF
services:
  mic-portal:
    networks:
      - proxy
networks:
  proxy:
    name: $CADDY_NET
    external: true
YML_EOF
    COMPOSE_FILES="$COMPOSE_FILES:compose.proxy.yml"
  elif [[ "$CADDY_KIND" == host ]]; then
    cat > "$INSTALL_DIR/compose.host.yml" <<YML_EOF
services:
  mic-portal:
    ports:
      - "127.0.0.1:3000:3000"
YML_EOF
    COMPOSE_FILES="$COMPOSE_FILES:compose.host.yml"
  fi
  if [[ "$WITH_TURN" == 1 ]]; then
    local secret; secret="$(cat "$INSTALL_DIR/.turn-secret" 2>/dev/null || true)"
    cat > "$INSTALL_DIR/compose.turn.yml" <<YML_EOF
services:
  coturn:
    image: coturn/coturn:latest
    container_name: mic-coturn
    restart: unless-stopped
    network_mode: host
    command: ["-n", "--log-file=stdout", "--realm=mic-portal", "--fingerprint", "--lt-cred-mech", "--user=mic:$secret", "--listening-port=3478", "--min-port=49160", "--max-port=49200", "--no-cli", "--no-multicast-peers"]
YML_EOF
    COMPOSE_FILES="$COMPOSE_FILES:compose.turn.yml"
  fi
}

# ---------- план ----------
USE_OWN_CADDY=0; MANUAL_ONLY=0; AUTO_EDIT=0
decide_plan() {
  say "План"
  case "$CADDY_MODE" in
    snippet) MANUAL_ONLY=1; info "Режим «только фрагмент»: Caddy не трогаю" ;;
    create)
      if [[ "$CADDY_KIND" != none ]]; then die "В системе уже есть Caddy ($CADDY_KIND ${CADDY_CT}). Второй Caddy на портах 80/443 будет конфликтовать. Выберите в мастере «Найти существующий» или «Только фрагмент»."; fi
      USE_OWN_CADDY=1 ;;
    find)
      if [[ "$CADDY_KIND" == none ]]; then USE_OWN_CADDY=1; info "Caddy не найден: создам свой в $INSTALL_DIR/caddy"
      elif [[ -n "$CADDY_MANUAL" || "$PLACE" == path ]]; then MANUAL_ONLY=1; [[ "$PLACE" == path ]] && info "Размещение «путь»: вставьте фрагмент в существующий блок сами, это безопаснее" || info "Править Caddyfile вручную: $CADDY_MANUAL"
      else AUTO_EDIT=1; fi ;;
  esac
  if (( USE_OWN_CADDY )) && [[ "$PORTS_BUSY" == 1 ]] && [[ "$INSTALL_TYPE" != intip ]]; then
    die "Порты 80/443 заняты другой программой (не Caddy). Освободите их или выберите в мастере «Только фрагмент»."
  fi
  [[ "$CADDY_KIND" == host ]] && UPSTREAM="127.0.0.1:3000"
  (( USE_OWN_CADDY )) && info "Будет создан контейнер mic-caddy" || true
  (( AUTO_EDIT )) && info "Блок для Caddy добавлю автоматически с проверкой и откатом" || true
  info "Адрес портала после установки: $URL"
}

# ---------- запуск ----------
compose() { ( cd "$INSTALL_DIR" && docker compose "$@" ); }

start_stack() {
  say "Запуск"
  if (( DRY )); then dry "docker compose up -d --build в $INSTALL_DIR"; return; fi
  compose up -d --build
  local i
  for i in $(seq 1 40); do
    if docker exec mic-portal wget -qO- http://127.0.0.1:3000/healthz >/dev/null 2>&1; then ok "Портал отвечает"; return; fi
    sleep 2
  done
  warn "Портал не ответил за 80 секунд. Смотрите: cd $INSTALL_DIR && docker compose logs --tail 50"
}

get_ca() { # корневой сертификат для телефонов
  [[ "$INSTALL_TYPE" == intip ]] || return 0
  say "Корневой сертификат для телефонов"
  if (( DRY )); then dry "получение ca.crt и загрузка его в портал (ссылка $URL""ca.crt)"; return; fi
  local src="$INSTALL_DIR/certs/ca.crt" i ct="$CADDY_CT"
  if [[ "$CERT_MODE" == own && -f "$src" ]]; then :
  else
    (( USE_OWN_CADDY )) && ct=mic-caddy
    src="$INSTALL_DIR/ca.crt"
    for i in $(seq 1 15); do
      if [[ "$CADDY_KIND" == host ]]; then
        cp /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt "$src" 2>/dev/null && break
      else docker cp "$ct:/data/caddy/pki/authorities/local/root.crt" "$src" 2>/dev/null && break; fi
      sleep 2
    done
  fi
  if [[ -s "$src" ]]; then
    chmod 644 "$src"; docker cp "$src" mic-portal:/data/ca.crt && ok "Сертификат: $src, скачать на телефоне можно по ссылке ${URL}ca.crt"
  else warn "Корневой сертификат Caddy пока не найден. Скопируйте его вручную (см. инструкцию) и положите в $INSTALL_DIR/ca.crt"; fi
}

final_check() {
  say "Проверка"
  if (( DRY )); then dry "проверка ${URL}healthz"; return; fi
  local code
  code="$(curl -ksS -o /dev/null -m 10 -w '%{http_code}' "${URL}healthz" 2>/dev/null || echo 000)"
  if [[ "$code" == 200 ]]; then ok "Портал открывается по адресу $URL"
  else warn "Адрес $URL пока не отвечает (код $code). Для домена и внешнего IP сертификату нужно до минуты, а ещё проверьте DNS и порты в файрволе."; fi
}

# ---------- основной ход ----------
ensure_docker
discover_caddy
decide_plan
unpack_payload
(( DRY )) || [[ -d "$INSTALL_DIR" ]] || mkdir -p "$INSTALL_DIR"

if (( ! DRY )); then
  if (( USE_OWN_CADDY )); then
    [[ "$INSTALL_TYPE" == intip && "$CERT_MODE" == own ]] && make_certs "$INSTALL_DIR/caddy/certs"
    build_snippet
    mkdir -p "$INSTALL_DIR/caddy"
    printf '# BEGIN mic-portal\n%s\n# END mic-portal\n' "$SNIPPET" > "$INSTALL_DIR/caddy/Caddyfile"
  else
    if [[ "$INSTALL_TYPE" == intip && "$CERT_MODE" == own ]]; then
      if [[ -n "$CADDY_DIR" ]]; then make_certs "$CADDY_DIR/mic-certs"
      else warn "Caddyfile подключён к контейнеру как отдельный файл, папки для сертификатов нет. Использую внутренний центр Caddy (tls internal)."; fi
    fi
    build_snippet
  fi
else
  [[ "$INSTALL_TYPE" == intip && "$CERT_MODE" == own ]] && make_certs "$INSTALL_DIR/certs"
  build_snippet
fi

if (( ! DRY )); then
  write_uninstall
  write_compose_extras
  write_env
  printf 'CADDY_KIND=%q\nCADDY_CT=%q\nCADDY_FILE=%q\nUSE_OWN_CADDY=%q\n' "$CADDY_KIND" "$CADDY_CT" "$CADDY_FILE" "$USE_OWN_CADDY" > "$INSTALL_DIR/.caddy-info"
fi

start_stack

if (( AUTO_EDIT )); then
  if (( ! DRY )) && [[ "$CADDY_KIND" == container && -z "$CADDY_NET" ]]; then
    docker network connect mic-net "$CADDY_CT" 2>/dev/null && ok "Caddy подключён к сети mic-net без перезапуска" || true
  fi
  edit_existing_caddy
fi
(( ! DRY )) && (( AUTO_EDIT )) && get_ca
(( ! DRY )) && (( USE_OWN_CADDY )) && get_ca
(( DRY )) && get_ca
if (( MANUAL_ONLY )); then
  say "Фрагмент для Caddy (вставьте сами)"
  printf '%s\n' "$SNIPPET" | sed 's/^/    /'
  if [[ "$CADDY_KIND" == container ]]; then
    info "Сеть: контейнер mic-portal доступен в сети mic-net. Если Caddy в другой сети: docker network connect mic-net $CADDY_CT"
    info "Применить: docker exec $CADDY_CT caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile"
  fi
fi
(( ! DRY )) && (( MANUAL_ONLY )) && [[ "$CADDY_KIND" == container && "$PLACE" == path ]] && docker network connect mic-net "$CADDY_CT" 2>/dev/null || true
final_check

say "Готово"
cat <<DONE_EOF
  Адрес портала:   $URL
  Администратор:   $ADMIN_LOGIN (пароль задан в мастере)
  Папка:           $INSTALL_DIR  (управление: cd $INSTALL_DIR && docker compose ps | logs | restart)
  Журнал:          $LOG
  Удаление:        sudo bash $INSTALL_DIR/uninstall.sh   (--purge удалит и данные)
DONE_EOF
[[ "$INSTALL_TYPE" == intip ]] && echo "  Телефоны:        откройте ${URL}ca.crt, установите сертификат (инструкция в разделе «Помощь» портала)"
[[ "$WITH_TURN" == 1 ]] && echo "  TURN:            откройте в файрволе UDP 3478 и UDP 49160-49200"
(( DRY )) && echo "  Это была проверка (--dry-run): ничего не изменено."
exit 0
