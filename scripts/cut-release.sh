#!/bin/bash
set -e

# Режет релиз на ТЕКУЩЕЙ ветке (решение ant 04.09.2026). Версия бампается ОДИН раз
# (lerna) и дальше едет вверх по fast-forward в testnet/main без повторных бампов и
# merge — отсюда ноль конфликтов (см. scripts/RELEASE.md).
#
# Раньше скрипт делал `git checkout dev` и резал строго там. Это молча уводило с
# рабочей ветки: человек резал релиз, стоя на feature-ветке, получал версию на dev, а
# следующий `promote.sh testnet` отправлял в контур HEAD — то есть dev, а не то, что
# он собирался выкатить. Теперь ветку выбирает тот, кто режет.
#
# Обычный путь остаётся прежним: режем на dev. Ветка нужна, когда на стенд надо
# выкатить feature-ветку целиком (проверка эпика в контуре до слияния).
#
# Сам по себе cut НЕ деплоит: CI триггерится push'ем в testnet/main, не в ветку.
# Деплой запускается промоушном: scripts/promote.sh testnet → scripts/promote.sh main.

git fetch origin

BRANCH="$(git rev-parse --abbrev-ref HEAD)"

# Ветки окружений — цели промоушна, а не источник релиза: бамп на них разорвал бы
# fast-forward-модель (testnet и main обязаны оставаться указателями на историю веток).
case "$BRANCH" in
  HEAD)
    echo "Отсоединённый HEAD: встаньте на ветку, релиз режется на ней." >&2
    exit 1
    ;;
  testnet | main)
    echo "На ветке окружения «$BRANCH» релиз не режут — это цель промоушна." >&2
    echo "Встаньте на dev или на свою feature-ветку и повторите." >&2
    exit 1
    ;;
esac

# Незакоммиченные правки уехали бы в релизный коммит lerna незамеченными.
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Есть незакоммиченные изменения — закоммитьте или спрячьте их перед нарезкой:" >&2
  git status --short --untracked-files=no >&2
  exit 1
fi

# Режем от свежей вершины: иначе lerna запушит бамп поверх устаревшей ветки и упрётся
# в non-fast-forward уже после того, как проставит тег локально.
if git show-ref --verify --quiet "refs/remotes/origin/$BRANCH"; then
  git pull --ff-only origin "$BRANCH"
fi

# Номер — semver платформы v3 (решение владельца 06.12.2026, blago C28-1): одна
# версия на все пакеты, образы и тег выкладки. Каждый выпуск — новая последняя
# цифра (3.2.0 → 3.2.1 → 3.2.2), сколько бы в нём ни было feat (слово владельца
# 08.12.2026). Средняя и первая цифры растут только по слову владельца:
#   pnpm run cut minor    # 3.2.7 → 3.3.0
#   pnpm run cut major    # 3.2.7 → 4.0.0
# Модуль же дописывает раздел выпуска в начало CHANGELOG.md.
BUMP="${1:-}"
if [ -n "$BUMP" ] && [ "$BUMP" != "major" ] && [ "$BUMP" != "minor" ]; then
  echo "Вид выпуска «$BUMP» неизвестен: по умолчанию растёт последняя цифра, «minor» — средняя, «major» — первая (только по слову владельца)." >&2
  exit 1
fi

START_SHA="$(git rev-parse HEAD)"
VERSION="v$(node scripts/lib/release-version.mjs cut $BUMP)"

# Журнал — отдельным коммитом до коммита lerna: lerna не режет выпуск из грязного
# дерева. Отказ lerna откатывает этот коммит — повтор не задвоит раздел.
git add CHANGELOG.md
CHANGELOG_MSG="[C28-1][@ant] docs: журнал изменений $VERSION — история выпуска для пайщиков и разработчиков приложений"
git commit -q -m "$CHANGELOG_MSG"
trap 'if [ "$(git rev-parse HEAD~1 2>/dev/null)" = "$START_SHA" ]; then git reset -q --hard "$START_SHA"; echo "Выпуск не состоялся: коммит журнала откатан." >&2; fi' ERR

echo "Режем релиз на ветке $BRANCH: $VERSION"
if [ "$BRANCH" != "dev" ]; then
  echo "Ветка не dev — этот релиз живёт вне основной истории; в main его промоутить только осознанно."
fi

# lerna сам бампит все package.json + lerna.json, коммитит chore(release): publish,
# вешает тег и пушит текущую ветку. Тег нужен как маркер версии и для GitHub Release —
# триггером деплоя он больше НЕ является (деплой по push в ветку окружения).
# Номер выпуска получают всегда только компоненты платформы, которые в npm не
# публикуются (ядро, стол, оркестратор, мигратор, контракты): по нему узел
# пишет свою версию и стол предлагает обновить страницу. Библиотеки для
# приложений (SDK, ui-kit, innercoop…) получают новый номер, только если их код
# изменился с прошлого выпуска (правки README и тестов — lerna.json,
# ignoreChanges). Иначе каждый выпуск mono выпускал «новые» библиотеки с тем же
# кодом и тянул за собой выпуск всех приложений (487-69, слово владельца
# 08.12.2026).
PLATFORM="$(node -e "const fs=require('fs');console.log(fs.readdirSync('components').map(d=>'components/'+d+'/package.json').filter(f=>fs.existsSync(f)).map(f=>JSON.parse(fs.readFileSync(f,'utf8'))).filter(p=>p.private&&p.name).map(p=>p.name).join(','))")"
lerna version "${VERSION#v}" --yes --no-push=false --no-git-tag-version=false --force-publish="$PLATFORM"

echo
echo "Готово. Версия $VERSION закоммичена на ветке $BRANCH."
echo "Дальше: scripts/promote.sh testnet   (staging-деплой)"
echo "потом:  scripts/promote.sh main       (production-деплой + npm publish + доки)"
