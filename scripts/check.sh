#!/usr/bin/env bash
# Единая точка проверки кодовой базы: один прогон — один вердикт (exit 0/1).
#
# Устройство — два яруса, по-разному строгих:
#
#   Ярус A «границы» — на всю кодовую базу, жёстко.
#     Сюда попадают только правила, которых код УЖЕ придерживается
#     (нарушений ноль), поэтому включение ничего не ломает и ничего не требует
#     чинить. Сегодня это архитектурные границы: ядро не знает про расширения,
#     расширения не ходят друг в друга и в ядро напрямую — только через порты
#     @coopenomics/innercoop (статические импорты ловит eslint, динамические и
#     относительные пути — check-extension-boundaries.mjs); и
#     согласованность реестров имён процессов ledger2 между контрактом,
#     cooptypes и локатором бэкенда (см. check-ledger2-processes.mjs); и
#     плательщик за память в контрактах — только через RamPayer::of, храповиком
#     по снимку долга (см. check-ram-payer.mjs); и текст для пользователя —
#     в словарях i18n, а не в коде: храповик по снимку долга, исправность
#     словарей и типы ключей (см. check-i18n.mjs); и храповик схемы и
#     документации приложений каталога (manifest.json, check-schema-ratchet.py) и
#     голден-кадры документации (golden-assets.json, bin/golden.mjs).
#
#   Ярус B «канон» — только на изменённые файлы, храповиком.
#     Правила, которым старый код массово не соответствует (сложность, размер
#     функций, прямые q-* вместо обёрток канона). Разовая зачистка 185 файлов
#     не нужна: гейт смотрит ровно то, что тронуто в текущей ветке.
#     Сравнение идёт с версией файла из базы, и вердикт роняет только РОСТ
#     числа нарушений. Прежняя пофайловая проверка требовала, чтобы тронутый
#     файл был чист целиком, — на легаси это означало несвязанный рефакторинг
#     при любой правке, и такой гейт обходят. Для нового файла база пуста,
#     поэтому правило работает в полную силу. См. scripts/lib/lint-ratchet.mjs.
#
#   Ярус F «ответ по факту из цепи» — снимок долга, режим «тронул — перевёл»
#     (решение владельца 23.09.2026, scripts/lib/fact-gates.mjs). Три гейта:
#     «пауза вместо факта» — таймер без пометки `// timing: <вид>`;
#     «транзакция мимо факта» — отправка в цепь мимо BlockchainService.transact
#     (жёстко) и паузы после транзакции (долг); «экран без зеркала» — экран
#     грузит данные при открытии без useLiveReload. Файл, изменённый после
#     коммита снимка, обязан быть чист; нетронутые ждут в снимке, их долг не
#     растёт. Снимок только опускается: `node scripts/check-<гейт>.mjs --update`.
#
#   Ярус C «реестр тестов» — на изменённые файлы.
#     Тронул код уже зарегистрированной фичи — обнови её файл в test-registry/.
#     Области, ещё не заведённые в реестр, показываются как долг и вердикт не
#     роняют: реестр наполняется постепенно, а блокировка здесь заставила бы
#     заводить фичи формально, лишь бы прошло. Объём долга — `pnpm registry:audit`.
#
# Прочие накопленные ошибки линта показываются как долг и вердикт не роняют —
# гейт падает только от того, что объявлено гейтом.
#
# Чего эти гейты НЕ делают: они защищают от забывчивости, а не от халтуры.
# Тест, написанный «чтобы позеленело», пройдёт их все. От этого защищает
# только мутационное тестирование — `pnpm mutate:changed`.
#
# Использование:
#   pnpm check                      всё
#   pnpm check:boundaries           только ярус A
#   pnpm check:ledger2              только реестры процессов ledger2
#   pnpm check:fact                 только ярус F (ответ по факту из цепи)
#   pnpm check:i18n                 только текст в словарях i18n
#   pnpm check:changed              ярусы B и C
#   pnpm check:registry             только ярус C
#   pnpm check:docs-ratchet         только храповик схемы и документации приложений
#   pnpm check:golden               только голден-кадры документации
#   CHECK_BASE=origin/dev pnpm check   с какой веткой сравнивать ярус B
#   CHECK_WITH_TESTS=1 pnpm check      добавить юнит-тесты (по умолчанию выключены:
#                                      CLAUDE.md запрещает полный прогон локально)

# Намеренно БЕЗ pipefail: в конвейере `eslint | eslint-gate.mjs` вердикт выносит
# именно фильтр, а не eslint. eslint возвращает 1 при любой ошибке, включая
# накопленный долг вне гейта — с pipefail этот код протекал бы наружу и ронял
# гейт, который как раз обязан такой долг игнорировать.
set -u

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT" || exit 2

GATE="$REPO_ROOT/scripts/lib/eslint-gate.mjs"
MODE="${1:-all}"

GATE_NAMES=()
GATE_RESULTS=()
OVERALL=0

run_gate() {
  local name="$1"
  shift
  echo ""
  echo "▸ $name"
  local started
  started=$(date +%s)

  "$@"
  local code=$?

  local elapsed=$(( $(date +%s) - started ))
  GATE_NAMES+=("$name")
  if [ $code -eq 0 ]; then
    echo "  ✓ пройден (${elapsed}с)"
    GATE_RESULTS+=("ok")
  else
    echo "  ✗ ПРОВАЛЕН (${elapsed}с)"
    GATE_RESULTS+=("fail")
    OVERALL=1
  fi
}

gate_boundaries_controller() {
  ( cd components/controller && pnpm exec eslint "src/**/*.ts" -f json 2>/dev/null ) \
    | node "$GATE" no-restricted-imports
}

gate_boundaries_desktop() {
  ( cd components/desktop && pnpm exec eslint --ext .js,.ts,.vue ./src ./extensions -f json 2>/dev/null ) \
    | node "$GATE" no-restricted-imports
}

gate_extension_boundaries() {
  node "$REPO_ROOT/scripts/check-extension-boundaries.mjs"
}

gate_ai_playbooks() {
  node "$REPO_ROOT/scripts/check-ai-playbooks.mjs"
}

gate_ports_catalog() {
  node "$REPO_ROOT/scripts/generate-ports-catalog.mjs" --check
}

# Возможности платформы для приложений (порты, команды моста, письма) —
# страница сайта документации собирается из кода и сверяется с ним.
gate_capabilities() {
  node "$REPO_ROOT/scripts/generate-capabilities.mjs" --check
}

gate_shared_graphql_types() {
  node "$REPO_ROOT/scripts/check-shared-graphql-types.mjs"
}

gate_docs_schema_ratchet() {
  python3 "$REPO_ROOT/components/docs/check_schema_ratchet.py"
}

gate_golden_assets() {
  node "$REPO_ROOT/components/docs-harness/bin/golden.mjs" --check
}

gate_innercoop_api() {
  node "$REPO_ROOT/scripts/check-innercoop-api.mjs" --check
}

gate_ports_async() {
  node "$REPO_ROOT/scripts/check-ports-async.mjs"
}

gate_changed() {
  bash "$REPO_ROOT/scripts/lint-changed.sh"
}

gate_registry() {
  node "$REPO_ROOT/scripts/check-registry.mjs"
}

gate_registry_external() {
  node "$REPO_ROOT/scripts/check-registry-external.mjs"
}

gate_ledger2_processes() {
  node "$REPO_ROOT/scripts/check-ledger2-processes.mjs"
}

gate_document_integrity() {
  node "$REPO_ROOT/scripts/check-document-integrity.mjs"
}

gate_ram_payer() {
  node "$REPO_ROOT/scripts/check-ram-payer.mjs"
}

gate_timing() {
  node "$REPO_ROOT/scripts/check-timing.mjs"
}

gate_enum_literals() {
  node "$REPO_ROOT/scripts/check-enum-literals.mjs"
}

gate_transact_fact() {
  node "$REPO_ROOT/scripts/check-transact-fact.mjs"
}

gate_live_mirror() {
  node "$REPO_ROOT/scripts/check-live-mirror.mjs"
}

gate_schema_migrations() {
  node "$REPO_ROOT/scripts/check-schema-migrations.mjs"
}

gate_legacy_rights() {
  node "$REPO_ROOT/scripts/check-legacy-rights.mjs"
}

gate_typeorm() {
  node "$REPO_ROOT/scripts/check-typeorm-ratchet.mjs"
}

gate_docs_factory_version() {
  node "$REPO_ROOT/scripts/check-docs-factory-version.mjs"
}

gate_vue_pug() {
  node "$REPO_ROOT/scripts/check-vue-pug.mjs"
}

gate_ui_canon() {
  node "$REPO_ROOT/scripts/check-ui-canon.mjs"
}

gate_desk_commands() {
  node "$REPO_ROOT/scripts/check-desk-commands.mjs"
}

gate_i18n() {
  node "$REPO_ROOT/scripts/check-i18n.mjs"
}

gate_unit_tests() {
  pnpm run test:unit
}

case "$MODE" in
  boundaries)
    run_gate "границы: controller" gate_boundaries_controller
    run_gate "границы: расширения (динамика и относительные пути)" gate_extension_boundaries
    run_gate "границы: desktop" gate_boundaries_desktop
    run_gate "каталог портов" gate_ports_catalog
    run_gate "возможности для приложений" gate_capabilities
    run_gate "общие типы схемы платформы" gate_shared_graphql_types
    run_gate "храповик схемы и документации приложений" gate_docs_schema_ratchet
    run_gate "голден-кадры документации" gate_golden_assets
    run_gate "публичный API контракта" gate_innercoop_api
    run_gate "порты переживут вынос" gate_ports_async
    run_gate "реестры процессов ledger2" gate_ledger2_processes
    run_gate "плательщик памяти в контрактах" gate_ram_payer
    run_gate "целостность подписанных документов" gate_document_integrity
    run_gate "схема базы — только миграциями" gate_schema_migrations
    run_gate "текст в словарях i18n" gate_i18n
    run_gate "команды столов" gate_desk_commands
    run_gate "права на ролях" gate_legacy_rights
    run_gate "шаблоны только на pug" gate_vue_pug
    run_gate "канон UI desktop" gate_ui_canon
    run_gate "версия фабрики документов" gate_docs_factory_version
    run_gate "инструкции расширений для ИИ-помощника" gate_ai_playbooks
    ;;
  ai-playbooks)
    run_gate "инструкции расширений для ИИ-помощника" gate_ai_playbooks
    ;;
  docs-ratchet)
    run_gate "храповик схемы и документации приложений" gate_docs_schema_ratchet
    ;;
  golden)
    run_gate "голден-кадры документации" gate_golden_assets
    ;;
  ledger2)
    run_gate "реестры процессов ledger2" gate_ledger2_processes
    ;;
  fact)
    run_gate "факт: пауза вместо факта" gate_timing
    run_gate "факт: транзакция мимо факта" gate_transact_fact
    run_gate "факт: экран без зеркала" gate_live_mirror
    ;;
  i18n)
    run_gate "текст в словарях i18n" gate_i18n
    ;;
  ui-canon)
    run_gate "канон UI desktop" gate_ui_canon
    ;;
  changed)
    run_gate "канон: изменённые файлы" gate_changed
    run_gate "реестр тестов" gate_registry
    run_gate "реестр тестов: внешний слой" gate_registry_external
    ;;
  registry)
    run_gate "реестр тестов" gate_registry
    run_gate "реестр тестов: внешний слой" gate_registry_external
    ;;
  all)
    run_gate "границы: controller" gate_boundaries_controller
    run_gate "границы: расширения (динамика и относительные пути)" gate_extension_boundaries
    run_gate "границы: desktop" gate_boundaries_desktop
    run_gate "каталог портов" gate_ports_catalog
    run_gate "возможности для приложений" gate_capabilities
    run_gate "общие типы схемы платформы" gate_shared_graphql_types
    run_gate "храповик схемы и документации приложений" gate_docs_schema_ratchet
    run_gate "голден-кадры документации" gate_golden_assets
    run_gate "публичный API контракта" gate_innercoop_api
    run_gate "порты переживут вынос" gate_ports_async
    run_gate "реестры процессов ledger2" gate_ledger2_processes
    run_gate "плательщик памяти в контрактах" gate_ram_payer
    run_gate "целостность подписанных документов" gate_document_integrity
    run_gate "схема базы — только миграциями" gate_schema_migrations
    run_gate "факт: пауза вместо факта" gate_timing
    run_gate "строка вместо перечисления" gate_enum_literals
    run_gate "факт: транзакция мимо факта" gate_transact_fact
    run_gate "факт: экран без зеркала" gate_live_mirror
    run_gate "текст в словарях i18n" gate_i18n
    run_gate "команды столов" gate_desk_commands
    run_gate "права на ролях" gate_legacy_rights
    run_gate "шаблоны только на pug" gate_vue_pug
    run_gate "канон UI desktop" gate_ui_canon
    run_gate "версия фабрики документов" gate_docs_factory_version
    run_gate "инструкции расширений для ИИ-помощника" gate_ai_playbooks
    run_gate "TypeORM только вниз" gate_typeorm
    run_gate "канон: изменённые файлы" gate_changed
    run_gate "реестр тестов" gate_registry
    run_gate "реестр тестов: внешний слой" gate_registry_external
    # Тесты по умолчанию ВЫКЛЮЧЕНЫ намеренно: CLAUDE.md запрещает гонять
    # полный набор локально — живой dev-стек в docker вешает CPU/RAM.
    # В CI и вручную — CHECK_WITH_TESTS=1 pnpm check.
    if [ "${CHECK_WITH_TESTS:-0}" = "1" ]; then
      run_gate "тесты: unit" gate_unit_tests
    fi
    ;;
  *)
    echo "неизвестный режим: $MODE (ожидается all | boundaries | changed | registry | ledger2 | fact | i18n | ui-canon | ai-playbooks | docs-ratchet | golden)" >&2
    exit 2
    ;;
esac

echo ""
echo "─────────────────────────────────────────"
for i in "${!GATE_NAMES[@]}"; do
  if [ "${GATE_RESULTS[$i]}" = "ok" ]; then
    printf '  ✓  %s\n' "${GATE_NAMES[$i]}"
  else
    printf '  ✗  %s\n' "${GATE_NAMES[$i]}"
  fi
done
echo "─────────────────────────────────────────"

if [ $OVERALL -eq 0 ]; then
  echo "ВЕРДИКТ: чисто"
else
  echo "ВЕРДИКТ: есть нарушения"
fi

exit $OVERALL
