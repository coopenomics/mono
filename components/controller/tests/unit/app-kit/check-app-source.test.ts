import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Правила исходников приложения каталога до выпуска (`app-kit check`,
 * `components/app-kit/scripts/check-app-source.mjs`). Правила держат то, что
 * агент повторяет в каждом новом приложении: отказ только `AppError` с кодом и
 * общий слой из SDK без своей копии (04.12.2026, 487-50).
 */
const SCRIPT = resolve(__dirname, '../../../../app-kit/scripts/check-app-source.mjs');

let app: string;

function source(file: string, text: string): void {
  const path = join(app, 'backend', 'src', file);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

function check(...flags: string[]): { status: number | null; out: string } {
  const run = spawnSync(process.execPath, [SCRIPT, app, ...flags], { encoding: 'utf8' });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), 'app-kit-check-'));
  source('app.module.ts', "import { AppPlatformModule, AppError } from '@coopenomics/extension-sdk';\n");
});

afterEach(() => rmSync(app, { recursive: true, force: true }));

describe('app-kit check — правила исходников приложения', () => {
  it('[apps.app-kit-check.happy.01] приложение на общем слое SDK проходит', () => {
    expect(check().status).toBe(0);
  });

  it('[apps.app-kit-check.break.01] своя копия слоя — выпуск остановлен с указанием места', () => {
    source('platform/app-error.ts', 'export class AppError extends GraphQLError {}\n');
    source('platform/kit.ts', 'export class RightsGuard {}\nexport function hasRight() {}\n');
    source('platform/logger.ts', 'class ContainerLogger implements ILoggerPort {}\n');
    source('platform/live.ts', 'export class LiveChangesPlugin implements KyselyPlugin {}\n');
    const result = check();
    expect(result.status).toBe(1);
    expect(result.out).toContain('local-platform');
    expect(result.out).toContain('было 0, стало 5');
    expect(result.out).toContain('backend/src/platform/app-error.ts:1');
  });

  it('[apps.app-kit-check.break.02] исключение Nest вместо AppError — выпуск остановлен', () => {
    source('cards.service.ts', "throw new NotFoundException('нет карты');\n");
    const result = check();
    expect(result.status).toBe(1);
    expect(result.out).toContain('nest-exception');
  });

  it('[apps.app-kit-check.side.01] снимок пропускает прежний долг, рост долга — отказ', () => {
    source('platform/app-error.ts', 'export class AppError extends GraphQLError {}\n');
    expect(check('--update').status).toBe(0);
    expect(JSON.parse(readFileSync(join(app, 'app-kit.baseline.json'), 'utf8'))).toMatchObject({ 'local-platform': 1 });
    expect(check().status).toBe(0);
    source('platform/kit.ts', 'export class RightsGuard {}\n');
    expect(check().status).toBe(1);
    expect(check('--update').status).toBe(1);
  });

  it('[apps.app-kit-check.side.03] новое правило набора: --update записывает его число, рост записанного — отказ', () => {
    writeFileSync(join(app, 'app-kit.baseline.json'), '{ "nest-exception": 0 }\n');
    source('platform/app-error.ts', 'export class AppError extends GraphQLError {}\n');
    expect(check().status).toBe(1);
    expect(check('--update').status).toBe(0);
    expect(JSON.parse(readFileSync(join(app, 'app-kit.baseline.json'), 'utf8'))).toEqual({ 'nest-exception': 0, 'local-platform': 1 });
    source('cards.service.ts', "throw new NotFoundException('нет карты');\n");
    expect(check('--update').status).toBe(1);
  });

  it('[apps.app-kit-check.side.02] наследник AppError и тесты приложения правилом не считаются', () => {
    source('errors.ts', 'export class CardError extends AppError {}\n');
    source('platform/kit.spec.ts', 'class RightsGuard {}\n');
    expect(check().status).toBe(0);
  });
});
