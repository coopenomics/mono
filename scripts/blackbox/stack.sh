#!/usr/bin/env bash
# Стенд для внешнего слоя тестов (black-box) на чистой машине CI — C28-80.
#
# Внешний слой разговаривает с платформой только через её API, как интерфейс
# или посторонний клиент, поэтому ему нужен стенд целиком: цепь, индексер,
# контроллер, базы, файловое хранилище и CoopID. Скрипт повторяет
# components/boot/scripts/extra_reboot.sh и берёт шаги из той же библиотеки
# lib/stack.sh. Отличия от dev-стенда:
#   - нет рабочего стола и nginx: тестам нужен только API;
#   - контроллер стартует из собранного dist, а не через ts-node (быстрее, и
#     ближе к тому, что крутится на узлах кооперативов);
#   - контейнеры работают под uid раннера (docker-compose.blackbox.yml);
#   - каждая фаза — отдельный подкоманд, чтобы workflow видел время каждой.
#
# Использование: scripts/blackbox/stack.sh <env|image|infra|boot|app|seed|tests|apitests|rights|keu|dbcov|collect|summary>
#
# Второй потребитель стенда — визуальные сценарии docs-harness (workflow
# ui-docs.yaml): те же фазы до app, затем desktop (собранный SSR рабочий стол
# на хосте), browser (chromium для Playwright), ui <приложение> (сюита),
# uidiff <приложение> (сравнение кадров с документацией) и uisummary.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="${BLACKBOX_OUT:-$ROOT/.blackbox}"
mkdir -p "$OUT"
cd "$ROOT"

PG_PASSWORD='postgres!23!23' # тот же, что в docker-compose.yaml у сервиса postgres
API_PORT=2998
CHAIN_PORT=8888
# Клиент card.coop в CoopID кооператива стенда — несекретная часть реквизитов;
# наборы сверяют с ней документ подключения к сети карт.
CARDCOOP_CLIENT_ID=blackbox-cardcoop-client
CARDCOOP_OIDC_ISSUER="http://127.0.0.1:${API_PORT}/coopid/application/o/cardcoop/"

# shellcheck source=lib-env.sh
source "$ROOT/scripts/blackbox/lib-env.sh"

load_stack() {
  # shellcheck source=../../components/boot/scripts/lib/stack.sh
  source "$ROOT/components/boot/scripts/lib/stack.sh"
  stack_load_env
}

chain_id() {
  curl -sf "http://127.0.0.1:${CHAIN_PORT}/v1/chain/get_info" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["chain_id"])'
}

api_ready() {
  curl -sf -o /dev/null -X POST -H 'Content-Type: application/json' \
    --data '{"query":"{ __typename }"}' "http://127.0.0.1:${API_PORT}/v1/graphql"
}

cmd_env() {
  # Фаза переписывает корневой .env и .env контроллера. На dev-машине это снесло
  # бы настройки живого стенда, поэтому вне CI — только по явному разрешению.
  if [ "${CI:-}" != "true" ] && [ "${BLACKBOX_FORCE:-}" != "1" ]; then
    echo "✗ фаза env переписывает .env стенда; вне CI запускать с BLACKBOX_FORCE=1" >&2
    exit 1
  fi
  # Корневой .env читают и компоуз (подстановки), и lib/stack.sh, и boot.
  cat > .env <<EOF
COMPOSE_PROJECT_NAME=blackbox
HOST_UID=$(id -u)
HOST_GID=$(id -g)
NODE_HTTP_PORT=${CHAIN_PORT}
COOPBACK_HOST_PORT=${API_PORT}
CHAIN_URL=http://127.0.0.1:${CHAIN_PORT}
API_URL=http://127.0.0.1:${API_PORT}/v1/graphql
POSTGRES_HOST=127.0.0.1
POSTGRES_PORT=5532
POSTGRES_USERNAME=postgres
POSTGRES_PASSWORD=${PG_PASSWORD}
POSTGRES_DATABASE=voskhod
COOPNAME=voskhod
# Рабочий стол и шлюз стенда — для визуальных сценариев (ui-docs.yaml).
# Адрес возврата клиента CoopID — тот же шлюз: иначе authentik отвечает
# redirect_uri_no_match, и вход по паролю со стола не проходит.
DESKTOP_HOST_PORT=${DESKTOP_PORT}
NGINX_HOST_PORT=${NGINX_PORT}
COOPID_REDIRECT_URI=http://localhost:${NGINX_PORT}/auth/callback.html
EOF

  # boot работает на хосте и ходит в сервисы через проброшенные порты.
  local boot_env=components/boot/.env
  cp components/boot/.env-example "$boot_env"
  set_env "$boot_env" POSTGRES_PORT 5532
  set_env "$boot_env" POSTGRES_PASSWORD "$PG_PASSWORD"
  set_env "$boot_env" CHAIN_URL "http://127.0.0.1:${CHAIN_PORT}"

  # Контроллер живёт в docker-сети и зовёт соседей по именам сервисов.
  local ctl_env=components/controller/.env
  cp components/controller/.env-example "$ctl_env"
  set_env "$ctl_env" BACKEND_URL "http://127.0.0.1:${API_PORT}"
  set_env "$ctl_env" BLOCKCHAIN_RPC "http://node:8888"
  set_env "$ctl_env" REDIS_HOST monoredis
  set_env "$ctl_env" POSTGRES_HOST postgres
  set_env "$ctl_env" POSTGRES_PORT 5432
  set_env "$ctl_env" POSTGRES_USERNAME postgres
  set_env "$ctl_env" POSTGRES_PASSWORD "$PG_PASSWORD"
  set_env "$ctl_env" POSTGRES_DATABASE voskhod
  set_env "$ctl_env" MINIO_ENDPOINT "http://minio:9000"
  set_env "$ctl_env" SMTP_HOST mailpit
  set_env "$ctl_env" SMTP_PORT 1025
  # Реквизиты клиента card.coop: с ними кооператив подключается к сети карт
  # (на стенде — к подставному узлу) и получает вход по карте.
  set_env "$ctl_env" CARDCOOP_CLIENT_ID "$CARDCOOP_CLIENT_ID"
  set_env "$ctl_env" CARDCOOP_CLIENT_SECRET "blackbox-$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  set_env "$ctl_env" CARDCOOP_OIDC_ISSUER "$CARDCOOP_OIDC_ISSUER"
  # Чужие узлы, на которые ходит контроллер, на стенде играет подставной узел
  # (scripts/blackbox/http-stub.mjs): геокодер адресов участков и сервер чата.
  # Адрес чата в примере окружения боевой — без подмены стенд стучался бы
  # входом администратора на настоящий сервер.
  # Короткие сутки гарантийного срока «Образования»: сценарии «срок вышел»
  # проходят за минуты. То же значение читают наборы (api_tests_env) и
  # оркестратор, который передаёт его контейнеру @voskhod/edubridge (487-44).
  set_env "$ctl_env" EDUBRIDGE_GUARANTEE_DAY_SECONDS "$GUARANTEE_DAY_SECONDS"
  set_env .env EDUBRIDGE_GUARANTEE_DAY_SECONDS "$GUARANTEE_DAY_SECONDS"
  # Ответ мутации ждёт разбора блока своей транзакции не дольше этого предела.
  # Набор, который пишет в цепь без пауз (Благорост на своём стенде, C28-111),
  # обгонял индексер раннера: за 3 с блок не разбирался, ответ уходил без
  # данных цепи. Стенду — 20 с; в работе предел прежний.
  set_env "$ctl_env" BLOCKCHAIN_WRITE_WAIT_DELTA_MS "$WRITE_WAIT_MS"
  # Сжатое время стенда (extension-kit): задано снаружи — прогон первого числа
  # (списание обеспечительной части, итог месяца участка) идёт по этой шкале, и
  # набор marketplace/period-cycle ждёт его. По умолчанию время настоящее.
  if [ -n "${STAND_MONTH_SECONDS:-}" ]; then
    set_env "$ctl_env" STAND_DAY_SECONDS "${STAND_DAY_SECONDS:-60}"
    set_env "$ctl_env" STAND_MONTH_SECONDS "$STAND_MONTH_SECONDS"
  fi
  # Ход очереди отложенных заявлений, секунд; пусто — раз в десять минут.
  if [ -n "${EDUBRIDGE_WORKER_PACE_SECONDS:-}" ]; then
    set_env "$ctl_env" EDUBRIDGE_WORKER_PACE_SECONDS "$EDUBRIDGE_WORKER_PACE_SECONDS"
    set_env .env EDUBRIDGE_WORKER_PACE_SECONDS "$EDUBRIDGE_WORKER_PACE_SECONDS"
  fi
  # Месяцы на полигоне календарные: наборы сверяют оплаченный период с календарём.
  set_env "$ctl_env" EDUBRIDGE_MONTH_SECONDS 0
  set_env .env EDUBRIDGE_MONTH_SECONDS 0
  set_env "$ctl_env" GEOCODER_PROVIDER yandex
  set_env "$ctl_env" GEOCODER_API_KEY blackbox-geocoder-key
  set_env "$ctl_env" GEOCODER_BASE_URL "http://stub:8090/geocoder"
  set_env "$ctl_env" MATRIX_HOMESERVER_URL "http://stub:8090"
  set_env "$ctl_env" MATRIX_CLIENT_URL "http://stub:8090/matrix-client"
  set_env "$ctl_env" MATRIX_ADMIN_USERNAME blackbox-admin
  set_env "$ctl_env" MATRIX_ADMIN_PASSWORD blackbox-admin-password
  # GitHub для опроса коммитов Благороста — тоже подставной узел.
  set_env "$ctl_env" GITHUB_TOKEN blackbox-github-token
  set_env "$ctl_env" GITHUB_API_URL "http://stub:8090/github"
  # Ключи веб-уведомлений обязательны для конфига; одноразовая пара, как в test.yaml.
  local vapid
  vapid="$(cd components/controller && node -e "const k=require('web-push').generateVAPIDKeys(); console.log(k.publicKey + ' ' + k.privateKey)")"
  set_env "$ctl_env" VAPID_PUBLIC_KEY "${vapid%% *}"
  set_env "$ctl_env" VAPID_PRIVATE_KEY "${vapid##* }"

  # Секреты CoopID: генератор кладёт их с правами 0400 от пользователя раннера,
  # а postgres, authentik и контроллер читают их из контейнеров под своими uid.
  # Машина одноразовая, поэтому просто открываем чтение.
  bash scripts/coopid-gen-secrets.sh
  chmod a+r infra/coopid/secrets/*
  bash components/boot/scripts/sync-authentik-bootstrap.sh
}

cmd_image() {
  load_stack
  docker compose build coopback
}

cmd_infra() {
  load_stack
  stack_up_infra
  stack_up_authentik
  stack_migrate_schema
}

cmd_boot() {
  load_stack
  (cd components/boot && pnpm run boot:extra)
  local id
  id="$(chain_id)"
  echo "chain_id=$id"
  set_env components/controller/.env CHAIN_ID "$id"
}

# Автоматическая регистрация долей держателей Благороста выключена, пока идут
# boot-тесты контракта: они шлют действия прямо в цепь и считают премии
# вкладчиков точно, а доли, заведённые контроллером параллельно, делали итог
# зависимым от гонки. Перед API-тестами автоматика включается обратно
# (controller_autoreg_on) — там её проверяют (решение владельца 25.09.2026).
AUTOREG_KEY=CAPITAL_PROGRAM_SHARE_AUTOREGISTRATION

cmd_app() {
  load_stack
  set_env components/controller/.env "$AUTOREG_KEY" off
  docker compose up -d mailpit
  docker compose up -d stub
  docker compose up -d parser2
  docker compose up -d coopback

  echo "▸ Ждём API контроллера..."
  if ! stack_wait_for "API контроллера" 300 3 api_ready; then
    docker compose logs --tail 200 coopback
    exit 1
  fi

  # Пункты выдачи участков заводит засев (seed-marketplace, фаза 02b) действием
  # приложения «Стол заказов» через шлюз: таблица ПВЗ живёт в базе приложения.
  stack_summary
}

# Засев Стола заказов (участники-фикстуры docs-harness и фазы seed-marketplace):
# без него наборы маркетплейса не находят своих пайщиков и не запускаются.
cmd_seed() {
  load_stack
  # Шлюз оркестратора voskhod: операции Стола заказов отдаёт приложение каталога.
  export GATEWAY_URL="http://127.0.0.1:4000/v1/graphql"
  node scripts/blackbox/seed.mjs
}

# Наборы blackbox (C28-111, 09.12.2026): задача CI на набор, у каждой свой
# стенд, наборы идут параллельно. BLACKBOX_SUITE:
#   all         — все фазы на одном стенде (прежний прогон, ручной запуск);
#   core        — ядро: всё, что не входит в наборы приложений ниже, отказы
#                 стенда, матрица прав, тесты приложений с программами;
#   marketplace — Стол заказов: его наборы boot и api-tests, фаза keu;
#   edubridge   — Образование;
#   capital     — Благорост.
# Засев Стола заказов и установка приложений ядра идут во всех наборах: наборы
# ядра (CoopID, документы, отказы цепи) тоже зовут операции Стола заказов.
BLACKBOX_SUITE="${BLACKBOX_SUITE:-all}"
case "$BLACKBOX_SUITE" in
  all | core | marketplace | edubridge | capital) ;;
  *) echo "BLACKBOX_SUITE=$BLACKBOX_SUITE: ждали all, core, marketplace, edubridge или capital" >&2; exit 2 ;;
esac

# Фаза идёт в наборе: all — всегда, иначе только в своём.
suite_runs() { [ "$BLACKBOX_SUITE" = all ] || [ "$BLACKBOX_SUITE" = "$1" ]; }

# Фаза не нужна набору — пишем об этом и выходим без ошибки.
suite_skip() { echo "• $1: в наборе $BLACKBOX_SUITE не идёт"; }

cmd_tests() {
  load_stack
  CHAIN_ID="$(chain_id)"
  export CHAIN_ID
  export API_URL="http://127.0.0.1:${API_PORT}/v1/graphql"
  # Шлюз оркестратора voskhod: операции приложений каталога (two-coop-e2e.sh core-node).
  export GATEWAY_URL="http://127.0.0.1:4000/v1/graphql"
  export CHAIN_URL="http://127.0.0.1:${CHAIN_PORT}"
  export SERVER_SECRET="${SERVER_SECRET:-SECRET}"
  export TEST_EMAIL="${TEST_EMAIL:-ivanov@example.com}"
  cd components/boot
  # Файлы идут строго по очереди (vitest.config.ts): все пишут в одну цепь.
  # Бак AXON (billing-tank) требует стенда reboot:extra с partner1 и провайдером —
  # его гоняет свой сценарий scripts/blackbox/billing-e2e.sh, здесь его нет.
  # Тесты каталога приложений требуют каталог, провайдер и узел partner1 — их
  # гоняет задание каталога (scripts/blackbox/two-coop-e2e.sh), здесь их нет.
  # Набор отбирает файлы по имени: marketplace-* и branch-reserve — Стол
  # заказов, capital* — Благорост, остальное — ядро. У Образования тестов boot нет.
  # Исключение — одной маской: CLI берёт у --exclude одно значение.
  local skip='billing-tank,catalog-key,catalog-apps-two-coop,catalog-app-rights-two-coop' sel=()
  case "$BLACKBOX_SUITE" in
    core) skip="$skip,marketplace-*,branch-reserve,capital*" ;;
    marketplace) sel=(src/tests/marketplace- src/tests/branch-reserve) ;;
    capital) sel=(src/tests/capital) ;;
    edubridge) suite_skip "тесты boot"; return 0 ;;
  esac
  pnpm exec vitest run \
    --exclude "src/tests/{$skip}.test.ts" \
    "${sel[@]}" \
    --passWithNoTests \
    --reporter=default --reporter=junit \
    --outputFile.junit="$OUT/junit.xml" \
    ${BLACKBOX_TESTS:-}
}

# Каркас внешнего слоя components/api-tests: те же адреса, свой отчёт JUnit.
# Матрица прав (src/rights) идёт отдельной фазой после всех сценариев — она
# зовёт мутации от лица каждой роли с чужими аргументами.
# Длина суток гарантийного срока «Образования» на стенде, секунд (в работе — 86400).
# Сюита документации (ui-docs.yaml) задаёт короче: путь взноса преподавателя до выплаты за один прогон.
# Меньше 240 с нельзя: наборы считают срок группы от полуночи UTC, и к концу
# суток он превысил бы предел 365 суток гарантии (C28-111, 09.12.2026).
GUARANTEE_DAY_SECONDS="${GUARANTEE_DAY_SECONDS:-300}"
# Предел ожидания разбора блока транзакции для ответа мутации, мс (в работе —
# 3000). Набор, который пишет в цепь без пауз (Благорост на своём стенде,
# C28-111), обгонял индексер раннера: за 3 с блок не разбирался, и ответ уходил
# без данных цепи. Тест отказа write-wait берёт предел из этой же переменной.
WRITE_WAIT_MS="${WRITE_WAIT_MS:-20000}"
# Шаг очередей «Образования» в фазе API-тестов, секунд: крон очереди просыпается
# каждые 5 с (StandTicker), сценарии не ждут десятиминутного хода (C28-111).
EDUBRIDGE_WORKER_PACE_SECONDS="${EDUBRIDGE_WORKER_PACE_SECONDS:-5}"

api_tests_env() {
  load_stack
  CHAIN_ID="$(chain_id)"
  export CHAIN_ID
  export API_URL="http://127.0.0.1:${API_PORT}/v1/graphql"
  # Шлюз оркестратора voskhod: операции приложений каталога (two-coop-e2e.sh core-node).
  export GATEWAY_URL="http://127.0.0.1:4000/v1/graphql"
  export CHAIN_URL="http://127.0.0.1:${CHAIN_PORT}"
  export BLACKBOX_CARDCOOP_CLIENT_ID="$CARDCOOP_CLIENT_ID"
  export BLACKBOX_CARDCOOP_OIDC_ISSUER="$CARDCOOP_OIDC_ISSUER"
  export BLACKBOX_GUARANTEE_DAY_SECONDS="$GUARANTEE_DAY_SECONDS"
  export BLACKBOX_WRITE_WAIT_MS="$WRITE_WAIT_MS"
  export BLACKBOX_STAND_MONTH_SECONDS="${STAND_MONTH_SECONDS:-}"
}

# Контроллер с включённой автоматикой: пересоздаётся, только если стенд
# поднимался с выключенной (повторный запуск фазы ничего не перезапускает).
controller_autoreg_on() {
  load_stack
  grep -q "^${AUTOREG_KEY}=off$" components/controller/.env || return 0
  set_env components/controller/.env "$AUTOREG_KEY" on
  echo "▸ Включаем автоматическую регистрацию долей — пересоздаём контроллер..."
  docker compose up -d --no-deps --force-recreate coopback
  if ! stack_wait_for "API контроллера" 300 3 api_ready; then
    docker compose logs --tail 200 coopback
    exit 1
  fi
}

cmd_apitests() {
  ( controller_autoreg_on )
  api_tests_env
  cd components/api-tests
  # Набор отбирает папки: src/marketplace, src/edubridge, src/capital — свои
  # наборы, остальные папки — ядро.
  # Исключение — одной маской: CLI берёт у --exclude одно значение.
  local skip='rights,faults' sel=()
  case "$BLACKBOX_SUITE" in
    core) skip="$skip,marketplace,edubridge,capital" ;;
    marketplace | edubridge | capital) sel=("src/$BLACKBOX_SUITE/") ;;
  esac
  pnpm exec vitest run \
    --reporter=default --reporter=junit \
    --outputFile.junit="$OUT/junit-api.xml" \
    --exclude "src/{$skip}/**" \
    "${sel[@]}" \
    --passWithNoTests \
    ${BLACKBOX_API_TESTS:-}
}

# Сквозные тесты приложений каталога, которым нужна подключённая программа
# кооператива (Благорост), — папка e2e/programs/ репозитория приложения. На
# узле partner1 сценария двух кооперативов программ нет, поэтому эти тесты
# идут здесь, против ведущего кооператива voskhod: приложение стоит на нём по
# scripts/blackbox/core-apps.list (решение владельца 04.12.2026). Запросы — в
# шлюз оркестратора voskhod: он отдаёт и операции ядра, и операции приложений.
# Остальные файлы e2e/ копируются ради общих помощников приложения.
cmd_apps_programs() {
  suite_runs core || { suite_skip "тесты приложений с программами"; return 0; }
  api_tests_env
  local target=components/api-tests/src/apps d name
  rm -rf "$target"
  mkdir -p "$target"
  for d in "${CORE_APPS_DIR:-$ROOT/_core_apps}"/*/; do
    [ -d "$d" ] || continue
    name="$(basename "$d")"
    [ -d "$d/e2e/programs" ] || continue
    cp -r "$d/e2e" "$target/${name#app-}"
  done
  if [ -z "$(ls -A "$target")" ]; then
    echo "• тестов с программами кооператива нет"
    return 0
  fi
  cd components/api-tests
  # Фильтр набора — подстрока пути, не маска: 'src/apps/*/programs/' с
  # буквальной звёздочкой не находил ни одного файла (05.12.2026). Конфиг
  # набора приложений берёт только src/apps, подстрока /programs/ выбирает
  # папки программ.
  API_URL="$GATEWAY_URL" \
  BACKEND_URL="http://127.0.0.1:${API_PORT}" \
  COOPNAME=voskhod \
  APP_DB_CONTAINER="${COMPOSE_PROJECT_NAME:-blackbox}-postgres-1" \
  STUB_URL=http://stub:8090 \
    pnpm exec vitest run --config vitest.apps.config.ts \
      --reporter=default --reporter=junit \
      --outputFile.junit="$OUT/junit-apps-programs.xml" \
      /programs/ || rc=$?
  # Копии тестов приложений не остаются в наборе ядра: следующие фазы
  # запускают его без фильтра по папкам.
  rm -rf src/apps
  return "${rc:-0}"
}

# Отдельный набор «Карты кооператора» (src/cardcoop, ветка ci/blackbox-cardcoop)
# снят 03.12.2026 (487-41): операции карты обслуживает приложение каталога
# @voskhod/cardcoop, его проверки — в репозитории C9S/app-cardcoop.

# Коэффициент экономического участия — сквозной прогон первого числа (решение
# владельца 05.11.2026). Набор marketplace/period-cycle ждёт первое число:
# заказ, выдача, расчёт итога месяца участка, списание по ставкам, карточка
# заказа. На стенде в настоящем времени он пропускается, и путь целиком не
# проходил ни разу — так ошибка учёта дожила до аудита. Здесь время стенда
# сжимается отдельной фазой после сценарных наборов: они идут в настоящем
# времени, и крон первого числа не списывает их заказы раньше них самих. После
# набора время возвращается настоящим — отказы стенда и матрица прав от шкалы
# зависеть не должны. Фаза стоит до матрицы прав: та оставляет стенд
# непригодным для сценариев Стола заказов (поставщик теряет роль). Фаза идёт и
# в ночном прогоне — у него тот же workflow.
#
# Месяц стенда — KEU_MONTH_SECONDS (по умолчанию две минуты), сутки —
# KEU_DAY_SECONDS. Набор сам дожидается начала месяца, если до конца текущего
# осталось меньше, чем нужно на два заказа.
KEU_MONTH_SECONDS="${KEU_MONTH_SECONDS:-120}"
KEU_DAY_SECONDS="${KEU_DAY_SECONDS:-12}"
# Шаг фоновых обходов при сжатом времени, секунд: обходы просыпаются каждые 5 с
# (StandTicker), за месяц в две минуты проходит 24 обхода (C28-111, 09.12.2026).
KEU_PACE_SECONDS="${KEU_PACE_SECONDS:-5}"

# Шкала времени стенда: длины суток и месяца в окружении контроллера и его
# пересоздание. Пустые значения — настоящее время. Пятый аргумент — шаг фоновых
# обходов (STAND_WORKER_PACE_SECONDS); пусто — минута.
keu_stand_time() {
  local day="$1" month="$2" label="$3" saved_log="$4" pace="${5:-}"
  # Пересоздание контейнера стирает его журнал: сохраняем прожитое до него,
  # иначе по артефактам прогона не разобрать ни сценарные наборы, ни саму фазу.
  mkdir -p "$OUT/logs"
  docker compose logs --no-color --timestamps coopback > "$OUT/logs/$saved_log" 2>&1 || true
  set_env components/controller/.env STAND_DAY_SECONDS "$day"
  set_env components/controller/.env STAND_MONTH_SECONDS "$month"
  set_env components/controller/.env STAND_WORKER_PACE_SECONDS "$pace"
  echo "▸ ${label} — пересоздаём контроллер..."
  docker compose up -d --no-deps --force-recreate coopback
  if ! stack_wait_for "API контроллера" 300 3 api_ready; then
    docker compose logs --tail 200 coopback
    exit 1
  fi
  keu_apps_time "$day" "$month" "$pace" "$saved_log"
}

# Приложения каталога живут по той же шкале, что ядро: оркестратор передаёт
# её контейнеру приложения при запуске (STAND_* из корневого .env). Оркестратор
# пересоздаётся, контейнеры приложений снимаются — первый опрос после его
# перезапуска ставит их заново уже с новой шкалой. Без оркестратора — пропуск.
APPS_LABEL="coop.extension.package"
KEU_APP_NAMES=""

keu_apps_ready() {
  curl -sf -m 5 -o /dev/null "http://127.0.0.1:4000/health" || return 1
  local name
  for name in $KEU_APP_NAMES; do
    [ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" = "true" ] || return 1
  done
  # Шлюз пересобирает схему опросом: «Стол заказов» готов, когда его операции
  # видны в общей схеме шлюза.
  case " $KEU_APP_NAMES " in
    *marketplace*)
      curl -sf -m 10 -X POST -H 'Content-Type: application/json' \
        --data '{"query":"{ __type(name: \"Query\") { fields { name } } }"}' \
        "http://127.0.0.1:4000/v1/graphql" | grep -q '"marketplace' || return 1
      ;;
  esac
}

keu_apps_time() {
  local day="$1" month="$2" pace="$3" saved_log="$4"
  [ -n "$(docker compose ps -q orchestrator 2>/dev/null)" ] || return 0
  KEU_APP_NAMES="$(docker ps -a --filter "label=${APPS_LABEL}" --format '{{.Names}}' | tr '\n' ' ')"
  local name
  for name in $KEU_APP_NAMES; do
    docker logs --timestamps "$name" > "$OUT/logs/${name}-${saved_log}" 2>&1 || true
  done
  # Журнал шлюза до пересоздания: в нём причина отказов связи с частью схемы
  # («Часть сервиса временно недоступна») на предыдущих фазах.
  docker compose logs --no-color --timestamps orchestrator > "$OUT/logs/orchestrator-${saved_log}" 2>&1 || true
  set_env .env STAND_DAY_SECONDS "$day"
  set_env .env STAND_MONTH_SECONDS "$month"
  set_env .env STAND_WORKER_PACE_SECONDS "$pace"
  # docker compose подставляет ${STAND_*} сначала из окружения оболочки, а
  # stack_load_env уже выгрузил в него корневой .env на старте шага. Без
  # экспорта оркестратор получал шкалу начала шага при каждой смене: в
  # контрактных тестах «Стол заказов» обходил счётчики с шагом минута и списывал
  # строку раньше теста (blackbox 05.12.2026, marketplace-period и -invest).
  export STAND_DAY_SECONDS="$day" STAND_MONTH_SECONDS="$month" STAND_WORKER_PACE_SECONDS="$pace"
  echo "▸ Приложения каталога — та же шкала времени: пересоздаём оркестратор и приложения (${KEU_APP_NAMES:-нет})"
  docker compose up -d --no-deps --force-recreate orchestrator
  # shellcheck disable=SC2086
  [ -z "$KEU_APP_NAMES" ] || docker rm -f $KEU_APP_NAMES >/dev/null
  # timing: timeout — оркестратор ставит приложения заново первым опросом
  if ! stack_wait_for "приложения каталога" 120 5 keu_apps_ready; then
    docker compose logs --tail 200 orchestrator
    exit 1
  fi
}

cmd_keu() {
  suite_runs marketplace || { suite_skip "фаза keu (первое число на сжатом времени)"; return 0; }
  load_stack
  keu_stand_time "$KEU_DAY_SECONDS" "$KEU_MONTH_SECONDS" "Сжимаем время стенда (месяц ${KEU_MONTH_SECONDS} с)" coopback-before-keu.log "$KEU_PACE_SECONDS"
  api_tests_env
  export BLACKBOX_STAND_DAY_SECONDS="$KEU_DAY_SECONDS"
  export BLACKBOX_STAND_MONTH_SECONDS="$KEU_MONTH_SECONDS"
  local failed=0
  (
    cd components/api-tests
    # Возмещение паевых взносов инициаторов участка (99D-30) — тот же прогон первого числа.
    # Экономика участка (economy) ждёт списания обеспечительной части по
    # итогу периода (99D-33): в настоящем времени его не дождаться.
    # Выплату поставщику пакетом (payouts) заводит обход в начале следующих
    # суток стенда — в настоящем времени только после полуночи.
    # Срок хранения на участке выдачи (storage-refusal, 99D-39) — сутки от
    # объявления готовности: отказ оператора по сроку проверяется здесь.
    pnpm exec vitest run src/marketplace/period-cycle.test.ts src/marketplace/invest-cycle.test.ts src/marketplace/economy.test.ts src/marketplace/payouts.test.ts src/marketplace/storage-refusal.test.ts \
      --reporter=default --reporter=junit \
      --outputFile.junit="$OUT/junit-keu.xml"
  ) || failed=1
  # Контрактные тесты счётчиков списания (99D-33): итог участка и списание строки
  # пайщика после окончания периода стенда — та же сжатая шкала. Тесты сами
  # считают итог и списывают строку и сверяют кошельки до и после, поэтому
  # крон списания узла на это время молчит: шаг обходов — год. Иначе узел
  # списывает строку раньше теста, и проверять нечего.
  keu_stand_time "$KEU_DAY_SECONDS" "$KEU_MONTH_SECONDS" "Контрактные тесты — обходы узла остановлены" coopback-keu-api.log 31536000
  (
    CHAIN_ID="$(chain_id)"
    export CHAIN_ID
    export API_URL="http://127.0.0.1:${API_PORT}/v1/graphql"
  # Шлюз оркестратора voskhod: операции приложений каталога (two-coop-e2e.sh core-node).
  export GATEWAY_URL="http://127.0.0.1:4000/v1/graphql"
    export CHAIN_URL="http://127.0.0.1:${CHAIN_PORT}"
    export SERVER_SECRET="${SERVER_SECRET:-SECRET}"
    export TEST_EMAIL="${TEST_EMAIL:-ivanov@example.com}"
    cd components/boot
    pnpm exec vitest run src/tests/marketplace-period.test.ts src/tests/marketplace-invest.test.ts \
      --reporter=default --reporter=junit \
      --outputFile.junit="$OUT/junit-keu-boot.xml"
  ) || failed=1
  keu_stand_time "" "" "Возвращаем настоящее время стенда" coopback-keu.log
  return $failed
}

# Шкала времени стенда отдельной командой — для сюиты документации «экономика
# участка по итогу месяца» (ui marketplace-keu): итог месяца считает обход узла,
# в настоящем времени его не дождаться. `standtime compress` сжимает время
# теми же значениями, что фаза keu, `standtime real` возвращает настоящее.
cmd_standtime() {
  load_stack
  case "${1:-}" in
    compress) keu_stand_time "$KEU_DAY_SECONDS" "$KEU_MONTH_SECONDS" "Сжимаем время стенда (месяц ${KEU_MONTH_SECONDS} с)" coopback-before-standtime.log "$KEU_PACE_SECONDS" ;;
    real) keu_stand_time "" "" "Возвращаем настоящее время стенда" coopback-standtime.log ;;
    *) echo "использование: $0 standtime <compress|real>" >&2; exit 2 ;;
  esac
}

# Матрица прав по наборам (C28-111): права на операции Образования председатель
# и совет получают, когда сценарии Образования настроили программу, — эти
# операции сверяет набор edubridge, остальные — ядро. Расходы и платежи —
# ядро: файлы, на которых видны их права, загружают тесты ядра.
RIGHTS_EDUBRIDGE_PREFIXES='edubridge'

cmd_rights() {
  case "$BLACKBOX_SUITE" in
    all|core) ;;
    *) suite_skip "матрица прав"; return 0 ;;
  esac
  api_tests_env
  export RIGHTS_OUT="$OUT/rights"
  mkdir -p "$RIGHTS_OUT"
  cd components/api-tests
  pnpm exec vitest run src/rights \
    --reporter=default --reporter=junit \
    --outputFile.junit="$OUT/junit-rights.xml"
}

# Отказы стенда: наборы src/faults ставят сервисы стенда на паузу (чтение
# цепи) и смотрят, что узел показывает снаружи. Идут отдельной фазой после
# сценариев — пауза не должна попасть на чужой сценарий — и до матрицы прав:
# она зовёт мутации с чужими аргументами, после неё сценарии Стола заказов
# (а остановка цепи готовит выдачу заказа) уже не собрать.
cmd_faults() {
  suite_runs core || { suite_skip "отказы стенда"; return 0; }
  api_tests_env
  export BLACKBOX_FAULTS=1
  export BLACKBOX_ROOT="$ROOT"
  cd components/api-tests
  # Остановка цепи — отдельным запуском и последней: если цепь после неё не
  # поднимется, наборы с паузой чтения уже отработали.
  local failed=0
  pnpm exec vitest run src/faults \
    --exclude 'src/faults/chain-down.test.ts' \
    --reporter=default --reporter=junit \
    --outputFile.junit="$OUT/junit-faults.xml" || failed=1
  pnpm exec vitest run src/faults/chain-down.test.ts \
    --reporter=default --reporter=junit \
    --outputFile.junit="$OUT/junit-faults-chain.xml" || failed=1
  return $failed
}

# Журнал запросов к базе (pg_stat_statements, включён надстройкой компоуза).
#   dbcov start       — завести расширение, выписать таблицы, обнулить журнал;
#   dbcov snap <фаза> — сохранить журнал фазы в $OUT/dbcov/<фаза>.json и обнулить.
# Разбор — scripts/blackbox/db-coverage.mjs (сводка покрытия таблиц).
DBCOV_DBS_SQL="SELECT datname FROM pg_database WHERE NOT datistemplate AND datname NOT IN ('postgres','authentik_db')"

pg() { docker compose exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -tAq "$@"; }

cmd_dbcov() {
  load_stack
  mkdir -p "$OUT/dbcov"
  case "${1:-}" in
    start)
      pg -d voskhod -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements'
      local db first=1
      {
        echo '['
        for db in $(pg -d voskhod -c "$DBCOV_DBS_SQL"); do
          [ $first = 1 ] || echo ','
          first=0
          pg -d "$db" -c "SELECT coalesce(json_agg(json_build_object('db', current_database(), 'table', tablename)), '[]') FROM pg_tables WHERE schemaname = 'public'"
        done
        echo ']'
      } > "$OUT/dbcov/tables.json"
      pg -d voskhod -c 'SELECT pg_stat_statements_reset()' >/dev/null
      ;;
    snap)
      local phase="${2:?фаза}"
      pg -d voskhod -c "SELECT coalesce(json_agg(json_build_object('db', d.datname, 'query', s.query, 'calls', s.calls, 'rows', s.rows)), '[]')
        FROM pg_stat_statements s JOIN pg_database d ON d.oid = s.dbid
        WHERE d.datname IN ($DBCOV_DBS_SQL)" > "$OUT/dbcov/$phase.json"
      pg -d voskhod -c 'SELECT pg_stat_statements_reset()' >/dev/null
      ;;
    *) echo "dbcov: start | snap <фаза>" >&2; exit 2 ;;
  esac
}

cmd_collect() {
  load_stack
  mkdir -p "$OUT/logs"
  docker compose ps -a > "$OUT/logs/ps.txt" 2>&1 || true
  local svc
  for svc in node parser2 coopback postgres monoredis minio mailpit stub authentik-server authentik-worker desktop nginx; do
    docker compose logs --no-color --timestamps "$svc" > "$OUT/logs/$svc.log" 2>&1 || true
  done
  docker stats --no-stream > "$OUT/logs/stats.txt" 2>&1 || true
}

# Таблица времени шагов текущей задачи из API GitHub — общая для обеих сводок.
# Задача — по имени раннера: в матрице наборов (C28-111) первая задача прогона —
# выбор наборов, а не эта.
summary_phases() {
  echo "## $1"
  echo
  if [ -n "${GITHUB_RUN_ID:-}" ] && command -v gh >/dev/null; then
    gh api "repos/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT:-1}/jobs" \
      --jq '[.jobs[] | select(.runner_name == $ENV.RUNNER_NAME)][0] // .jobs[0] | .steps[] | select(.started_at and .completed_at) | [.name, .conclusion, .started_at, .completed_at] | @tsv' \
      | python3 -c '
import sys, datetime as d
p = lambda s: d.datetime.fromisoformat(s.replace("Z", "+00:00"))
print("| фаза | итог | время |")
print("|---|---|---|")
for line in sys.stdin:
    name, concl, a, b = line.rstrip("\n").split("\t")
    s = int((p(b) - p(a)).total_seconds())
    print(f"| {name} | {concl} | {s // 60} мин {s % 60} с |")
' || echo "_время фаз недоступно_"
  fi
  echo
}

# Сводка в Job Summary: время фаз из API GitHub и итог тестов из JUnit.
cmd_summary() {
  local summary="${GITHUB_STEP_SUMMARY:-$OUT/summary.md}"
  {
    if [ "${SEED_OUTCOME:-}" = "failure" ]; then
      echo "> ⚠️ **Засев Стола заказов упал.** Шаг помечен зелёным (continue-on-error),"
      echo "> но наборы маркетплейса шли на неполном стенде — их падения сначала смотреть"
      echo "> в логе шага «Стенд — засев Стола заказов»."
      echo
    fi
    summary_phases "Black-box: время фаз"
    echo "## Black-box: тесты"
    echo
    local junit found=0
    for junit in "$OUT/junit.xml" "$OUT/junit-api.xml" "$OUT/junit-rights.xml" "$OUT/junit-faults.xml" "$OUT/junit-faults-chain.xml" "$OUT/junit-keu.xml" "$OUT/junit-keu-boot.xml"; do
      # Пустой отчёт — набор не нашёл файлов или упал до старта.
      [ -s "$junit" ] || continue
      found=1
      python3 - "$junit" <<'PY'
import os, sys, xml.etree.ElementTree as ET
titles = {"junit.xml": "boot (components/boot/src/tests)", "junit-api.xml": "api-tests (components/api-tests)", "junit-rights.xml": "матрица прав", "junit-keu.xml": "коэффициент экономического участия: прогон первого числа на сжатом времени", "junit-keu-boot.xml": "коэффициент экономического участия: счётчики списания в цепи (boot) на сжатом времени","junit-faults.xml": "отказы стенда: пауза чтения цепи", "junit-faults-chain.xml": "отказы стенда: остановка цепи"}
root = ET.parse(sys.argv[1]).getroot()
suites = [root] if root.tag == "testsuite" else list(root.iter("testsuite"))
total = failed = skipped = 0
fails = []
for s in suites:
    for c in s.iter("testcase"):
        total += 1
        if c.find("skipped") is not None:
            skipped += 1
        elif c.find("failure") is not None or c.find("error") is not None:
            failed += 1
            fails.append(f"{c.get('classname')} › {c.get('name')}")
print(f"**{titles.get(os.path.basename(sys.argv[1]), sys.argv[1])}:** всего {total}, прошло {total - failed - skipped}, упало {failed}, пропущено {skipped}.")
if fails:
    print()
    for f in fails[:60]:
        print(f"- {f}")
print()
PY
    [ $? -eq 0 ] || echo "_отчёт $(basename "$junit") не разобран_"
    done
    [ $found = 1 ] || echo "_отчётов JUnit нет — до тестов прогон не дошёл_"
    echo
    if [ -f "$OUT/rights/summary.md" ]; then
      cat "$OUT/rights/summary.md"
      echo
    fi
    if [ -d "$OUT/dbcov" ]; then
      node scripts/blackbox/db-coverage.mjs "$OUT" || echo "_разбор журнала запросов упал_"
    fi
  } >> "$summary"
}

# ── Визуальные сценарии docs-harness (workflow ui-docs.yaml) ──────────────────
#
# Рабочий стол на стенде CI — собранный SSR-сервер (`quasar build --mode ssr`
# делает общий шаг `pnpm lerna run build`) в контейнере desktop за nginx
# стенда, как у кооперативов: сессия пайщика живёт в cookie бэкенда, и если
# стол и бэкенд на разных портах, браузер cookie не отдаёт — после входа каждый
# переход снова просит войти (так упал первый прогон 12.10.2026). Адреса
# клиента в .env стола относительные (/backend, /api), шлюз — nginx dev.conf.
# Стенд открывается по localhost: на 127.0.0.1 шлюз отвечает переадресацией.
DESKTOP_PORT=2999
NGINX_PORT=8088
DESKTOP_URL="http://localhost:${NGINX_PORT}"
HARNESS_DIR=components/docs-harness

desktop_ready() {
  curl -sf -o /dev/null --max-time 5 "${DESKTOP_URL}/"
}

cmd_desktop() {
  load_stack
  local env_file=components/desktop/.env
  cp components/desktop/.env-example "$env_file"
  set_env "$env_file" NODE_ENV production
  set_env "$env_file" CHAIN_ID "$(chain_id)"
  # Секрет сервера — тот же, что у контроллера: SSR спрашивает у него стол пайщика по cookie.
  set_env "$env_file" SERVER_SECRET "$(grep -E '^SERVER_SECRET=' components/controller/.env | cut -d= -f2-)"
  # Ключ Яндекс.Карт — из секрета workflow (ui-docs): без него карты пунктов
  # выдачи на кадрах пишут «Карта недоступна». Пустой ключ не пишем.
  if [ -n "${YANDEX_MAPS_API_KEY:-}" ]; then
    set_env "$env_file" YANDEX_MAPS_API_KEY "$YANDEX_MAPS_API_KEY"
  fi

  if [ ! -f components/desktop/dist/ssr/index.js ]; then
    echo "▸ dist/ssr нет — собираем рабочий стол..."
    pnpm --filter @coopenomics/desktop build
  fi

  echo "▸ Запускаем рабочий стол и шлюз стенда (${DESKTOP_URL})..."
  docker compose up -d desktop
  docker compose up -d nginx
  if ! stack_wait_for "рабочий стол за шлюзом" 240 3 desktop_ready; then
    docker compose logs --tail 100 desktop nginx
    exit 1
  fi
  echo "  ✓ рабочий стол отвечает на ${DESKTOP_URL}"
}

# Браузер Playwright — отдельной фазой, чтобы время установки было видно в сводке.
cmd_browser() {
  cd "$HARNESS_DIR"
  pnpm exec playwright install --with-deps chromium
}

# Окружение сценариев: адрес стола, режим роутера и кооператив. Сценарии читают
# порты из корневого .env (их пишет фаза env), BASE_URL задаём явно.
ui_env() {
  load_stack
  export BASE_URL="$DESKTOP_URL"
  export ROUTER_MODE="${ROUTER_MODE:-hash}"
  export COOPNAME=voskhod
  export CI=true
  # Шлюз оркестратора voskhod: засев приложений читает их операции через него.
  export GATEWAY_URL="http://127.0.0.1:4000/v1/graphql"
  # Базы приложений voskhod — в PostgreSQL стенда (в сети приложений apps-db).
  export APP_DB_CONTAINER="${COMPOSE_PROJECT_NAME:-blackbox}-postgres-1"
}

# Сценарии интерфейса приложений каталога лежат в их репозиториях
# (docs-harness/: scenarios/, suite.json, seed/index.ts). Клоны приложений —
# $CORE_APPS_DIR (.github/actions/core-apps); сюита — scripts/blackbox/ui-apps.list.
ui_copy_app() {
  local app="$1" repo dir
  repo="$(awk -v a="$app" '$1==a { print $2 }' "$ROOT/scripts/blackbox/ui-apps.list")"
  [ -n "$repo" ] || return 1
  dir="${CORE_APPS_DIR:-$ROOT/_core_apps}/$repo/docs-harness"
  [ -f "$dir/suite.json" ] || { echo "✗ нет $dir/suite.json — у $repo нет сценариев интерфейса" >&2; exit 2; }
  rm -rf "$ROOT/$HARNESS_DIR/scenarios/$app"
  mkdir -p "$ROOT/$HARNESS_DIR/scenarios/$app"
  cp -R "$dir/scenarios/." "$ROOT/$HARNESS_DIR/scenarios/$app/"
  cp "$dir/suite.json" "$ROOT/$HARNESS_DIR/scenarios/$app/suite.json"
  if [ -f "$dir/seed/index.ts" ]; then
    rm -rf "$ROOT/components/api-tests/src/seed/$app"
    mkdir -p "$ROOT/components/api-tests/src/seed/$app"
    cp -R "$dir/seed/." "$ROOT/components/api-tests/src/seed/$app/"
  fi
  echo "▸ сценарии $repo → $HARNESS_DIR/scenarios/$app"
}

# Сюита приложения. Раннер сам заводит пайщиков-фикстуры и гоняет фазы
# подготовки, заявленные сценариями (meta.prepare), поэтому фаза seed
# стенду документации не нужна: группа L0 Стола заказов снимает подключение
# ЦПП на девственном стенде, а засев сделал бы его «уже подключённым».
cmd_ui() {
  local app="${1:?приложение: marketplace | blagorost | edubridge | ku | cashier | сюита из ui-apps.list}"
  local only_arg=""
  [ -n "${ONLY:-}" ] && only_arg="--only=${ONLY}"
  ui_env
  if ui_copy_app "$app"; then
    cd "$HARNESS_DIR"
    node bin/run-app-all.mjs "$app" ${only_arg:+"$only_arg"}
    return
  fi
  cd "$HARNESS_DIR"
  case "$app" in
    marketplace) node bin/run-marketplace-all.mjs ${only_arg:+"$only_arg"} ;;
    # Экономика участка по итогу месяца: стенд с засевом и сжатым временем.
    marketplace-keu) node bin/run-marketplace-keu-all.mjs ${only_arg:+"$only_arg"} ;;
    edubridge) node bin/run-edubridge-all.mjs ${only_arg:+"$only_arg"} ;;
    soviet) node bin/run-soviet-all.mjs ${only_arg:+"$only_arg"} ;;
    chairman) node bin/run-chairman-all.mjs ${only_arg:+"$only_arg"} ;;
    expenses) node bin/run-expenses-all.mjs ${only_arg:+"$only_arg"} ;;
    cashier) node bin/run-cashier-all.mjs ${only_arg:+"$only_arg"} ;;
    reports) node bin/run-reports-all.mjs ${only_arg:+"$only_arg"} ;;
    participant) node bin/run-participant-all.mjs ${only_arg:+"$only_arg"} ;;
    auth) node bin/run-auth-all.mjs ${only_arg:+"$only_arg"} ;;
    federation) node bin/run-federation-all.mjs ${only_arg:+"$only_arg"} ;;
    blagorost) node bin/run-blagorost-all.mjs --group=pre ${only_arg:+"$only_arg"} ;;
    # Вторая половина Благороста (голосование и результат) меняет состояние
    # компонента безвозвратно — на стенде CI идёт отдельным чистым прогоном.
    blagorost-voting) node bin/run-blagorost-all.mjs --group=voting ${only_arg:+"$only_arg"} ;;
    *) echo "✗ неизвестное приложение «$app»" >&2; exit 2 ;;
  esac
}

# Сравнение свежих кадров с кадрами в components/docs — список для вычитки.
cmd_uidiff() {
  local app="${1:?приложение}" base
  case "$app" in
    *-keu) base="${app%-keu}" ;;
    *-voting) base="${app%-voting}" ;;
    *) base="$app" ;;
  esac
  cd "$HARNESS_DIR"
  # Сюита-часть файла пишет в shots/<базовое приложение> (marketplace-keu,
  # blagorost-voting). Отчёт попадёт в Job Summary через cmd_uisummary.
  node bin/diff-shots.mjs --app="$base"
}

cmd_uisummary() {
  local app="${1:?приложение}"
  local summary="${GITHUB_STEP_SUMMARY:-$OUT/summary.md}"
  {
    summary_phases "Документация ${app}: время фаз"
    local suite="$HARNESS_DIR/shots/_suite/summary.json"
    if [ -s "$suite" ]; then
      python3 - "$suite" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
print(f"## Сценарии: зелёных {d['passed']}, красных {d['failed']}")
print()
print("| сценарий | итог | время | причина |")
print("|---|---|---|---|")
for r in d["results"]:
    mark = "✅" if r["status"] == "passed" else "❌"
    reason = (r.get("reason") or "").replace("|", "¦")[:160]
    print(f"| {r['scenario']} | {mark} | {r.get('durationSec', 0)} с | {reason} |")
print()
PY
    else
      echo "_сводки сюиты нет — до сценариев прогон не дошёл_"
      echo
    fi
    local diff="$HARNESS_DIR/shots/_suite/diff.md"
    [ -s "$diff" ] && cat "$diff"
  } >> "$summary"
}

case "${1:-}" in
  env) cmd_env ;;
  image) cmd_image ;;
  infra) cmd_infra ;;
  boot) cmd_boot ;;
  app) cmd_app ;;
  seed) cmd_seed ;;
  tests) cmd_tests ;;
  apitests) cmd_apitests ;;
  apps-programs) cmd_apps_programs ;;
  rights) cmd_rights ;;
  faults) cmd_faults ;;
  keu) cmd_keu ;;
  standtime) cmd_standtime "${2:-}" ;;
  dbcov) shift; cmd_dbcov "$@" ;;
  collect) cmd_collect ;;
  summary) cmd_summary ;;
  desktop) cmd_desktop ;;
  browser) cmd_browser ;;
  ui) shift; cmd_ui "$@" ;;
  uidiff) shift; cmd_uidiff "$@" ;;
  uisummary) shift; cmd_uisummary "$@" ;;
  *) echo "использование: $0 <env|image|infra|boot|app|seed|tests|apitests|rights|faults|keu|standtime|dbcov|collect|summary|desktop|browser|ui|uidiff|uisummary>" >&2; exit 2 ;;
esac
