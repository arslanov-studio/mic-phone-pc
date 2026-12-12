# mic-phone-pc

Телефон как микрофон + запись экрана в браузере (WebRTC). Регистрация, одобрение администратором на N дней, две дорожки звука.

- `portal/` — сам портал (Node.js 22, Docker). Запуск: см. `portal/README.md`.
- `docs/TZ.md` — техническое задание.
- `installer/` — мастер установки: шаблоны скриптов для сервера и сборка одного файла `mic-portal-installer.html` (`node installer/build.js`).

Установка на сервер: откройте мастер, выберите тип (домен, внешний IP, внутренний IP или VPN), скачайте скрипт и запустите `sudo bash install-mic-portal.sh --dry-run`, затем без `--dry-run`.

Мастер установки онлайн: https://arslanov-studio.github.io/mic-phone-pc/
Готовый образ: `ghcr.io/arslanov-studio/mic-phone-pc:latest`
