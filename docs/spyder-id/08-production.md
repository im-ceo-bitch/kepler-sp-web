# Block 08 · Production & Cloudflare release (25.12.2026)

## Реальное состояние релиза

- Cloudflare: отдельный Worker `spyder-id`, release marker `08.0`.
- Custom domain `id.spyder.ac` привязан к этому Worker в активной зоне `spyder.ac`; DNS проксируется. Прямой HTTPS запрос вернул HTTP 200, заголовки CSP/HSTS, правильный title Spyder ID.
- Workers.dev и preview URLs отключены. 37 статических файлов текущего connected UI и prelaunch экрана загружены через Workers Static Assets. Исходники Rust, тестовые страницы, SQLite и секреты не опубликованы.
- `GET /status`: HTTP 503, `mode: prelaunch, api: unavailable`. Это сознательно закрытый запуск, а не сбой DNS или имитация аккаунтов.
- Основной сайт, API, CEO, Root, существующий Tunnel и их маршруты не изменялись.
- Реальный VPS/постоянный origin не предоставлен. Нативная iOS интеграция, production OAuth/OTP, Associated Domains, импорт iOS-only существующей идентичности и blockchain anchor не подтверждены. Режим регистрации ещё закрыт. GitHub remote не был доступен для commit/push; ZIP для существующего Unpack workflow содержит накопленные исходники.

## Изоляция

```text
Browser / iOS
   HTTPS id.spyder.ac
   Cloudflare Worker (exact host + cookie/Origin checks, no-store)
   HTTPS id-origin.spyder.ac
   dedicated protected ingress / verified Cloudflare Tunnel
   Node origin gateway 127.0.0.1:4181 (constant-time shared secret)
   Rust runtime 127.0.0.1:4180
   /var/lib/spyder-id/production/spyder.sqlite
```

`id-origin.spyder.ac` — будущий выделенный origin, пока НЕ создан.
Gateway принимает только точный origin Host, секрет длиной 64 lowercase hex от Worker, ограниченный набор методов/API путей и заголовков. Не пересылает секрет или исходный Host в Rust. Cookie не пересылается публичным API. Прямые health/metrics, тестовые endpoints, web root и произвольные URL не проксируются. Только /health/ready используется как private readiness. Native bearer запрещён по умолчанию; клиент не может передать произвольный origin. Не открывать 4180/4181 в публичный интернет. На Tunnel использовать выделенный ingress (никаких изменений работающего devnet по умолчанию), сохранять публичный Host `id-origin.spyder.ac`, включить HTTPS и проверить access policy/ограничения. Не кэшировать ответы API или страницы аккаунта. Не логировать cookie/Authorization, edge key, OTP, OAuth parameters, private content. 
Для более строгой защиты origin ограничить его доступ Cloudflare Access service auth или эквивалентным изолированным ingress после проверки совместимости; edge key уже обязательный дополнительный барьер. 

## Воспроизводимый деплой edge

`id-web/edge/worker.mjs` (ES module, import ../src/core/routes.mjs) + `stage.mjs` (строгий asset allowlist), `origin.mjs` (Node). Для релиза из чистого checkout подготовить новый временный каталог:

```sh
STAGE="$(mktemp -d)"
node id-web/edge/stage.mjs "$STAGE/assets" > "$STAGE/manifest.json"
node --test id-web/tests/edge.test.mjs
```

Для повторного deploy через Cloudflare Workers API: создать asset upload session для существующего Worker `spyder-id`, передать manifest; загрузить недостающие bucket hashes (base64), использовать completion JWT исключительно в multipart metadata upload. Main module `edge/worker.mjs`, module `src/core/routes.mjs`, assets binding `ASSETS`, `html_handling: none`, `not_found_handling: none`, `run_worker_first: true`, compatibility date `2026-12-25`. Не изменять соседние Worker. Использовать существующий механизм Cloudflare deployment и авторизацию оператора; JWT upload не хранить в файлах и репозитории.
При обновлении сохранить текущие секреты отдельно; не заменять действующие settings без сверки. Начальная конфигурация `ID_LAUNCH_ENABLED=0`, `ID_NATIVE_ENABLED=0`; для production approval runtime и edge включаются раздельно. Необходимо подтвердить правильный asset manifest, выключенные workers.dev/previews и Custom Domain на конкретном Worker. При откате не откатывать DB автоматически. Основной Pages/CEO workflow не изменён и сам ID Worker не обновляет.

## Подключение production origin (после выбора сервера)

1. Выделенный Linux VPS или уже существующий подтверждённый сервер: Rust target совместим с ОС/CPU, Node 22 LTS или совместимый с headersDistinct, достаточные диск/память, автоматические security updates, SSH с ключами, firewall, encrypted backups. Сначала staging, после теста отдельная production база. Не копировать тестовые fixtures в production.
2. На CI/сборочной машине: `cargo build --release --locked` из `id-backend`. Доставить проверенный бинарник с hash и `id-web/edge/origin.mjs` на сервер, не размещать полный исходный репозиторий. Установить systemd units из `id-backend/ops` (проверить пути к бинарнику/node); два непривилегированных пользователя `spyder-id` и `spyder-id-gateway` без login. Runtime state directory 0700, secrets environment files root-owned 0600, directory 0700; systemd читает их как root. Никогда не включать тестовые fixtures.
3. В `/etc/spyder-id/runtime.env`: указать production approval **только после readiness acceptance**, `SPYDER_LAUNCH_APPROVED=1`; и при необходимости настроить реальные провайдеры из 07A. Нативный API остаётся off до завершения SwiftUI interoperability. `SPYDER_WEB_ORIGIN=https://id.spyder.ac`, `SPYDER_ENV=production` из unit; не переопределять эти параметры. В `/etc/spyder-id/origin.env`: `SPYDER_ID_ORIGIN_KEY` = 32 случайных байта в lower-case hex (CSPRNG); тот же ключ как encrypted Worker secret `ID_ORIGIN_KEY`, не обычная переменная, не GitHub ZIP, не чат. Использовать защищённый ввод, без вывода ключа. Отдельно проверять его отзыв и ротацию.
4. Создать выделенный private Tunnel ingress `id-origin.spyder.ac` → `http://127.0.0.1:4181`. Убедиться в отсутствии конфликта DNS; не менять root.spyder.ac. Проверить отрицательный тест 403 без ключа, readiness 200 при защищённом запросе, capabilities RP ID и origin, локальное сохранение данных после рестарта.
5. Реальные sign-up/login passkey на Safari/Chrome через HTTPS, повторный вход, работа security controls, опубликованные профиль/бизнес/NFC/Signature, logout/revoke, удаление и rate-limit; отсутствие персональных данных в logs/cache. Реальные Google/Apple/Email flow включать только с проверенными provider configuration и callback. AASA публиковать только с фактическими Apple Team ID и Bundle ID, без placeholder; iOS entitlement и контракт 07A проверить на устройстве. No chain claim до подтверждения network integration. Импорт существующего iOS-only ID нельзя подменять созданием нового аккаунта.
6. После подписанного acceptance и backup test: установить Worker secret и `ID_LAUNCH_ENABLED=1` на отдельном Worker. `GET /status` должен вернуть HTTP 200 и `mode:connected, api:ready`. Проверить реальный frontend и public routes; если origin не проходит тесты, вернуть `ID_LAUNCH_ENABLED=0`. Не включать Native до двусторонней проверки (runtime SPYDER_NATIVE_ENABLED и Worker ID_NATIVE_ENABLED).
7. Перед коммерческим релизом: понятные условия/политика приватности, кнопка удаления и отзыв публикации, канал поддержки, мониторинг readiness/availability без PII, план аварийного восстановления и тест на реальном оборудовании. Никаких гарантированных SLA на непроверенном VPS. Настраивать индексацию только после проверки контента и согласия владельцев.

## Проверки

```sh
node id-web/scripts/check-baseline.mjs
node id-web/scripts/lint.mjs
node --test id-web/tests/*.test.mjs
(cd id-backend && cargo fmt --all -- --check && cargo clippy --locked --all-targets -- -D warnings && cargo test --locked && cargo build --locked)
(cd id-backend && python3 ops/smoke.py target/debug/spyder-id-runtime && python3 ops/production-smoke.py target/debug/spyder-id-runtime)
node id-web/scripts/check-connected.mjs
```

Production smoke использует временную БД, временный shared key и локальный Node gateway: нет сети, сторонних providers, test-account data или постоянных секретов. Проверяет production guard, fixture rejection, canonical RP ID, private session, gateway rejects, честное состояние chain/native/providers. Это не заменяет реальный acceptance промышленной среды.
Backup CLI (под тем же ограниченным runtime пользователем, mode и data dir): абсолютный путь в закрытую backup directory, `spyder-id-runtime backup /absolute/new-file.sqlite`; зашифровать и хранить независимо от VPS. Restore в новый пустой DataDir (production mode, без fixtures) после остановки процессов и сохранения исходной БД; `spyder-id-runtime restore /absolute/validated-file.sqlite`; проверить integrity, публикации и отзыв старых sessions. Не копировать открытый WAL вручную; не класть backup в Cloudflare public assets.

## Ограничения и последующие операции

Восьмой блок завершает локальную интеграцию и подготовку инфраструктуры; сам публичный production launch не объявляется завершённым. Развёрнутые edge/DNS/HTTPS уже реальны; Rust backend и blockchain пока не опубликованы. На текущем этапе не требуется арендовать VPS без решения владельца и не запрашиваются пользовательские ключи/seed. Подключение origin, проверка сервера и включение регистрации — следующий эксплуатационный шаг. 
