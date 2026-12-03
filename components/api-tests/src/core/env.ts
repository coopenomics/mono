/**
 * Адреса стенда. На раннере CI их выставляет scripts/blackbox/stack.sh, на
 * dev-стенде по умолчанию — порты extra_reboot.sh.
 */
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

export const API_URL = process.env.API_URL || 'http://127.0.0.1:2998/v1/graphql'
/**
 * Адрес /backend узла: публичные адреса ядра и приложений (лента ICS, вебхуки).
 * По умолчанию — сервер GraphQL без пути /v1/graphql.
 */
export const BACKEND_URL = (process.env.BACKEND_URL || API_URL.replace(/\/v1\/graphql$/, '')).replace(/\/$/, '')
export const CHAIN_URL = process.env.CHAIN_URL || 'http://127.0.0.1:8888'
export const COOP = process.env.COOPNAME || 'voskhod'

/** Ключ, который boot выдаёт председателю и членам совета стенда. */
export const DEFAULT_WIF = process.env.TEST_WIF || process.env.EOSIO_PRV_KEY || '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'

export const REPO_ROOT = process.env.REPO_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

/**
 * Шлюз GraphQL узла — схема ядра вместе с установленными приложениями каталога
 * (оркестратор, порт 4000). Операции приложений (autoboardJournal и др.) ядро
 * не отвечает, их читают через шлюз. Без GATEWAY_URL — API_URL.
 */
export const GATEWAY_URL = process.env.GATEWAY_URL || API_URL
