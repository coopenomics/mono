#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# catalog-release.sh — один шаг CI издателя (487-27, 487-31):
#   1. обновить в package.json coopenomics.frontend.{tarball,installSha256}
#      по фактическому install.js и coopenomics.backend.image по версии пакета;
#      фронт — только изолированная рамка (coopenomics.frontend.dist —
#      папка сборки, либо coopenomics.frontend.frame — одна страница):
#      install.js — описатель, скрипт собирает его из сборки фронта;
#      install.js без рамки выпуск отвергает;
#   2. контейнерное приложение (объявлен coopenomics.backend.image): собрать
#      docker-образ и положить его в каталог — `docker push` тем же ключом;
#   3. `npm publish` в catalog-delivery каталога publisher-токеном;
#   4. `POST /v1/releases` — первый релиз пакета → модерация; следующие
#      активируются сразу и доезжают до подписчиков через on-chain setrelease,
#      пока обновление не просит у ядра новых портов и действий цепи
#      (coopenomics.ports, coopenomics.chainActions) — такое обновление
#      возвращается на модерацию.
#
# Вход (env):
#   CATALOG_URL              — catalog-delivery контура, напр. https://catalog-dev.blago.coop
#   CATALOG_PUBLISHER_TOKEN  — токен `cpt_…`, выданный со стола разработчика
#   PACKAGE_DIR              — папка пакета (default: cwd)
#   RELEASE_BRIEF            — текст для заявки (default: git log -1)
#   SKIP_RELEASE=1           — только publish, без POST /v1/releases
#   IMAGE_CONTEXT            — папка с Dockerfile бэкенда (default: backend)
#   IMAGE_SOURCE             — готовый локальный образ вместо сборки (тег или id)
#   DOCKER_BUILD_ARGS        — доп. аргументы `docker build`
#   APP_MODULE               — файл корневого модуля в образе (default: dist/app.module.js,
#                              экспорт AppModule) — по нему SDK печатает схему приложения
#   SKIP_SCHEMA_CHECK=1      — не сводить схему приложения со схемой ядра (только для разбора)
#   IMAGE_PLATFORM           — платформа образа (default: linux/amd64 — узлы
#                              кооперативов; на Mac с процессором Apple образ
#                              по умолчанию собрался бы под arm64)
#                              (default: --provenance=false --sbom=false)
#   SKIP_IMAGE=1             — образ уже лежит в каталоге, не собирать и не слать
#
# Образ кладётся по адресу <хост CATALOG_URL>/<scope>/<name>:<version>; этот же
# адрес записывается в манифест, по нему образ забирают оркестраторы
# подписчиков. Тег в каталоге неизменяем: другой образ под занятой версией
# каталог отклоняет — поднимите версию пакета.
#
# Порядок «образ → npm → релиз» выбран намеренно: версия npm в каталоге
# записывается один раз, и манифест с адресом образа обязан выйти после
# того, как образ принят.
#
# Идемпотентность: повтор шага с тем же образом и той же версией проходит
# (слои уже на складе, тег совпал); если версия уже в реестре (409 от
# catalog-delivery / Nexus ALLOW_ONCE), publish считается выполненным и скрипт
# идёт к релизу; если релиз этой версии уже подан (409 RELEASE_CONFLICT) —
# выходим 0. Любой другой отказ — ненулевой код и тело ответа в stderr.
# ---------------------------------------------------------------------------
set -euo pipefail

: "${CATALOG_URL:?CATALOG_URL is required}"
: "${CATALOG_PUBLISHER_TOKEN:?CATALOG_PUBLISHER_TOKEN is required}"
# Папка набора издателя: в ней схема подграфа ядра (core/) и сводка схем.
KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PACKAGE_DIR="${PACKAGE_DIR:-$(pwd)}"
cd "$PACKAGE_DIR"
if [[ ! -f package.json ]]; then
  printf '[catalog-release] нет package.json в %s\n' "$PACKAGE_DIR" >&2
  printf '[catalog-release] запустите команду из папки приложения либо укажите её в PACKAGE_DIR\n' >&2
  exit 2
fi

CATALOG_URL="${CATALOG_URL%/}"
REGISTRY_URL="${CATALOG_URL}/registry/"
# host[:port]/path без схемы — так npm матчит _authToken по registry.
REGISTRY_KEY="${REGISTRY_URL#http://}"; REGISTRY_KEY="${REGISTRY_KEY#https://}"

PKG_NAME="$(node -p "require('./package.json').name")"
PKG_VERSION="$(node -p "require('./package.json').version")"
PKG_SCOPE="${PKG_NAME%%/*}"   # @voskhod
log() { printf '[catalog-release] %s\n' "$*" >&2; }

# Адрес образа бэкенда в каталоге: <хост каталога>/<scope>/<name>:<version>.
# Пустой — пакет без бэкенда.
REGISTRY_HOST="${REGISTRY_KEY%%/*}"
IMAGE_REF=""
if [[ -n "$(node -p "require('./package.json').coopenomics?.backend?.image || ''")" ]]; then
  IMAGE_REF="${REGISTRY_HOST}/${PKG_NAME#@}:${PKG_VERSION}"
fi

# --- 1. манифест: sha256 install.js ---------------------------------------
MAIN_FILE="$(node -p "require('./package.json').main || 'install.js'")"
# Изолированный фронт (487-18, 487-39). Стол показывает фронт приложения в
# рамке и сам его не выполняет. Описатель (MAIN_FILE) несёт рабочий стол и его
# страницы и один из двух видов фронта:
#  - coopenomics.frontend.dist — папка обычной сборки (Vite и т.п.). Узел отдаёт
#    её файлы по адресу версии, рамка грузит их по ссылке, страницы
#    подгружаются по требованию. Описатель перечисляет файлы с их sha256:
#    хэш описателя сверяет узел, а описатель — каждый файл;
#  - coopenomics.frontend.frame — одна страница HTML строкой (малые приложения).
# Описатель — файл сборки: он записывается на место MAIN_FILE до подсчёта хэша.
# --- о приложении (487-42) ------------------------------------------------
# Карточку и страницу приложения на узле издатель пишет так же, как писались
# встроенные приложения ядра: название — coopenomics.title, короткое описание
# в одну строку — поле description, страница — CATALOG.md, шаги после
# установки — INSTALL.md (необязательный). Каталог читает их из архива
# выпуска, поэтому оба файла кладутся в поле files.
[[ -f CATALOG.md ]] || { log "about FAILED: нет CATALOG.md — страница приложения в Markdown рядом с package.json"; exit 1; }
node - <<'NODE' || exit 1
const fs = require('fs');
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const title = pkg.coopenomics?.title;
if (typeof title !== 'string' || title.trim() === '') {
  console.error('[catalog-release] about FAILED: нет coopenomics.title — название приложения в package.json');
  process.exit(1);
}
if (typeof pkg.description !== 'string' || pkg.description.trim() === '') {
  console.error('[catalog-release] about: нет поля description — карточка каталога покажет общую строку');
}
const about = ['CATALOG.md', ...(fs.existsSync('INSTALL.md') ? ['INSTALL.md'] : [])];
pkg.files = Array.from(new Set([...(pkg.files ?? []), ...about]));
fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
NODE
log "about: «$(node -p "require('./package.json').coopenomics.title")», CATALOG.md$( [[ -f INSTALL.md ]] && echo ', INSTALL.md')"

FRAME_FILE="$(node -p "require('./package.json').coopenomics?.frontend?.frame || ''")"
DIST_DIR="$(node -p "require('./package.json').coopenomics?.frontend?.dist || ''")"
if [[ -n "$FRAME_FILE" || -n "$DIST_DIR" ]]; then
  if [[ -n "$DIST_DIR" ]]; then
    # Сборка фронта устарела — собрать заново. Выпуск брал готовую папку, и
    # «Стол заказов» 0.2.1 и 0.2.2 вышли со сборкой прошлого дня: правка
    # пустых страниц на стенд не попала (04.12.2026). CI выпуска собирает фронт
    # сам шагом раньше — свежую сборку скрипт не трогает.
    FRONTEND_DIR="$(dirname "$DIST_DIR")"
    if [[ -f "${FRONTEND_DIR}/package.json" ]] && node -e "process.exit(require('./${FRONTEND_DIR}/package.json').scripts?.build ? 0 : 1)"; then
      if [[ ! -f "${DIST_DIR}/index.html" ]] || [[ -n "$(find "${FRONTEND_DIR}" -path "${DIST_DIR}" -prune -o -path "${FRONTEND_DIR}/node_modules" -prune -o -type f -newer "${DIST_DIR}/index.html" -print -quit)" ]]; then
        log "frontend: сборка устарела — npm run build в ${FRONTEND_DIR}"
        (cd "$FRONTEND_DIR" && nice -n 19 npm run build) || { log "frontend FAILED: сборка фронта в ${FRONTEND_DIR}"; exit 1; }
      fi
    fi
    [[ -f "${DIST_DIR}/index.html" ]] || { log "frontend FAILED: нет ${DIST_DIR}/index.html — соберите фронт (coopenomics.frontend.dist)"; exit 1; }
  else
    [[ -f "$FRAME_FILE" ]] || { log "frontend FAILED: нет файла ${FRAME_FILE} из coopenomics.frontend.frame"; exit 1; }
  fi
  node - "$FRAME_FILE" "$DIST_DIR" "$MAIN_FILE" <<'NODE'
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const [frameFile, distDir, mainFile] = process.argv.slice(2);
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const frontend = pkg.coopenomics.frontend;
const short = pkg.name.includes('/') ? pkg.name.split('/')[1] : pkg.name;
// Стол рамки: страницы передаются как есть, вместе с правом страницы `requires`.
const frameWorkspace = (workspace) => ({
  name: workspace.name ?? short,
  title: workspace.title ?? short,
  icon: workspace.icon ?? 'extension',
  ...(Array.isArray(workspace.pages) ? { pages: workspace.pages } : {}),
  ...(typeof workspace.access === 'string' ? { access: workspace.access } : {}),
});
// Несколько столов (`frontend.workspaces`, 487-46): первый повторяется в
// `workspace` — стол прежней версии подключит хотя бы его.
const workspaces = Array.isArray(frontend.workspaces) ? frontend.workspaces.map(frameWorkspace) : null;
const descriptor = {
  coopenomicsFrontend: 'frame',
  // Название приложения — заголовок группы его столов в переключателе стола.
  ...(typeof pkg.coopenomics.title === 'string' && pkg.coopenomics.title.trim() ? { appTitle: pkg.coopenomics.title.trim() } : {}),
  workspace: workspaces ? workspaces[0] : frameWorkspace(frontend.workspace ?? {}),
  ...(workspaces ? { workspaces } : {}),
  // Операции ядра, которые рамка выполняет через стол токеном пайщика (487-46).
  ...(Array.isArray(frontend.coreOperations) ? { coreOperations: frontend.coreOperations } : {}),
  // Таблицы цепи, которые рамка слушает командой `watch` (487-46).
  ...(Array.isArray(frontend.chainTables) ? { chainTables: frontend.chainTables } : {}),
  // Места приложения на экранах стола ядра (487-46): вкладки страницы участка
  // и окна поверх стола; число у пункта меню — поле `badge` страницы.
  ...(Array.isArray(frontend.branchTabs) ? { branchTabs: frontend.branchTabs } : {}),
  ...(Array.isArray(frontend.overlays) ? { overlays: frontend.overlays } : {}),
};
if (distDir) {
  const files = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const rel = path.relative(distDir, full).split(path.sep).join('/');
        files[rel] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
      }
    }
  };
  walk(distDir);
  descriptor.root = distDir.replace(/\/+$/, '');
  descriptor.entry = 'index.html';
  descriptor.files = files;
  // Папка сборки едет в архиве пакета: узел берёт файлы из него.
  pkg.files = Array.from(new Set([...(pkg.files ?? []), descriptor.root]));
  fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
} else {
  descriptor.html = fs.readFileSync(frameFile, 'utf8');
}
fs.writeFileSync(mainFile, JSON.stringify(descriptor) + '\n');
NODE
  log "frontend: изолированная рамка ${DIST_DIR:-$FRAME_FILE} → ${MAIN_FILE}"
  if [[ -n "$DIST_DIR" ]]; then
    # Файлы сборки обязаны попасть в архив npm: узел берёт их только из
    # архива. npm исключает файлы по .gitignore вложенной папки даже при поле
    # files (frontend/.gitignore с dist) — такой пакет вышел бы без фронта, и
    # узел отклонил бы его после подписки. Сверка — до публикации.
    PACKED_JSON="$(npm pack --dry-run --json --ignore-scripts 2>/dev/null)" || { log "frontend FAILED: npm pack --dry-run не выполнен"; exit 1; }
    MISSING="$(PACKED_JSON="$PACKED_JSON" node - "$MAIN_FILE" <<'NODE'
const fs = require('fs');
const descriptor = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const packed = new Set(JSON.parse(process.env.PACKED_JSON)[0].files.map((f) => f.path));
const missing = Object.keys(descriptor.files).map((f) => `${descriptor.root}/${f}`).filter((f) => !packed.has(f));
process.stdout.write(missing.slice(0, 5).join(' ') + (missing.length > 5 ? ` … всего ${missing.length}` : ''));
NODE
)"
    [[ -z "$MISSING" ]] || { log "frontend FAILED: файлов сборки нет в архиве npm: ${MISSING} — проверьте .gitignore и .npmignore в ${DIST_DIR%/*} (npm исключает по ним даже при поле files)"; exit 1; }
    log "frontend: все файлы сборки в архиве npm"
  fi
elif [[ -f "$MAIN_FILE" ]]; then
  # Стол подключает фронт только рамкой (решение владельца 29.11.2026):
  # сценарий install.js выполнялся бы в окне стола с доступом к ключу пайщика.
  # Выпуск отказывает сразу — иначе пакет вышел бы, а стол его не показал.
  log "frontend FAILED: ${MAIN_FILE} без coopenomics.frontend.dist либо .frame — стол подключает фронт только изолированной рамкой; укажите папку сборки в coopenomics.frontend.dist"
  exit 1
fi
SHA=""
# Хэш считает node: утилиты sha256sum на macOS нет.
[[ -f "$MAIN_FILE" ]] && SHA="$(node -e "process.stdout.write(require('crypto').createHash('sha256').update(require('fs').readFileSync(process.argv[1])).digest('hex'))" "$MAIN_FILE")"
node - "$PKG_NAME" "$PKG_VERSION" "$SHA" "$IMAGE_REF" <<'NODE'
const fs = require('fs');
const [name, version, sha, image] = process.argv.slice(2);
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
pkg.coopenomics ??= {};
if (sha) {
  pkg.coopenomics.frontend = {
    ...(pkg.coopenomics.frontend ?? {}),
    tarball: `${name}@${version}`,
    installSha256: sha,
  };
}
if (image) pkg.coopenomics.backend.image = image;
fs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
NODE
[[ -n "$SHA" ]] && log "manifest: ${PKG_NAME}@${PKG_VERSION} installSha256=${SHA:0:12}…"
[[ -n "$IMAGE_REF" ]] && log "manifest: backend image ${IMAGE_REF}"

# --- Сведение схемы приложения со схемой ядра ---------------------------------
# Оркестратор узла сводит подграф приложения с подграфом ядра; приложение,
# чья схема не сводится, он исключает, и каждый запрос рамки получает ошибку
# (03.12.2026, «Кооперативный участок» 0.1.0). Здесь та же сводка до выпуска:
# схему приложения печатает SDK внутри собранного образа (те же зависимости,
# что на узле), схему ядра кладёт в набор релиз mono. Отказ останавливает
# выпуск. SKIP_SCHEMA_CHECK=1 — только для разбора: узел такой выпуск не сведёт.
check_subgraph() {
  [[ "${SKIP_SCHEMA_CHECK:-0}" == "1" ]] && { log "schema: SKIP_SCHEMA_CHECK=1 — сведение со схемой ядра не проверено"; return 0; }
  local core="${KIT_DIR}/core/core.subgraph.graphql"
  # Набор из чекаута mono (Blackbox, стенды): схема ядра — файл сборки, в git
  # её нет. Генератор контроллера печатает её без базы, по собранным пакетам
  # рабочей области. В npm-пакет набора схему кладёт выпуск mono (release.yaml).
  local controller_dir="${KIT_DIR}/../controller"
  if [[ ! -f "$core" && -f "${controller_dir}/scripts/generate-schema.ts" ]]; then
    log "schema: схемы ядра в наборе нет — генерирую из чекаута mono (pnpm run generate-schema)"
    if ! (cd "$controller_dir" && pnpm run generate-schema >&2); then
      log "schema FAILED: генерация схемы ядра не прошла"
      exit 1
    fi
  fi
  if [[ ! -f "$core" ]]; then
    log "schema FAILED: в наборе нет схемы ядра ${core}. В чекауте mono: pnpm -F @coopenomics/controller run generate-schema"
    exit 1
  fi
  local app_module="${APP_MODULE:-dist/app.module.js}"
  # Печать схемы берётся из SDK набора и монтируется в образ: так проверяются
  # и образы на SDK без печати схемы (до 2026.12.3). Печать пользуется
  # пакетами Nest самого приложения; `@graphql-tools/utils` в образе может
  # лежать только вложенной зависимостью — путь к нему задаёт NODE_PATH.
  local sdk_dir
  if ! sdk_dir="$(cd "$KIT_DIR" && node -p "require('path').dirname(require.resolve('@coopenomics/extension-sdk/package.json'))" 2>/dev/null)" \
    || [[ ! -f "${sdk_dir}/dist/graphql/print-subgraph.js" ]]; then
    log "schema FAILED: в наборе нет @coopenomics/extension-sdk с печатью схемы — переустановите @coopenomics/app-kit"
    exit 1
  fi
  local workdir out
  workdir="$(docker image inspect --format '{{.Config.WorkingDir}}' "$IMAGE_REF")"
  workdir="${workdir:-/}"
  if ! out="$(docker run --rm \
      -v "${sdk_dir}/dist/graphql/print-subgraph.js:${workdir%/}/.subgraph-printer/print-subgraph.js:ro" \
      -v "${sdk_dir}/dist/graphql/subgraph-sdl.js:${workdir%/}/.subgraph-printer/subgraph-sdl.js:ro" \
      --entrypoint sh "$IMAGE_REF" -c '
        utils="$(find node_modules -path "*@graphql-tools/utils/package.json" 2>/dev/null | grep -v "@9\.\|utils@9" | head -1)"
        [ -n "$utils" ] && export NODE_PATH="$(cd "$(dirname "$utils")/../.." && pwd)"
        exec node .subgraph-printer/print-subgraph.js "$0"' "$app_module" 2>&1)"; then
    log "schema FAILED: схема приложения не построена (${app_module}, переменная APP_MODULE):"
    printf '%s\n' "$out" | tail -8 >&2
    exit 1
  fi
  local app_sdl; app_sdl="$(mktemp)"
  sed -n '/-----SUBGRAPH_SDL_BEGIN-----/,/-----SUBGRAPH_SDL_END-----/p' <<<"$out" | sed '1d;$d' > "$app_sdl"
  if [[ ! -s "$app_sdl" ]]; then
    log "schema FAILED: печать схемы не вернула схему"; rm -f "$app_sdl"; exit 1
  fi
  if ! node "${KIT_DIR}/scripts/check-subgraph.mjs" "$core" "$app_sdl" "$PKG_NAME" >&2; then
    rm -f "$app_sdl"
    log "schema FAILED: схема приложения не сводится со схемой ядра — выпуск остановлен"
    exit 1
  fi
  rm -f "$app_sdl"
  log "schema: ${PKG_NAME}@${PKG_VERSION} сводится со схемой ядра"
}

# --- исходники приложения: храповик правил платформы (check-app-source.mjs) --
if [[ -d backend/src ]]; then
  if ! node "${KIT_DIR}/scripts/check-app-source.mjs" "$PACKAGE_DIR" >&2; then
    log "source FAILED: исходники нарушают правила платформы — выпуск остановлен"
    exit 1
  fi
fi

# --- 2. docker-образ бэкенда -----------------------------------------------
if [[ -n "$IMAGE_REF" && "${SKIP_IMAGE:-0}" != "1" ]]; then
  if ! docker info >/dev/null 2>&1; then
    log "image FAILED: docker не отвечает — запустите Docker Desktop (OrbStack, colima) и повторите"
    exit 1
  fi
  IMAGE_CONTEXT="${IMAGE_CONTEXT:-backend}"
  if [[ -n "${IMAGE_SOURCE:-}" ]]; then
    docker tag "$IMAGE_SOURCE" "$IMAGE_REF"
    log "image: ${IMAGE_SOURCE} → ${IMAGE_REF}"
  elif [[ -f "${IMAGE_CONTEXT}/Dockerfile" ]]; then
    log "image: docker build ${IMAGE_CONTEXT} → ${IMAGE_REF}"
    # shellcheck disable=SC2086 — аргументы сборки передаются словами
    docker build --platform "${IMAGE_PLATFORM:-linux/amd64}" ${DOCKER_BUILD_ARGS---provenance=false --sbom=false} -t "$IMAGE_REF" "$IMAGE_CONTEXT" >&2
  else
    log "image FAILED: нет ${IMAGE_CONTEXT}/Dockerfile и не задан IMAGE_SOURCE"; exit 1
  fi
  check_subgraph
  # Учётные данные docker — во временной папке: ключ издателя не остаётся
  # в ~/.docker/config.json раннера.
  DOCKER_CONFIG_DIR="$(mktemp -d)"
  trap 'rm -rf "$DOCKER_CONFIG_DIR"' EXIT
  # С временной папкой настроек docker теряет выбранный контекст (Docker
  # Desktop, OrbStack, colima) — адрес демона берётся из текущего контекста.
  if [[ -z "${DOCKER_HOST:-}" ]]; then
    DOCKER_HOST="$(docker context inspect -f '{{.Endpoints.docker.Host}}' 2>/dev/null || true)"
    [[ -n "$DOCKER_HOST" ]] && export DOCKER_HOST
  fi
  printf '%s' "$CATALOG_PUBLISHER_TOKEN" \
    | docker --config "$DOCKER_CONFIG_DIR" login "$REGISTRY_HOST" -u publisher --password-stdin >/dev/null 2>&1 \
    || { log "image FAILED: каталог отклонил ключ издателя (docker login ${REGISTRY_HOST})"; exit 1; }
  set +e
  PUSH_OUT="$(docker --config "$DOCKER_CONFIG_DIR" push "$IMAGE_REF" 2>&1)"
  PUSH_RC=$?
  set -e
  rm -rf "$DOCKER_CONFIG_DIR"; trap - EXIT
  if [[ $PUSH_RC -ne 0 ]]; then
    log "image FAILED:"; printf '%s\n' "$PUSH_OUT" | tail -5 >&2; exit $PUSH_RC
  fi
  log "image: ${IMAGE_REF} ok ($(grep -oE 'sha256:[a-f0-9]{64}' <<<"$PUSH_OUT" | tail -1 | cut -c1-19)…)"
fi

# --- 3. npm publish --------------------------------------------------------
NPMRC="$(mktemp)"
trap 'rm -f "$NPMRC"' EXIT
cat > "$NPMRC" <<RC
${PKG_SCOPE}:registry=${REGISTRY_URL}
//${REGISTRY_KEY}:_authToken=${CATALOG_PUBLISHER_TOKEN}
RC
set +e
# Реестр и файл настроек — ключами командной строки: они важнее переменных
# окружения. `npx @coopenomics/app-kit` передаёт дочерним процессам свою
# npm_config_userconfig (~/.npmrc), и она перекрывала NPM_CONFIG_USERCONFIG —
# пакет уходил на registry.npmjs.org с ENEEDAUTH (CI app-greetings, 01.12.2026).
PUBLISH_OUT="$(npm publish --userconfig "$NPMRC" --registry "$REGISTRY_URL" --access public --ignore-scripts 2>&1)"
PUBLISH_RC=$?
set -e
if [[ $PUBLISH_RC -ne 0 ]]; then
  if grep -qiE '409|conflict|already published|cannot publish over' <<<"$PUBLISH_OUT"; then
    log "publish: ${PKG_NAME}@${PKG_VERSION} already in registry — continuing"
  else
    log "publish FAILED:"; printf '%s\n' "$PUBLISH_OUT" >&2; exit $PUBLISH_RC
  fi
else
  log "publish: ${PKG_NAME}@${PKG_VERSION} ok"
fi

[[ "${SKIP_RELEASE:-0}" == "1" ]] && { log "SKIP_RELEASE=1 — done"; exit 0; }

# --- 4. POST /v1/releases --------------------------------------------------
BRIEF="${RELEASE_BRIEF:-$(git log -1 --pretty=%s 2>/dev/null || echo "release ${PKG_VERSION}")}"
REQUEST_ID="$(node -e "process.stdout.write(require('crypto').randomUUID())")"
BODY="$(node -e 'console.log(JSON.stringify({request_id:process.argv[1],package_id:process.argv[2],version:process.argv[3],brief:process.argv[4].slice(0,2000)}))' "$REQUEST_ID" "$PKG_NAME" "$PKG_VERSION" "$BRIEF")"
RESP="$(curl -sS -w '\n%{http_code}' -X POST "${CATALOG_URL}/v1/releases" \
  -H "Authorization: Bearer ${CATALOG_PUBLISHER_TOKEN}" \
  -H 'Content-Type: application/json' --data "$BODY")"
CODE="${RESP##*$'\n'}"; RESP_BODY="${RESP%$'\n'*}"
case "$CODE" in
  202)
    OUTCOME="$(node -pe 'JSON.parse(process.argv[1]).outcome' "$RESP_BODY")"
    log "release: ${PKG_NAME}@${PKG_VERSION} → ${OUTCOME}"
    if [[ "$OUTCOME" == "queued" ]]; then
      log "waiting for moderation on the operator's developer desk: first release of the package, or the update asks for new core ports / chain actions"
    fi
    ;;
  409)
    log "release: ${PKG_NAME}@${PKG_VERSION} already submitted — nothing to do"
    ;;
  *)
    log "release FAILED (HTTP ${CODE}):"; printf '%s\n' "$RESP_BODY" >&2; exit 1
    ;;
esac
