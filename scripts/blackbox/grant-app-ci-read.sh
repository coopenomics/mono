#!/usr/bin/env bash
# Доступ стенда блэкбокса к закрытому репозиторию приложения в Gitea (только чтение).
#
# Набор catalog / two-coop клонирует приложения из Gitea тем же ключом, что и
# каталог: секрет CATALOG_DEPLOY_KEY в GitHub, открытая часть — ключ
# развёртывания «github-actions mono blackbox (read-only)» репозитория
# C9S/apps-catalog. Скрипт добавляет эту открытую часть ключом только для
# чтения в репозитории приложений. Новых секретов не нужно; повтор безопасен —
# репозиторий, где ключ уже есть, пропускается.
#
# Вынесли новое приложение — запустите скрипт для его репозитория и впишите
# приложение в scripts/blackbox/two-coop/apps.list.
#
#   scripts/blackbox/grant-app-ci-read.sh app-cardcoop app-chatcoop …
#
# Токен Gitea — GITEA_TOKEN либо первый токен из ~/.config/tea/config.yml.

set -euo pipefail

GITEA="${GITEA_URL:-https://git.coopenomics.world}"
ORG="${GITEA_ORG:-C9S}"
SOURCE_REPO="apps-catalog"
TITLE="github-actions mono blackbox (read-only)"

[ "$#" -gt 0 ] || { echo "использование: $0 <репозиторий> [<репозиторий> …]" >&2; exit 2; }

TOKEN="${GITEA_TOKEN:-$(grep -oE 'token: [A-Za-z0-9]+' "$HOME/.config/tea/config.yml" 2>/dev/null | head -1 | awk '{print $2}')}"
[ -n "$TOKEN" ] || { echo "✗ нет токена Gitea: задайте GITEA_TOKEN" >&2; exit 1; }

api() { curl -sf -H "Authorization: token $TOKEN" -H 'content-type: application/json' "$@"; }

# Открытая часть ключа CI — с каталога, где она заведена.
KEY="$(api "$GITEA/api/v1/repos/$ORG/$SOURCE_REPO/keys" | python3 -c '
import json, sys
keys = [k for k in json.load(sys.stdin) if k["title"] == sys.argv[1]]
print(keys[0]["key"] if keys else "")' "$TITLE")"
[ -n "$KEY" ] || { echo "✗ у $ORG/$SOURCE_REPO нет ключа «$TITLE»" >&2; exit 1; }

for repo in "$@"; do
  have="$(api "$GITEA/api/v1/repos/$ORG/$repo/keys" | python3 -c '
import json, sys
print(any(k["key"].split()[:2] == sys.argv[1].split()[:2] for k in json.load(sys.stdin)))' "$KEY")"
  if [ "$have" = "True" ]; then
    echo "• $ORG/$repo — ключ уже есть"
    continue
  fi
  body="$(python3 -c 'import json, sys; print(json.dumps({"title": sys.argv[1], "key": sys.argv[2], "read_only": True}))' "$TITLE" "$KEY")"
  api -X POST --data "$body" "$GITEA/api/v1/repos/$ORG/$repo/keys" >/dev/null
  echo "✓ $ORG/$repo — ключ CI добавлен (только чтение)"
done
