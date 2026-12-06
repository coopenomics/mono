#!/usr/bin/env bash
# Сквозной прогон приложения каталога на связке двух кооперативов в CI
# (487-34, задание two-coop в .github/workflows/billing-e2e.yaml).
#
# Ведущий кооператив voskhod поднимает scripts/blackbox/stack.sh (цепь,
# контроллер-хаб биллинга). Этот скрипт достраивает остальное и гоняет тест
# components/boot/src/tests/catalog-apps-two-coop.test.ts: подписка partner1 на
# приложение у провайдера → строка общего счёта → оплата хабом → установка на
# узле partner1 → отмена → снятие.
#
#   catalog   каталог приложений из $CATALOG_DIR: базы, Nexus, catalog-delivery,
#             catalog-operator (оверлей two-coop/catalog.overlay.yml — сеть
#             ведущего и порты хоста)
#   master    узел ведущего voskhod подключается к каталогу: адреса доставки и
#             оператора каталога в .env контроллера, перезапуск контроллера.
#             Узел публикует ключ входа voskhod@catalog (catalog-key.test.ts)
#   fixture   демо-приложение @voskhod/demoapp: архив в Nexus, пакет, активный
#             выпуск, цена плана default. Путь издателя (подпись, модерация)
#             сценарий не проверяет — пакет кладётся фикстурой
#   exampleapp приложение @voskhod/exampleapp путём издателя: стол разработчика
#             узла voskhod выдаёт ключ издателя, scripts/catalog-release.sh
#             набора издателя кладёт образ бэкенда и пакет в каталог, издатель
#             назначает цену, модератор одобряет выпуск. На нём тест прав ядра
#   permission разрешение voskhod@provider в цепи — им провайдер подписывает
#             канал оператора каталога; до провайдера
#   provider  провайдер (billing-e2e.sh provider) с каналом каталога и
#             собственной установкой partner1 (SELF_HOSTED_COOPS)
#   slave     узел partner1 — копия рабочей папки в $SLAVE_DIR (исходники из git,
#             node_modules и сборки — жёсткими ссылками), свой .env с другими
#             портами, components/boot/scripts/two_coop_slave.sh
#   test      сценарий полного пути
#   apps      приложения каталога из своих репозиториев (scripts/blackbox/two-coop/
#             apps.list, клоны в _apps): сборка фронта, выпуск путём издателя,
#             подписка и согласие на права partner1, установка
#   apps-test сквозные тесты приложений — папка e2e/ репозитория приложения —
#             против шлюза partner1 (components/api-tests/vitest.apps.config.ts)
#   collect / summary — логи и сводка
#
# Секретов прогон не требует: стенд одноразовый, ключи генерируются на месте.
# Использование: scripts/blackbox/two-coop-e2e.sh <catalog|master|nexus|fixture|exampleapp|provider|permission|slave|test|apps|apps-test|core-node|core-publish|core-install|collect|summary>

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="${BLACKBOX_OUT:-$ROOT/.blackbox}"
mkdir -p "$OUT"
cd "$ROOT"

# shellcheck source=lib-env.sh
source "$ROOT/scripts/blackbox/lib-env.sh"
CATALOG_DIR="${CATALOG_DIR:-$ROOT/_catalog}"
APPS_DIR="${APPS_DIR:-$ROOT/_apps}"
# Образец @voskhod/exampleapp собирается из шаблона app-kit этого чекаута
# (`app-kit example`): тест выпуска проверяет шаблон, который получит
# издатель. Копию образца в репозитории каталога тест не берёт (04.12.2026).
EXAMPLE_DIR="${EXAMPLE_DIR:-$ROOT/_exampleapp}"
example_dir() {
  [ -f "$EXAMPLE_DIR/package.json" ] || node "$ROOT/components/app-kit/bin/app-kit.mjs" example "$EXAMPLE_DIR" >&2
  echo "$EXAMPLE_DIR"
}
PROVIDER_DIR="${PROVIDER_DIR:-$ROOT/_provider}"
SLAVE_DIR="${SLAVE_DIR:-$(dirname "$ROOT")/two-coop-slave}"
CTL_ENV=components/controller/.env
CHAIN_PORT=8888
API_PORT=2998
PROVIDER_PORT=3005
OPERATOR_PORT=3002
NEXUS_PORT=8081
NEXUS_PASSWORD=a-very-strong-password-1234 # дефолт compose каталога (NEXUS_ADMIN_PASSWORD)
NEXUS_REPO=npm-hosted
ADMIN_API_KEY=dev-fixture-admin-api-key-DO-NOT-USE-IN-PROD-12345 # дефолт compose каталога
BEARER=billing-e2e-provider-bearer # тот же, что в billing-e2e.sh
PERIOD_MINUTES="${PERIOD_MINUTES:-30}" # см. billing-e2e.sh
MASTER_NETWORK="${COMPOSE_PROJECT_NAME:-blackbox}_default"
SLAVE_ORCH_PORT=4001
PACKAGE=@voskhod/demoapp
# Файл с ключом провайдера: им подписан канал оператора, его открытая часть —
# разрешение voskhod@provider.
PROVIDER_KEY_FILE="$OUT/.catalog-provider-key"

server_secret() { sed -n 's/^SERVER_SECRET=//p' "$ROOT/$CTL_ENV" | tail -1; }

chain_id() {
  curl -sf "http://127.0.0.1:${CHAIN_PORT}/v1/chain/get_info" \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["chain_id"])'
}

wait_for() {
  local label="$1" total="$2" pause="$3"
  shift 3
  local deadline=$(( $(date +%s) + total ))
  until "$@" >/dev/null 2>&1; do
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "✗ не дождались: $label за ${total} с" >&2
      return 1
    fi
    sleep "$pause"
  done
  echo "✓ $label"
}

catalog_compose() {
  (cd "$CATALOG_DIR" && docker compose -p apps-catalog \
    -f docker-compose.yml -f "$ROOT/scripts/blackbox/two-coop/catalog.overlay.yml" \
    --env-file .env.two-coop "$@")
}

# ── каталог ──────────────────────────────────────────────────────────────────
cmd_catalog() {
  if [ ! -f "$CATALOG_DIR/docker-compose.yml" ]; then
    echo "✗ нет кода каталога в $CATALOG_DIR" >&2
    exit 1
  fi
  # Пара ключей JWT каталога — на прогон (Ed25519, общего секрета нет).
  local keys
  keys="$(node -e '
    const k = require("node:crypto").generateKeyPairSync("ed25519");
    console.log(k.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"));
    console.log(k.publicKey.export({ format: "der", type: "spki" }).toString("base64"));
  ')"
  cat > "$CATALOG_DIR/.env.two-coop" <<EOF
MASTER_NETWORK=${MASTER_NETWORK}
CATALOG_JWT_PRIVATE_KEY=$(echo "$keys" | sed -n 1p)
CATALOG_JWT_PUBLIC_KEY=$(echo "$keys" | sed -n 2p)
CATALOG_OPERATOR_ACCOUNT=voskhod
CATALOG_OPERATOR_CHAIN_RPC_URL=http://node:8888
CATALOG_OPERATOR_CHAIN_ID=$(chain_id)
ADMIN_API_KEY=${ADMIN_API_KEY}
NEXUS_ADMIN_PASSWORD=${NEXUS_PASSWORD}
NEXUS_NPM_REPO=${NEXUS_REPO}
# Оператор каталога заводит издателю пользователя Nexus с этим паролем
# (выпуск exampleapp путём издателя).
NEXUS_PUBLISHER_PASSWORD=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(18).toString("base64url"))')
EOF
  catalog_compose up -d --build postgres redis nexus migrate catalog-delivery catalog-operator
  wait_for "catalog-delivery" 600 5 curl -sf "http://127.0.0.1:3001/health"
  wait_for "catalog-operator" 600 5 curl -sf "http://127.0.0.1:${OPERATOR_PORT}/health"
}

# ── узел ведущего в каталоге ────────────────────────────────────────────────
master_graphql_up() {
  curl -sf -m 5 -H 'content-type: application/json' \
    -d '{"query":"{ getSystemInfo { coopname } }"}' \
    "http://127.0.0.1:${API_PORT}/v1/graphql" | grep -q voskhod
}
cmd_master() {
  set_env "$CTL_ENV" APPS_CATALOG_DELIVERY_URL "http://apps-catalog-delivery:3001"
  set_env "$CTL_ENV" APPS_CATALOG_OPERATOR_URL "http://apps-catalog-operator:${OPERATOR_PORT}"
  set_env "$CTL_ENV" APPS_CATALOG_OPERATOR_API_KEY "$ADMIN_API_KEY"
  # env_file перечитывается только пересозданием контейнера.
  docker compose up -d --force-recreate --no-deps coopback
  # timing: timeout — контроллер стенда стартует минуты
  wait_for "контроллер voskhod с каталогом" 600 5 master_graphql_up
}
nexus_up() { curl -sf "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/status/writable"; }

# ── фикстура демо-приложения ────────────────────────────────────────────────
# Склад Nexus: пароль администратора, npm-hosted, docker-hosted с входом по
# токену Docker, соглашение Community Edition. Без него каталог принимает
# docker push по ключу издателя, а склад отвечает 401 на каждую загрузку слоя:
# основной стенд Blackbox (действие core-apps) поднимал каталог без фикстуры,
# и выпуск «Робота совета» падал «image FAILED: unauthorized» (03.12.2026,
# запуск CI 47151401626). Шаг идемпотентен: fixture зовёт его же.
cmd_nexus() {
  # Nexus стартует минуты: пароль администратора при первом старте лежит в файле.
  wait_for "Nexus принимает запись" 900 10 nexus_up
  if ! curl -sf -o /dev/null -u "admin:${NEXUS_PASSWORD}" "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/repositories"; then
    local initial
    initial="$(docker exec apps-catalog-nexus cat /nexus-data/admin.password)"
    curl -sf -u "admin:${initial}" -X PUT -H 'Content-Type: text/plain' --data "$NEXUS_PASSWORD" \
      "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/security/users/admin/change-password"
  fi
  if ! curl -sf -o /dev/null -u "admin:${NEXUS_PASSWORD}" "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/repositories/${NEXUS_REPO}"; then
    curl -sf -u "admin:${NEXUS_PASSWORD}" -X POST -H 'Content-Type: application/json' \
      "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/repositories/npm/hosted" \
      -d "{\"name\":\"${NEXUS_REPO}\",\"online\":true,\"storage\":{\"blobStoreName\":\"default\",\"strictContentTypeValidation\":true,\"writePolicy\":\"ALLOW\"}}"
  fi
  echo "✓ Nexus: репозиторий ${NEXUS_REPO}"
  # Склад образов бэкендов приложений: каталог отдаёт и принимает образы
  # путём /repository/docker-hosted/v2 (как playbooks apps-catalog/nexus-setup).
  if ! curl -sf -o /dev/null -u "admin:${NEXUS_PASSWORD}" "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/repositories/docker-hosted"; then
    curl -sf -u "admin:${NEXUS_PASSWORD}" -X POST -H 'Content-Type: application/json' \
      "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/repositories/docker/hosted" \
      -d '{"name":"docker-hosted","online":true,"storage":{"blobStoreName":"default","strictContentTypeValidation":true,"writePolicy":"ALLOW"},"docker":{"v1Enabled":false,"forceBasicAuth":true,"httpPort":8083}}'
  fi
  curl -sf -u "admin:${NEXUS_PASSWORD}" -X PUT -H 'Content-Type: application/json' \
    "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/security/realms/active" \
    -d '["NexusAuthenticatingRealm","DockerToken"]'
  echo "✓ Nexus: склад образов docker-hosted, вход по токену Docker"
  # Community Edition с 3.77 не пускает запись, пока не принято соглашение:
  # без этого и загрузка архива, и npm publish отвечают 403.
  local eula
  eula="$(curl -sf -u "admin:${NEXUS_PASSWORD}" "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/system/eula" || true)"
  if [ -n "$eula" ] && echo "$eula" | grep -q '"accepted" *: *false'; then
    echo "$eula" | python3 -c 'import json,sys; d=json.load(sys.stdin); d["accepted"]=True; print(json.dumps(d))' \
      | curl -sf -u "admin:${NEXUS_PASSWORD}" -X POST -H 'Content-Type: application/json' --data @- \
        "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/system/eula"
    echo "✓ Nexus: соглашение Community Edition принято"
  fi
}

cmd_fixture() {
  cmd_nexus

  local app="$CATALOG_DIR/examples/demo-app" version tgz
  version="$(node -p "require('$app/package.json').version")"
  # Архив — npm pack, загрузка — REST API компонентов Nexus с паролем
  # администратора: npm publish по базовой авторизации Nexus отвергает (403).
  tgz="$(cd "$app" && npm pack --silent --pack-destination "$OUT")"
  if ! curl -sf -o /dev/null -u "admin:${NEXUS_PASSWORD}" \
      "http://127.0.0.1:${NEXUS_PORT}/repository/${NEXUS_REPO}/${PACKAGE}"; then
    local code
    code="$(curl -sS -o "$OUT/nexus-upload.txt" -w '%{http_code}' -u "admin:${NEXUS_PASSWORD}" -X POST \
      -F "npm.asset=@${OUT}/${tgz};type=application/x-compressed" \
      "http://127.0.0.1:${NEXUS_PORT}/service/rest/v1/components?repository=${NEXUS_REPO}")"
    if [ "${code:0:1}" != "2" ]; then
      echo "✗ загрузка архива в Nexus: HTTP $code" >&2
      cat "$OUT/nexus-upload.txt" >&2
      exit 1
    fi
  fi
  wait_for "${PACKAGE} в репозитории Nexus" 60 3 \
    curl -sf -o /dev/null -u "admin:${NEXUS_PASSWORD}" "http://127.0.0.1:${NEXUS_PORT}/repository/${NEXUS_REPO}/${PACKAGE}"
  echo "✓ ${PACKAGE}@${version} в Nexus"

  local subnet
  subnet="$(chain_id)"
  docker exec -i apps-catalog-postgres psql -v ON_ERROR_STOP=1 -q -U catalog_app -d catalog_operator <<SQL
INSERT INTO packages (package_id, owner_username, compatible_subnets)
VALUES ('${PACKAGE}', 'voskhod', ARRAY['${subnet}'])
ON CONFLICT (package_id) DO UPDATE SET compatible_subnets = EXCLUDED.compatible_subnets;
INSERT INTO releases (package_id, version, status, scope, moderated_by, published_at, updated_at)
VALUES ('${PACKAGE}', '${version}', 'ACTIVE', '{"type":"all"}', 'moderator', now(), now())
ON CONFLICT (package_id, version) DO UPDATE SET status = 'ACTIVE', scope = '{"type":"all"}';
SQL
  # Цена плана default: 0.5 RUB в час — 360 ₽ за месяц стенда, пробный срок
  # 2 дня стенда (2 минуты): тест проходит пробный срок, его конец и
  # одноразовость. Каталог v5 принимает только полное имя пакета.
  curl -sf -X POST "http://127.0.0.1:${OPERATOR_PORT}/v1/admin/pricing" \
    -H "Authorization: Bearer ${ADMIN_API_KEY}" -H 'Content-Type: application/json' \
    -d "{\"package_id\":\"${PACKAGE}\",\"plan\":\"default\",\"hourly_rate\":\"0.5000 RUB\",\"trial_days\":2}"
  echo
  wait_for "install.js демо-приложения отдаётся" 120 5 \
    curl -sf -o /dev/null -H "Authorization: Bearer ${ADMIN_API_KEY}" \
      "http://127.0.0.1:${OPERATOR_PORT}/v1/public/packages/voskhod/demoapp/install.js"
}

# ── приложение с правами ядра путём издателя ────────────────────────────────
cmd_exampleapp() {
  (cd components/boot && \
    API_URL="http://127.0.0.1:${API_PORT}/v1/graphql" \
    CHAIN_URL="http://127.0.0.1:${CHAIN_PORT}" \
    CATALOG_URL="http://127.0.0.1:3001" \
    PACKAGE_DIR="$(example_dir)" \
    CHAIN_ID="$(chain_id)" \
    pnpm exec esno src/two-coop/publish-exampleapp.ts)
}
# ── провайдер ────────────────────────────────────────────────────────────────
provider_key() {
  if [ ! -s "$PROVIDER_KEY_FILE" ]; then
    (cd "$ROOT/components/boot" && node -e "require('eosjs-ecc').randomKey().then(k => process.stdout.write(k))") > "$PROVIDER_KEY_FILE"
  fi
  cat "$PROVIDER_KEY_FILE"
}

# Разрешение — до старта провайдера: провайдер сразу запрашивает у каталога
# перечень пакетов, и без разрешения каталог отвечает «cooperative not registered».
cmd_provider() {
  PROVIDER_EXTRA_ENV="$(cat <<EOF
SELF_HOSTED_COOPS=partner1
SUBSCRIPTION_POLICY_GRACE_PERIOD_DAYS=2
CATALOG_OPERATOR_URL=http://apps-catalog-operator:3002
CATALOG_OPERATOR_ACCOUNT=voskhod
CATALOG_PROVIDER_KEY=$(provider_key)
EOF
)" bash scripts/blackbox/billing-e2e.sh provider
}

cmd_permission() {
  local key
  key="$(provider_key)"
  (cd components/boot && CATALOG_PROVIDER_KEY="$key" pnpm exec esno src/two-coop/provider-permission.ts)
}

# ── ведомый узел partner1 ───────────────────────────────────────────────────
# Второй чекаут: исходники — из git (настоящие файлы, их правят скрипты стенда),
# node_modules, сборки пакетов и секреты CoopID — жёсткими ссылками на ведущего:
# мгновенно и без места на диске. Файлы, которые стенд переписывает, —
# отдельные копии.
make_slave_dir() {
  rm -rf "$SLAVE_DIR"
  mkdir -p "$SLAVE_DIR"
  git ls-files -z | (cd "$ROOT" && cpio -0pdm --quiet "$SLAVE_DIR")
  local d
  while IFS= read -r d; do
    mkdir -p "$SLAVE_DIR/$(dirname "$d")"
    cp -al "$ROOT/$d" "$SLAVE_DIR/$d"
  done < <(find . -maxdepth 3 \( -name node_modules -o -name dist \) -type d -not -path './.git/*' -not -path './_*' -prune -printf '%P\n')
  cp -a infra/coopid/secrets "$SLAVE_DIR/infra/coopid/" 2>/dev/null || true
  # Ключ заверения у каждого кооператива свой. С копией ключа ведущего узел
  # partner1 подписывал документы сети карт ключом voskhod, а в цепи у
  # partner1@cert стоял другой ключ: сеть отвергла бы такую подпись, набор
  # cardcoop (cc.att.happy.02) это и показал. Узел сам публикует свой ключ на старте.
  if [ -d "$SLAVE_DIR/infra/coopid/secrets" ]; then
    rm -f "$SLAVE_DIR/infra/coopid/secrets/coop_cert_key"
    openssl ecparam -genkey -name secp256k1 -noout > "$SLAVE_DIR/infra/coopid/secrets/coop_cert_key"
    chmod a+r "$SLAVE_DIR/infra/coopid/secrets/coop_cert_key"
  fi
  cp "$CTL_ENV" "$SLAVE_DIR/$CTL_ENV"
  # Свой публичный адрес /backend узла: по нему приложения строят ссылки
  # наружу (обратные адреса сети карт, лента календаря). Копия окружения
  # ведущего указывала бы на ядро ведущего. Хост — localhost: nginx узла
  # переадресует 127.0.0.1 на localhost (см. cmd_apps_test), и адрес возврата
  # входа по карте обязан совпасть с тем, по которому наборы ходят на узел.
  sed -i '/^BACKEND_URL=/d' "$SLAVE_DIR/$CTL_ENV"
  echo "BACKEND_URL=http://localhost:8109/backend" >> "$SLAVE_DIR/$CTL_ENV"
  cp components/boot/.env "$SLAVE_DIR/components/boot/.env"
  # Рабочий стол ведомому не нужен, но компоуз читает env_file всех сервисов.
  cp components/desktop/.env-example "$SLAVE_DIR/components/desktop/.env"
  # Свой проект компоуза и свои порты хоста: ведущий уже занял стандартные.
  sed -e 's/^COMPOSE_PROJECT_NAME=.*/COMPOSE_PROJECT_NAME=slave/' \
      -e '/^\(NODE_HTTP_PORT\|COOPBACK_HOST_PORT\|POSTGRES_PORT\|DESKTOP_HOST_PORT\|NGINX_HOST_PORT\|API_URL\)=/d' \
      .env > "$SLAVE_DIR/.env"
  cat >> "$SLAVE_DIR/.env" <<EOF
NODE_HTTP_PORT=18888
NODE_P2P_PORT=19876
NODE_HISTORY_PORT=18070
COOPBACK_HOST_PORT=3998
POSTGRES_PORT=5533
PG_HOST_PORT=5533
MONGO_HOST_PORT=27018
REDIS_HOST_PORT=6380
MINIO_HOST_PORT=9100
MINIO_CONSOLE_HOST_PORT=9101
AUTHENTIK_HOST_PORT=9018
DESKTOP_HOST_PORT=3999
ORCHESTRATOR_HOST_PORT=${SLAVE_ORCH_PORT}
NGINX_HOST_PORT=8109
API_URL=http://127.0.0.1:3998/v1/graphql
# Оркестратор узла проверяет выпуски каждый второй опрос подписок (30 секунд):
# тест обновлений ждёт выпуск минутами, а не по пять минут.
WATCHER_RELEASE_POLL_EVERY=2
EOF
}

cmd_slave() {
  make_slave_dir
  (cd "$SLAVE_DIR" && \
    MASTER_DIR="$ROOT" PROVIDER_DIR="$PROVIDER_DIR" STACK_SKIP_DESKTOP=1 \
    SLAVE_COMPOSE_EXTRA=scripts/blackbox/docker-compose.blackbox.yml \
    APPS_CATALOG_OPERATOR_API_KEY="$ADMIN_API_KEY" \
    bash components/boot/scripts/two_coop_slave.sh)
}

# ── тест ─────────────────────────────────────────────────────────────────────
cmd_test() {
  cd components/boot
  CHAIN_URL="http://127.0.0.1:${CHAIN_PORT}" \
  API_URL="http://127.0.0.1:${API_PORT}/v1/graphql" \
  PROVIDER_URL="http://127.0.0.1:${PROVIDER_PORT}" \
  SERVER_SECRET="$(cd "$ROOT" && server_secret)" \
  PROVIDER_BEARER_TOKEN="$BEARER" \
  BILLING_PERIOD_MINUTES="$PERIOD_MINUTES" \
  SLAVE_ORCHESTRATOR_URL="http://127.0.0.1:${SLAVE_ORCH_PORT}" \
  SLAVE_API_URL="http://127.0.0.1:3998/v1/graphql" \
  CATALOG_URL="http://127.0.0.1:3001" \
  PACKAGE_DIR="$(example_dir)" \
  CHAIN_ID="$(cd "$ROOT" && chain_id)" \
    pnpm exec vitest run src/tests/catalog-key.test.ts src/tests/catalog-apps-two-coop.test.ts src/tests/catalog-app-rights-two-coop.test.ts \
      --testTimeout=600000 --hookTimeout=300000 \
      --reporter=default --reporter=junit --outputFile="$OUT/two-coop.junit.xml"
}

# ── приложения каталога из своих репозиториев ────────────────────────────────
# Клоны кладёт шаг CI «Приложения каталога» (ключ чтения Gitea); локально —
# любые клоны в APPS_DIR. Фронт собирается так же, как в конвейере выпуска
# приложения (.gitea/workflows/release.yml): frontend/ → pnpm run build.
cmd_apps() {
  [ -d "$APPS_DIR" ] || { echo "✗ нет $APPS_DIR — клоны приложений" >&2; exit 1; }
  local d
  for d in "$APPS_DIR"/*/; do
    [ -f "$d/frontend/package.json" ] || continue
    echo "▸ фронт $(basename "$d")"
    (cd "$d/frontend" && CI=true pnpm install --frozen-lockfile && pnpm run build)
  done
  # Подставной узел внешних служб (Matrix, сеть карт; scripts/blackbox/
  # http-stub.mjs) — в сеть приложений partner1 под именем stub: ядро узла
  # отдаёт приложению адрес http://stub:8090 портами integration.*.
  # Второе имя id.card.coop заменяет защиту ядра стенда (extra_hosts
  # coopback в docker-compose.blackbox.yml): «Карта кооператора» устанавливается с
  # адресом сети id.card.coop и на старте шла бы в боевую сеть карт с
  # документами одноразовой цепи. Имя в сети приложений ведёт на подставной
  # узел, порт 443 на нём закрыт — обращение отвергается на стенде; наборы
  # переводят адрес сети на подставной узел сами.
  local stub
  stub="$(docker compose ps -q stub)"
  [ -n "$stub" ] || { echo "✗ подставной узел stub не запущен" >&2; exit 1; }
  docker network connect --alias stub --alias id.card.coop slave_apps "$stub" 2>/dev/null || true
  # Ядро узла partner1 работает в сети slave_default, а не в сети приложений:
  # ключ уведомлений сети карт (порт coopCredential.publishNetworkWebhookKey)
  # ядро запрашивает у подставного узла само. Имя id.card.coop здесь не
  # нужно — у coopback оно ведёт на 127.0.0.1 (extra_hosts).
  docker network connect --alias stub slave_default "$stub" 2>/dev/null || true
  cd components/boot
  API_URL="http://127.0.0.1:${API_PORT}/v1/graphql" \
  CHAIN_URL="http://127.0.0.1:${CHAIN_PORT}" \
  CATALOG_URL="http://127.0.0.1:3001" \
  CHAIN_ID="$(cd "$ROOT" && chain_id)" \
  PROVIDER_URL="http://127.0.0.1:${PROVIDER_PORT}" \
  PROVIDER_BEARER_TOKEN="$BEARER" \
  SERVER_SECRET="$(cd "$ROOT" && server_secret)" \
  SLAVE_ORCHESTRATOR_URL="http://127.0.0.1:${SLAVE_ORCH_PORT}" \
  SLAVE_API_URL="http://127.0.0.1:3998/v1/graphql" \
  APPS_DIR="$APPS_DIR" \
    pnpm exec esno src/two-coop/install-apps.ts
}

# ── приложения ядра на ведущем узле основного стенда ────────────────────────
# Основной стенд Blackbox (задание blackbox) ставит на voskhod приложения из
# scripts/blackbox/core-apps.list: без «Робота совета» наборы ядра ждут
# решений совета. Порядок фаз в CI: stack.sh app → catalog → master →
# permission → core-node → core-publish → provider → core-install.
# Выпуск — до старта провайдера: провайдер забирает пакеты каталога при старте
# и затем раз в 10 минут, и выпуск до старта не ждёт этого забора.
CORE_APPS_DIR="${CORE_APPS_DIR:-$ROOT/_core_apps}"
ORCH_PORT=4000

orchestrator_up() { curl -sf -m 5 "http://127.0.0.1:${ORCH_PORT}/health"; }

# Оркестратор и вход портов ядра ведущего узла — как у стендов разработки
# (components/boot/scripts/lib/stack.sh): ядро передаёт оркестратору токен
# каталога, оркестратор ставит приложение и держит общий шлюз GraphQL.
cmd_core_node() {
  set_env .env CATALOG_DELIVERY_BASE_URL "http://apps-catalog-delivery:3001"
  set_env "$CTL_ENV" ORCHESTRATOR_URL "http://orchestrator:${ORCH_PORT}"
  # Подписка на приложение оформляется у провайдера подключения. Режим хаба
  # биллинга (billing-e2e.sh hub) основной стенд не включает: он запускает
  # счёт раз в минуту и меняет поведение, которое проверяют наборы ядра.
  set_env "$CTL_ENV" PROVIDER_BASE_URL "http://provider-backend:3000"
  set_env "$CTL_ENV" PROVIDER_BEARER_TOKEN "$BEARER"
  docker compose up -d --no-deps orchestrator core-ports
  # Подставной узел внешних служб — в сеть приложений voskhod под именами stub
  # и id.card.coop, как у partner1 (cmd_apps): приложения ядра и сюит ui-docs
  # не обращаются к боевой сети карт и к внешнему Matrix.
  local stub
  stub="$(docker compose ps -q stub)"
  if [ -n "$stub" ]; then
    docker network connect --alias stub --alias id.card.coop "${COMPOSE_PROJECT_NAME:-blackbox}_apps" "$stub" 2>/dev/null || true
  fi
  # env_file перечитывается только пересозданием контейнера.
  docker compose up -d --force-recreate --no-deps coopback
  # timing: timeout — контроллер и оркестратор стенда стартуют минуты
  wait_for "контроллер voskhod с оркестратором" 600 5 master_graphql_up
  wait_for "оркестратор voskhod" 600 5 orchestrator_up
}

core_apps_env() {
  API_URL="http://127.0.0.1:${API_PORT}/v1/graphql" \
  CHAIN_URL="http://127.0.0.1:${CHAIN_PORT}" \
  CATALOG_URL="http://127.0.0.1:3001" \
  CHAIN_ID="$(cd "$ROOT" && chain_id)" \
  PROVIDER_URL="http://127.0.0.1:${PROVIDER_PORT}" \
  PROVIDER_BEARER_TOKEN="$BEARER" \
  SERVER_SECRET="$(cd "$ROOT" && server_secret)" \
  SLAVE_ORCHESTRATOR_URL="http://127.0.0.1:${ORCH_PORT}" \
  SLAVE_API_URL="http://127.0.0.1:${API_PORT}/v1/graphql" \
  APPS_NODE_COOPNAME=voskhod \
  PARTNER1_EMAIL="${TEST_EMAIL:-ivanov@example.com}" \
  APPS_NODE_WIF="${TEST_WIF:-5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3}" \
  APPS_DIR="$CORE_APPS_DIR" \
    "$@"
}

cmd_core_publish() {
  [ -d "$CORE_APPS_DIR" ] || { echo "✗ нет $CORE_APPS_DIR — клоны приложений ядра" >&2; exit 1; }
  local d
  for d in "$CORE_APPS_DIR"/*/; do
    [ -f "$d/frontend/package.json" ] || continue
    echo "▸ фронт $(basename "$d")"
    (cd "$d/frontend" && CI=true pnpm install --frozen-lockfile && pnpm run build)
  done
  cd components/boot
  APPS_STEP=publish core_apps_env pnpm exec esno src/two-coop/install-apps.ts
}

cmd_core_install() {
  cd components/boot
  # APPS_ROBOT_KEYS: после установки «Робота совета» члены совета передают ему
  # ключи стенда (src/two-coop/robot-keys.ts) — иначе робот не голосует.
  APPS_STEP=install APPS_ROBOT_KEYS=1 APPS_GATEWAY_URL="http://127.0.0.1:${ORCH_PORT}/v1/graphql" \
    core_apps_env pnpm exec esno src/two-coop/install-apps.ts
}

# Сквозные тесты приложения живут в его репозитории (папка e2e/, решение
# владельца 03.12.2026) и запускаются раннером внешнего слоя тестов против
# узла partner1: помощники стенда (вход, свежий пайщик, ожидание) тесты берут
# из `@coopenomics/stand` — это components/api-tests/src/core.
# Папка e2e/programs/ (тесты с подключённой программой кооператива, Благорост)
# здесь пропускается: на partner1 программ нет, её запускает основной стенд
# против voskhod (scripts/blackbox/stack.sh apps-programs).
cmd_apps_test() {
  local target=components/api-tests/src/apps d name
  rm -rf "$target"
  mkdir -p "$target"
  for d in "$APPS_DIR"/*/; do
    name="$(basename "$d")"
    [ -d "$d/e2e" ] || { echo "• $name: папки e2e/ нет" >&2; continue; }
    cp -r "$d/e2e" "$target/${name#app-}"
  done
  # nginx узла переадресует 127.0.0.1 на localhost (302, infra/coopid/nginx/
  # dev.conf — вход через authentik); fetch повторяет POST после 302 как GET без
  # тела, и шлюз отвечает 400 CSRF. Поэтому адрес — сразу localhost.
  cd components/api-tests
  API_URL="http://localhost:8109/backend/v1/graphql" \
  BACKEND_URL="http://localhost:8109/backend" \
  CHAIN_URL="http://127.0.0.1:${CHAIN_PORT}" \
  COOPNAME=partner1 \
  TEST_EMAIL=chairman.partner1@example.com \
  SERVER_SECRET="$(cd "$ROOT" && server_secret)" \
  POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=5533 \
  APP_DB_CONTAINER=slave-postgres-1 \
  STUB_URL=http://stub:8090 \
  BLACKBOX_CARDCOOP_CLIENT_ID="$(sed -n 's/^CARDCOOP_CLIENT_ID=//p' "$SLAVE_DIR/$CTL_ENV" | tail -1)" \
  BLACKBOX_CARDCOOP_OIDC_ISSUER="$(sed -n 's/^CARDCOOP_OIDC_ISSUER=//p' "$SLAVE_DIR/$CTL_ENV" | tail -1)" \
  RIGHTS_OUT="$OUT/apps-rights" \
  APPS_DIR="$APPS_DIR" \
    pnpm exec vitest run --config vitest.apps.config.ts \
      --reporter=default --reporter=junit --outputFile="$OUT/apps.junit.xml" \
      --exclude 'src/apps/*/programs/**'
}

cmd_collect() {
  mkdir -p "$OUT/logs"
  local c
  for c in apps-catalog-delivery apps-catalog-operator apps-catalog-migrate apps-catalog-nexus; do
    docker logs --timestamps "$c" > "$OUT/logs/$c.log" 2>&1 || true
  done
  docker compose logs --no-color --timestamps orchestrator > "$OUT/logs/orchestrator.log" 2>&1 || true
  for c in coopback orchestrator node nginx parser2; do
    docker logs --timestamps "slave-$c-1" > "$OUT/logs/slave-$c.log" 2>&1 || true
  done
  # Контейнеры приложений каталога: ext-<кооператив>-<имя пакета> — partner1
  # сценария two-coop и voskhod основного стенда (core-apps.list).
  for c in $(docker ps -a --format '{{.Names}}' | grep -E '^ext-(partner1|voskhod)-' || true); do
    docker logs --timestamps "$c" > "$OUT/logs/$c.log" 2>&1 || true
  done
  (cd "$PROVIDER_DIR" && docker compose -p provider -f docker-compose.dev-stack.yml --env-file .env.dev-stack logs --no-color --timestamps backend) \
    > "$OUT/logs/provider-backend.log" 2>&1 || true
}

cmd_summary() {
  local summary="${GITHUB_STEP_SUMMARY:-$OUT/summary.md}"
  {
    echo "## Two-coop E2E — приложение каталога на связке двух кооперативов"
    echo
    if [ -s "$OUT/two-coop.junit.xml" ]; then
      python3 - "$OUT/two-coop.junit.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
root = ET.parse(sys.argv[1]).getroot()
print('| Шаг | Итог |')
print('|---|---|')
for case in root.iter('testcase'):
    failed = case.find('failure') is not None or case.find('error') is not None
    print(f"| {case.get('name')} | {'✗' if failed else '✓'} |")
PY
    else
      echo "_тест не запускался — связка не поднялась, смотри шаги выше_"
    fi
    if [ -s "$OUT/apps.junit.xml" ]; then
      echo
      echo "### Приложения каталога на partner1 — сквозные тесты из репозиториев приложений"
      echo
      python3 - "$OUT/apps.junit.xml" <<'PY'
import sys, xml.etree.ElementTree as ET
root = ET.parse(sys.argv[1]).getroot()
print('| Набор | Случай | Итог |')
print('|---|---|---|')
for case in root.iter('testcase'):
    failed = case.find('failure') is not None or case.find('error') is not None
    skipped = case.find('skipped') is not None
    print(f"| {case.get('classname')} | {case.get('name')} | {'✗' if failed else ('—' if skipped else '✓')} |")
PY
    fi
  } >> "$summary"
}

case "${1:-}" in
  catalog) cmd_catalog ;;
  master) cmd_master ;;
  nexus) cmd_nexus ;;
  fixture) cmd_fixture ;;
  exampleapp) cmd_exampleapp ;;
  provider) cmd_provider ;;
  permission) cmd_permission ;;
  slave) cmd_slave ;;
  test) cmd_test ;;
  apps) cmd_apps ;;
  apps-test) cmd_apps_test ;;
  core-node) cmd_core_node ;;
  core-publish) cmd_core_publish ;;
  core-install) cmd_core_install ;;
  collect) cmd_collect ;;
  summary) cmd_summary ;;
  *) echo "использование: $0 <catalog|master|nexus|fixture|exampleapp|provider|permission|slave|test|apps|apps-test|core-node|core-publish|core-install|collect|summary>" >&2; exit 2 ;;
esac
