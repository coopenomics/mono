#!/bin/sh
# Запуск PostgreSQL узла с правилами входа для приложений каталога (487-42).
#
# Базы приложений живут в PostgreSQL узла (решение владельца 30.11.2026), и
# PostgreSQL стоит в закрытой сети приложений под именем apps-db. Из этой
# сети входят только роли приложений, и только в свою базу:
#
#   host sameuser /^ext_ all  scram-sha-256   роль ext_* — в одноимённую базу
#   host all      /^ext_ all  reject          роль ext_* — больше никуда
#   host all all  $APPS_GATEWAY/32 scram-sha-256   шлюз сети приложений — сам узел
#   host all all  $APPS_SUBNET reject         прочие роли из сети приложений
#
# Третье правило закрывает приложению подбор пароля суперпользователя. Запрет
# суперпользователя по TCP целиком не годится: ядро и службы узла входят в
# базу по сети. Поэтому сеть приложений создаётся с закреплённой подсетью
# (APPS_SUBNET), и правило с ней совпадает всегда.
#
# Шлюз сети приложений (первый адрес подсети) — это сам узел, а не
# приложение. Подключение узла к опубликованному порту 127.0.0.1:<порт> docker
# переправляет в контейнер, и источником бывает адрес шлюза той сети, через
# которую пришёл пакет. Postgres стоит в двух сетях, поэтому миграции CI и
# psql разработчика через 127.0.0.1 то проходили, то получали отказ «pg_hba.conf
# rejects connection for host 10.213.0.1» (Billing E2E, 01.12.2026). Шлюз
# входит по паролю; приложение приходит со своего адреса 10.213.0.x и шлюзом
# назваться не может, порт базы на узле опубликован только на 127.0.0.1.
#
# Правила стоят перед прежним pg_hba.conf тома: остальной вход узла не
# меняется. Файл собирается при каждом запуске контейнера, том не правится.
set -eu

# Первый адрес подсети: адрес сети + 1 (так docker назначает шлюз по
# умолчанию). Пусто — подсеть не задана либо записана не в виде a.b.c.d/n.
apps_gateway() {
  net="${1%/*}"
  case "$net" in
    *.*.*.*) ;;
    *) return 0 ;;
  esac
  last="${net##*.}"
  case "$last" in
    ''|*[!0-9]*) return 0 ;;
  esac
  [ "$last" -lt 255 ] || return 0
  echo "${net%.*}.$((last + 1))"
}

PGDATA="${PGDATA:-/var/lib/postgresql/data}"
HBA_DIR=/etc/postgresql-apps
HBA="$HBA_DIR/pg_hba.conf"
mkdir -p "$HBA_DIR"

{
  echo "# Собран apps-hba-entrypoint.sh при запуске контейнера — правится там."
  echo "host sameuser /^ext_ all scram-sha-256"
  echo "host all /^ext_ all reject"
  if [ -n "${APPS_SUBNET:-}" ]; then
    gateway="$(apps_gateway "$APPS_SUBNET")"
    if [ -n "$gateway" ]; then
      echo "host all all ${gateway}/32 scram-sha-256"
    fi
    echo "host all all ${APPS_SUBNET} reject"
  fi
  if [ -f "$PGDATA/pg_hba.conf" ]; then
    grep -v '^[[:space:]]*#' "$PGDATA/pg_hba.conf" | grep -v '^[[:space:]]*$' || true
  else
    # Первый запуск на пустом томе: правила образа postgres по умолчанию.
    echo "local all all trust"
    echo "host all all ::1/128 trust"
    echo "local replication all trust"
    echo "host replication all 127.0.0.1/32 trust"
    echo "host replication all ::1/128 trust"
    echo "host all all all scram-sha-256"
  fi
} > "$HBA"
chmod 0644 "$HBA"

exec docker-entrypoint.sh "$@" -c "hba_file=$HBA"
