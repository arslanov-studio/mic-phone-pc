#!/usr/bin/env bash
# Телефон как микрофон. Удаление, сформировано мастером: @@GENERATED@@
# Сначала проверка:  sudo bash uninstall-mic-portal.sh --dry-run
# Удалить контейнер и настройки Caddy, данные оставить:  sudo bash uninstall-mic-portal.sh
# Удалить и данные (пользователи, база):                 sudo bash uninstall-mic-portal.sh --purge
set -Eeuo pipefail
INSTALL_DIR=@@INSTALL_DIR@@
DRY=0; PURGE=0
for a in "$@"; do case "$a" in --dry-run) DRY=1;; --purge) PURGE=1;; *) echo "Неизвестный параметр: $a"; exit 2;; esac; done
say(){ printf '\n\033[1m==> %s\033[0m\n' "$*"; }; ok(){ printf '  [ok] %s\n' "$*"; }; warn(){ printf '  [!]  %s\n' "$*"; }; dry(){ printf '  [dry-run] %s\n' "$*"; }
[[ $EUID -eq 0 ]] || { echo "Запустите от root: sudo bash $0"; exit 1; }
[[ -d "$INSTALL_DIR" ]] || { echo "Папка $INSTALL_DIR не найдена, удалять нечего."; exit 0; }
CADDY_KIND=none; CADDY_CT=""; CADDY_FILE=""; USE_OWN_CADDY=0
[[ -f "$INSTALL_DIR/.caddy-info" ]] && . "$INSTALL_DIR/.caddy-info"

say "Настройки Caddy"
if [[ "$USE_OWN_CADDY" != 1 && -n "$CADDY_FILE" && -f "$CADDY_FILE" ]] && grep -q '^# BEGIN mic-portal' "$CADDY_FILE"; then
  if (( DRY )); then dry "удаление блока mic-portal из $CADDY_FILE, caddy validate, caddy reload"
  else
    bak="${CADDY_FILE}.bak-mic-$(date +%Y%m%d-%H%M%S)"; cp -a "$CADDY_FILE" "$bak"
    tmp="$(mktemp)"; awk '/^# BEGIN mic-portal/{s=1} !s{print} /^# END mic-portal/{s=0}' "$CADDY_FILE" > "$tmp"; cat "$tmp" > "$CADDY_FILE"; rm -f "$tmp"
    if [[ "$CADDY_KIND" == container ]]; then
      docker exec "$CADDY_CT" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1 && docker exec "$CADDY_CT" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile \
        || { cat "$bak" > "$CADDY_FILE"; warn "Caddy не принял файл без нашего блока, файл возвращён. Удалите блок вручную."; }
    else caddy validate --config "$CADDY_FILE" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy || { cat "$bak" > "$CADDY_FILE"; warn "Файл возвращён, удалите блок вручную."; }; fi
    ok "Блок mic-portal удалён из Caddyfile (копия: $bak)"
  fi
else echo "  Блока mic-portal в чужом Caddyfile нет"; fi

say "Контейнеры"
if (( DRY )); then dry "docker compose down$([[ $PURGE == 1 ]] && echo ' --volumes') в $INSTALL_DIR"
else
  if [[ "$CADDY_KIND" == container && -n "$CADDY_CT" ]]; then docker network disconnect mic-net "$CADDY_CT" 2>/dev/null || true; fi
  ( cd "$INSTALL_DIR" && docker compose down $([[ $PURGE == 1 ]] && echo --volumes) ) && ok "Контейнеры портала остановлены и удалены"
fi
if (( PURGE )); then
  if (( DRY )); then dry "rm -rf $INSTALL_DIR"; else cd / && rm -rf "$INSTALL_DIR" && ok "Папка и данные удалены"; fi
else echo "  Папка $INSTALL_DIR и данные оставлены. Полное удаление: --purge"; fi
echo; echo "Готово."
