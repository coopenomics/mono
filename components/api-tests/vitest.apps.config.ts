/**
 * Сквозные тесты приложений каталога (фаза apps-test сценария two-coop,
 * scripts/blackbox/two-coop-e2e.sh).
 *
 * Тесты лежат в репозитории приложения, в папке e2e/ (решение владельца
 * 03.12.2026): они меняются вместе с приложением. Стенд копирует папку в
 * src/apps/<приложение>/ и запускает её против узла partner1, где приложение
 * установлено из каталога. Помощники стенда тест импортирует из
 * `@coopenomics/stand` — это src/core этого пакета: вход, свежий пайщик,
 * GraphQL, ожидание, документы.
 *
 * Адреса узла — переменными окружения (API_URL — шлюз partner1, BACKEND_URL —
 * его /backend для публичных адресов приложений, COOPNAME, TEST_EMAIL
 * председателя). Подготовка — src/stand/apps-setup.ts.
 */
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@coopenomics/stand': fileURLToPath(new URL('./src/core/index.ts', import.meta.url)),
    },
  },
  test: {
    include: ['src/apps/**/*.test.ts'],
    globalSetup: ['src/stand/apps-setup.ts'],
    testTimeout: 240_000,
    hookTimeout: 240_000,
    // Одна цепь и одна база узла на все файлы — строго по очереди, как
    // основной набор.
    fileParallelism: false,
    sequence: { concurrent: false },
  },
})
