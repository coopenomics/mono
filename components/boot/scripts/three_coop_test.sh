#!/usr/bin/env bash
# Автоматизированный сквозной стенд Федерации v4.0 из трёх независимых кооперативов
# в двух разных блокчейн-подсетях COOPOS (Эпик 9 / задача 99D-11).
#
# Топология:
#   - Подсеть 1 COOPOS (node-subnet1): coopa + coopc (транзитный с SOVIET_ROBOT_PORT)
#   - Подсеть 2 COOPOS (node-subnet2): coopb (независимый chain_id)
#   - Контейнерное приложение @coopenomics/intercoop-probe на каждом узле в строго
#     изолированной internal-сети Docker (*_apps) без выхода к чужим узлам (NFR11).
#
# Использование:
#   bash components/boot/scripts/three_coop_test.sh [all|build|up|test|collect|down]
#
# ВАЖНО: предназначено для запуска в CI на GitHub Actions (или с THREE_COOP_FORCE=1).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
STATE_DIR="$ROOT/.three-coop"
COMPOSE_FILE="$SCRIPT_DIR/three-coop/docker-compose.three-coop.yml"
COMPOSE_PROJECT="three-coop"
SERVER_SECRET="${THREE_COOP_SERVER_SECRET:-SECRET}"
PG_PASSWORD="${THREE_COOP_PG_PASSWORD:-postgres!23!23}"
DEFAULT_WIF="${EOSIO_PRV_KEY:-5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3}"
DEFAULT_PUB="${EOSIO_PUB_KEY:-EOS6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV}"
ACTION="${1:-all}"

cd "$ROOT"

tc_compose() {
  HOST_UID="$(id -u)" HOST_GID="$(id -g)" \
  THREE_COOP_PG_PASSWORD="$PG_PASSWORD" \
  THREE_COOP_SERVER_SECRET="$SERVER_SECRET" \
    docker compose -p "$COMPOSE_PROJECT" -f "$COMPOSE_FILE" "$@"
}

wait_for() {
  local label="$1" timeout_sec="$2" pause_sec="$3"
  shift 3
  local deadline=$(( $(date +%s) + timeout_sec ))
  until "$@" >/dev/null 2>&1; do
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "✗ не дождались: $label за ${timeout_sec} с" >&2
      return 1
    fi
    sleep "$pause_sec"
  done
  echo "✓ $label"
}

cmd_build() {
  echo "▸ Сборка образов coopback, orchestrator и @coopenomics/intercoop-probe..."
  docker build -t coopback -f components/controller/Dockerfile .
  docker build -t orchestrator -f components/orchestrator/Dockerfile .

  local stage="$STATE_DIR/probe-build"
  rm -rf "$stage"
  mkdir -p "$stage/vendor"
  cp -r components/boot/fixtures/intercoop-probe/. "$stage/"
  pnpm --filter @coopenomics/i18n pack --pack-destination "$stage/vendor" >/dev/null
  pnpm --filter @coopenomics/innercoop pack --pack-destination "$stage/vendor" >/dev/null
  pnpm --filter @coopenomics/intercoop pack --pack-destination "$stage/vendor" >/dev/null
  pnpm --filter @coopenomics/extension-sdk pack --pack-destination "$stage/vendor" >/dev/null

  docker build -t intercoop-probe:three-coop -f "$stage/Dockerfile" "$stage"
  echo "✓ Образ intercoop-probe:three-coop собран"
}

prepare_dirs_and_configs() {
  rm -rf "$STATE_DIR/subnet1" "$STATE_DIR/subnet2" "$STATE_DIR/env"
  mkdir -p \
    "$STATE_DIR/subnet1/data" "$STATE_DIR/subnet1/wallet" "$STATE_DIR/subnet1/config" \
    "$STATE_DIR/subnet2/data" "$STATE_DIR/subnet2/wallet" "$STATE_DIR/subnet2/config" \
    "$STATE_DIR/env" "$STATE_DIR/logs"

  # Конфиги nodeos + два РАЗНЫХ genesis.json (разный initial_timestamp → разные chain_id!)
  cp components/boot/src/configs/config.ini "$STATE_DIR/subnet1/config/config.ini"
  cp components/boot/src/configs/config.ini "$STATE_DIR/subnet2/config/config.ini"
  cp components/boot/src/configs/genesis.json "$STATE_DIR/subnet1/config/genesis.json"
  node -e '
    const fs = require("node:fs");
    const g = JSON.parse(fs.readFileSync("components/boot/src/configs/genesis.json", "utf8"));
    g.initial_timestamp = "2025-07-01T12:00:00.000";
    fs.writeFileSync(process.argv[1], JSON.stringify(g, null, 2) + "\n");
  ' "$STATE_DIR/subnet2/config/genesis.json"

  # Секреты CoopID (требуются compose-файлу контроллера)
  if [ ! -f infra/coopid/secrets/coop_cert_key ]; then
    bash scripts/coopid-gen-secrets.sh
  fi
  chmod a+r infra/coopid/secrets/*

  # Индивидуальные конфиги parser2 для каждого из трёх кооперативов
  for coop in coopa coopc coopb; do
    cp parser2.config.yaml "$STATE_DIR/parser2.${coop}.yaml"
  done

  # Первичные пустые env-файлы, чтобы compose мог поднять infra до bootstrap
  for coop in coopa coopc coopb; do
    touch "$STATE_DIR/env/${coop}.env" "$STATE_DIR/env/${coop}-orch.env"
  done
}

write_node_envs() {
  local vapid vapid_pub vapid_prv
  vapid="$(cd components/controller && node -e "const k=require('web-push').generateVAPIDKeys(); console.log(k.publicKey + ' ' + k.privateKey)")"
  vapid_pub="${vapid%% *}"
  vapid_prv="${vapid##* }"

  local sub1_chain sub2_chain ano_pub
  sub1_chain="$(node -p "require('$STATE_DIR/bootstrap-state.json').subnet1_chain_id")"
  sub2_chain="$(node -p "require('$STATE_DIR/bootstrap-state.json').subnet2_chain_id")"
  ano_pub="$(node -p "require('$STATE_DIR/bootstrap-state.json').ano_pubkey")"

  local specs=(
    "coopa|${sub1_chain}|http://traffic-tap:9101|http://node-subnet1:8888|12991|three_coop_coopa_apps"
    "coopc|${sub1_chain}|http://traffic-tap:9102|http://node-subnet1:8888|12992|three_coop_coopc_apps"
    "coopb|${sub2_chain}|http://traffic-tap:9103|http://node-subnet2:8888|12993|three_coop_coopb_apps"
  )

  for entry in "${specs[@]}"; do
    IFS='|' read -r coop chain_id pub_url rpc_url api_port apps_net <<< "$entry"
    local ctl_env="$STATE_DIR/env/${coop}.env"
    cp components/controller/.env-example "$ctl_env"

    node -e '
      const fs = require("node:fs");
      const file = process.argv[1];
      const updates = JSON.parse(process.argv[2]);
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      const seen = new Set();
      const out = lines.map((line) => {
        const idx = line.indexOf("=");
        if (idx <= 0 || line.trim().startsWith("#")) return line;
        const key = line.slice(0, idx);
        if (Object.prototype.hasOwnProperty.call(updates, key)) {
          seen.add(key);
          return `${key}=${updates[key]}`;
        }
        return line;
      });
      for (const [k, v] of Object.entries(updates)) {
        if (!seen.has(k)) out.push(`${k}=${v}`);
      }
      fs.writeFileSync(file, out.join("\n") + "\n");
    ' "$ctl_env" "$(node -e 'console.log(JSON.stringify({
      NODE_ENV: "development",
      COOPNAME: process.argv[1],
      CHAIN_ID: process.argv[2],
      BACKEND_URL: "http://127.0.0.1:" + process.argv[5],
      FRONTEND_URL: "http://127.0.0.1:" + process.argv[5],
      BLOCKCHAIN_RPC: "http://node:8888",
      JWT_SECRET: "thisissecret",
      SERVER_SECRET: process.argv[7],
      POSTGRES_HOST: "postgres",
      POSTGRES_PORT: "5432",
      POSTGRES_USERNAME: "postgres",
      POSTGRES_PASSWORD: process.argv[8],
      POSTGRES_DATABASE: process.argv[1],
      COOP_DOMAIN_DB_HOST: "postgres",
      COOP_DOMAIN_DB_PORT: "5432",
      COOP_DOMAIN_DB_USERNAME: "postgres",
      COOP_DOMAIN_DB_PASSWORD: process.argv[8],
      COOP_DOMAIN_DB_PASSWORD_FILE: "",
      COOP_DOMAIN_DB_DATABASE: "coop_domain_db",
      REDIS_HOST: "monoredis",
      REDIS_PORT: "6379",
      MINIO_ENDPOINT: "http://minio:9000",
      ORCHESTRATOR_URL: "http://orchestrator:4000",
      APPS_DEV_MODE: "true",
      AUTO_MIGRATE: "false",
      BLOCKCHAIN_WRITE_WAIT_DELTA_MS: "15000",
      VAPID_PUBLIC_KEY: process.argv[9],
      VAPID_PRIVATE_KEY: process.argv[10],
      SMTP_HOST: "",
      INTERCOOP_ENABLED: "true",
      INTERCOOP_PUBLIC_URL: process.argv[3],
      INTERCOOP_PUBLIC_RPC_URL: process.argv[4],
      INTERCOOP_MANIFEST_URLS: "http://traffic-tap:9110/manifest.json",
      INTERCOOP_ANO_PUBKEY: process.argv[6],
      INTERCOOP_JURISDICTION: "RU",
      INTERCOOP_PROTOCOL_MIN: "1",
      INTERCOOP_PROTOCOL_MAX: "1",
      INTERCOOP_MAX_HOPS: "10",
      INTERCOOP_HOLD_TTL_SEC: "600",
      INTERCOOP_RESERVE_RATE_LIMIT: "60",
      INTERCOOP_MAX_ACTIVE_HOLDS: "50",
      INTERCOOP_CHANGELOG_RETENTION_DAYS: "30",
      INTERCOOP_MANIFEST_CACHE_TTL_SEC: "21600",
      INTERCOOP_CLEARING_HALF_LIFE_DAYS: "90",
      INTERCOOP_CLEARING_ALPHA: "1",
      INTERCOOP_UNREACHABLE_DEGRADE_SEC: "30",
      INTERCOOP_RPC_TIMEOUT_MS: "5000",
      INTERCOOP_HTTP_TIMEOUT_MS: "10000",
    }))' "$coop" "$chain_id" "$pub_url" "$rpc_url" "$api_port" "$ano_pub" "$SERVER_SECRET" "$PG_PASSWORD" "$vapid_pub" "$vapid_prv")"

    cat > "$STATE_DIR/env/${coop}-orch.env" <<EOF
NODE_ENV=development
GATEWAY_PORT=4000
COOPNAME=${coop}
CHAIN_ID=${chain_id}
JWT_SECRET=thisissecret
SERVER_SECRET=${SERVER_SECRET}
DATABASE_URL=postgres://postgres:${PG_PASSWORD//!/%21}@core-db:5432/${coop}
CORE_SUBGRAPH_URL=http://coopback:2998/v1/graphql
COMPOSITION_POLL_INTERVAL_MS=10000
TIMEZONE=Europe/Moscow
EXTENSIONS_DOCKER_NETWORK=${apps_net}
APPS_CORE_PORTS_URL=http://core-ports:8090
APPS_DB_HOST=apps-db:5432
APPS_REDIS_ADMIN_URL=redis://monoredis:6379
APPS_REDIS_HOST=apps-redis:6379
APPS_DEV_MODE=true
EOF
  done
}

install_probe_apps() {
  local probe_pkg="$ROOT/components/boot/fixtures/intercoop-probe/package.json"
  local probe_coopenomics
  probe_coopenomics="$(node -e "console.log(JSON.stringify(require('$probe_pkg').coopenomics))")"

  local nodes=(
    "coopa:12991"
    "coopc:12992"
    "coopb:12993"
  )

  for entry in "${nodes[@]}"; do
    IFS=: read -r coop api_port <<< "$entry"
    echo "▸ Установка контейнерного приложения @coopenomics/intercoop-probe на ${coop}..."
    local payload
    payload="$(node -e '
      const coopenomics = JSON.parse(process.argv[1]);
      const sourceDir = process.argv[2];
      console.log(JSON.stringify({
        coopenomics,
        backend: {
          sourceDir,
          image: "intercoop-probe:three-coop",
          command: ["node", "/opt/intercoop-probe/dist/main.js"],
        },
      }));
    ' "$probe_coopenomics" "$ROOT/components/boot/fixtures/intercoop-probe")"

    local resp
    resp="$(curl -sS --max-time 300 -X POST "http://127.0.0.1:${api_port}/v1/internal/apps-dev/coopenomics/intercoop-probe" \
      -H "Content-Type: application/json" \
      -H "server-secret: ${SERVER_SECRET}" \
      -d "$payload")"
    echo "  ${coop}: $(echo "$resp" | head -c 400)"
    node -e '
      const d = JSON.parse(process.argv[1]);
      if (d?.backend?.status !== "applied") {
        console.error("✗ install intercoop-probe failed:", process.argv[1]);
        process.exit(1);
      }
    ' "$resp"
  done

  echo "▸ Установка @coopenomics/soviet-robot-probe (SOVIET_ROBOT_PORT) на транзитном узле coopc..."
  local robot_payload
  robot_payload="$(node -e '
    const sourceDir = process.argv[1];
    console.log(JSON.stringify({
      coopenomics: {
        backend: { subgraphPort: 3012, healthcheck: "/_health", database: false },
        ports: [],
        provides: ["soviet-robot"],
        uses: [],
      },
      backend: {
        sourceDir,
        image: "intercoop-probe:three-coop",
        command: ["node", "/opt/intercoop-probe/dist/soviet-robot-probe.js"],
      },
    }));
  ' "$ROOT/components/boot/fixtures/intercoop-probe")"

  local robot_resp
  robot_resp="$(curl -sS --max-time 300 -X POST "http://127.0.0.1:12992/v1/internal/apps-dev/coopenomics/soviet-robot-probe" \
    -H "Content-Type: application/json" \
    -H "server-secret: ${SERVER_SECRET}" \
    -d "$robot_payload")"
  echo "  coopc soviet-robot-probe: $(echo "$robot_resp" | head -c 400)"
  node -e '
    const d = JSON.parse(process.argv[1]);
    if (d?.backend?.status !== "applied") {
      console.error("✗ install soviet-robot-probe failed:", process.argv[1]);
      process.exit(1);
    }
  ' "$robot_resp"
}

cmd_up() {
  if [ "${CI:-}" != "true" ] && [ "${THREE_COOP_FORCE:-}" != "1" ]; then
    echo "✗ Стенд three-coop поднимается в CI (или локально с явным THREE_COOP_FORCE=1)" >&2
    exit 1
  fi

  cmd_down || true
  prepare_dirs_and_configs

  echo "▸ Поднимаем 2 независимые подсети COOPOS, 3 БД, 3 Redis, MinIO и traffic-tap..."
  tc_compose up -d node-subnet1 node-subnet2 coopa-pg coopc-pg coopb-pg coopa-redis coopc-redis coopb-redis minio traffic-tap

  wait_for "node-subnet1" 90 2 curl -sf "http://127.0.0.1:18881/v1/chain/get_info"
  wait_for "node-subnet2" 90 2 curl -sf "http://127.0.0.1:18882/v1/chain/get_info"
  wait_for "traffic-tap" 60 2 curl -sf "http://127.0.0.1:19199/health"

  # Применяем SQL-миграции схемы контроллера на все 3 независимые БД
  for entry in "coopa:15501" "coopc:15502" "coopb:15503"; do
    IFS=: read -r db port <<< "$entry"
    wait_for "postgres $db ($port)" 60 2 docker exec "${COMPOSE_PROJECT}-${db}-pg-1" pg_isready -U postgres -d "$db"
    docker exec "${COMPOSE_PROJECT}-${db}-pg-1" psql -U postgres -tc "SELECT 1 FROM pg_database WHERE datname = 'coop_domain_db'" | grep -q 1 \
      || docker exec "${COMPOSE_PROJECT}-${db}-pg-1" psql -U postgres -c "CREATE DATABASE coop_domain_db;"
    echo "▸ SQL-миграции схемы контроллера для $db..."
    local vapid
    vapid="$(cd components/controller && node -e "const k=require('web-push').generateVAPIDKeys(); console.log(k.publicKey + ' ' + k.privateKey)")"
    (
      cd components/controller
      cp -n .env-example .env 2>/dev/null || true
      POSTGRES_HOST=127.0.0.1 \
      POSTGRES_PORT="$port" \
      POSTGRES_USERNAME=postgres \
      POSTGRES_PASSWORD="$PG_PASSWORD" \
      POSTGRES_DATABASE="$db" \
      COOP_DOMAIN_DB_HOST=127.0.0.1 \
      COOP_DOMAIN_DB_PORT="$port" \
      COOP_DOMAIN_DB_USERNAME=postgres \
      COOP_DOMAIN_DB_PASSWORD="$PG_PASSWORD" \
      COOP_DOMAIN_DB_PASSWORD_FILE="" \
      COOP_DOMAIN_DB_DATABASE="coop_domain_db" \
      VAPID_PUBLIC_KEY="${vapid%% *}" \
      VAPID_PRIVATE_KEY="${vapid##* }" \
      pnpm run migrate:schema
    )
  done
  if [ "${CI:-}" = "true" ]; then
    rm -f components/controller/.env
  fi

  echo "▸ Инициализация подсетей, 3 кооперативов и подписанного манифеста АНО..."
  (
    cd components/boot
    EOSIO_PRV_KEY="$DEFAULT_WIF" \
    EOSIO_PUB_KEY="$DEFAULT_PUB" \
    THREE_COOP_SERVER_SECRET="$SERVER_SECRET" \
    THREE_COOP_PG_PASSWORD="$PG_PASSWORD" \
    pnpm exec esno src/three-coop/bootstrap.ts
  )

  write_node_envs

  echo "▸ Поднимаем parser2, coopback, core-ports и orchestrator всех трёх узлов..."
  tc_compose up -d \
    coopa-parser2 coopc-parser2 coopb-parser2 \
    coopa-coopback coopc-coopback coopb-coopback \
    coopa-core-ports coopc-core-ports coopb-core-ports \
    coopa-orchestrator coopc-orchestrator coopb-orchestrator

  for entry in "coopa:12991:14101" "coopc:12992:14102" "coopb:12993:14103"; do
    IFS=: read -r coop api_port orch_port <<< "$entry"
    wait_for "${coop} coopback" 180 3 curl -sf -X POST -H 'Content-Type: application/json' \
      --data '{"query":"{ __typename }"}' "http://127.0.0.1:${api_port}/v1/graphql"
    wait_for "${coop} orchestrator" 120 3 curl -sf "http://127.0.0.1:${orch_port}/health"
  done

  install_probe_apps
  echo "══ Стенд three-coop (coopa + coopc в Подсети 1, coopb в Подсети 2) готов ══"
}

cmd_test() {
  echo "▸ Запуск сквозного набора тестов Федерации v4.0 (three-coop + 20 NFR)..."
  cd "$ROOT/components/boot"
  THREE_COOP_MODE=1 \
  THREE_COOP_STATE_FILE="$STATE_DIR/bootstrap-state.json" \
    pnpm exec vitest run src/tests/intercoop.test.ts --testTimeout=600000
}

cmd_collect() {
  mkdir -p "$STATE_DIR/logs"
  for ctr in $(docker ps -a --format '{{.Names}}' | grep -E "^(${COMPOSE_PROJECT}-|ext-coop[abc]-)" || true); do
    docker logs --tail 300 "$ctr" > "$STATE_DIR/logs/${ctr}.log" 2>&1 || true
  done
  echo "✓ Логи собраны в $STATE_DIR/logs/"
}

cmd_down() {
  for ctr in $(docker ps -a --format '{{.Names}}' | grep -E "^ext-coop[abc]-" || true); do
    docker rm -f "$ctr" >/dev/null 2>&1 || true
  done
  tc_compose down -v --remove-orphans >/dev/null 2>&1 || true
}

case "$ACTION" in
  build) cmd_build ;;
  up) cmd_up ;;
  test) cmd_test ;;
  collect) cmd_collect ;;
  down) cmd_down ;;
  all)
    cmd_build
    cmd_up
    cmd_test
    ;;
  *)
    echo "Использование: $0 [all|build|up|test|collect|down]" >&2
    exit 2
    ;;
esac
