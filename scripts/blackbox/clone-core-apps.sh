#!/bin/bash
# Клоны приложений ядра (scripts/blackbox/core-apps.list) из Gitea ключом
# только для чтения — для action core-apps и для задачи app-images workflow
# blackbox.yaml, которая собирает их образы один раз на весь запуск (C28-111).
#
# Окружение:
#   CATALOG_DEPLOY_KEY — ключ чтения репозиториев C9S;
#   CORE_APPS_DIR      — куда класть клоны; уже лежащая папка не трогается
#                        (её привезла задача app-images);
#   EXTRA              — репозитории сверх списка, через пробел (repo или repo:ветка).
# Скрипт можно звать с уже заданным GIT_SSH_COMMAND — тогда ключ не нужен.
set -euo pipefail

: "${CORE_APPS_DIR:?укажите CORE_APPS_DIR}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

if [ -z "${GIT_SSH_COMMAND:-}" ]; then
  if [ -z "${CATALOG_DEPLOY_KEY:-}" ]; then
    echo "✗ нет секрета CATALOG_DEPLOY_KEY — ключа чтения репозиториев C9S" >&2
    exit 1
  fi
  tmp="${RUNNER_TEMP:-$(mktemp -d)}"
  k="$tmp/core-apps-key"
  printf '%s\n' "$CATALOG_DEPLOY_KEY" > "$k"
  chmod 600 "$k"
  trap 'rm -f "$k"' EXIT
  echo '[git.coopenomics.world]:222 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAZFWZWnExX5MzcfwAujX1V8UHlgJRfBQUhRngS2IALq' > "$tmp/gitea-known-hosts"
  export GIT_SSH_COMMAND="ssh -F /dev/null -i $k -o IdentitiesOnly=yes -o UserKnownHostsFile=$tmp/gitea-known-hosts -o StrictHostKeyChecking=yes"
fi

mkdir -p "$CORE_APPS_DIR"
clone() {
  local repo="$1" ref="${2:-dev}"
  if [ -d "$CORE_APPS_DIR/$repo" ]; then
    echo "$repo: готовый клон @ $(cat "$CORE_APPS_DIR/$repo/.blackbox-rev" 2>/dev/null || git -C "$CORE_APPS_DIR/$repo" rev-parse --short HEAD 2>/dev/null || echo '?')"
    return 0
  fi
  git clone --depth 1 --branch "$ref" "ssh://git@git.coopenomics.world:222/C9S/${repo}.git" "$CORE_APPS_DIR/$repo"
  git -C "$CORE_APPS_DIR/$repo" rev-parse --short HEAD > "$CORE_APPS_DIR/$repo/.blackbox-rev"
  echo "$repo: $ref @ $(cat "$CORE_APPS_DIR/$repo/.blackbox-rev")"
}
while read -r repo ref; do clone "$repo" "$ref"; done < <(grep -vE '^\s*(#|$)' "$ROOT/scripts/blackbox/core-apps.list")
for e in ${EXTRA:-}; do clone "${e%%:*}" "$([ "$e" != "${e#*:}" ] && echo "${e#*:}")"; done
