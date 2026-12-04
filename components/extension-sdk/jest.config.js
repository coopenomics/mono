/**
 * Jest SDK приложений: спеки лежат рядом с кодом (`*.spec.ts`). До 04.12.2026
 * CI их не запускал; теперь их запускает `scripts/run-unit-tests.mjs`.
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  moduleFileExtensions: ['ts', 'js', 'json'],
};
