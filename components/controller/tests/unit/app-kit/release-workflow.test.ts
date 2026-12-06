import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';

/**
 * Конвейер выпуска приложения из шаблона app-kit
 * (`template/.gitea/workflows/release.yml`, 06.12.2026, blago 487-58, находка
 * П8 аудита приложений каталога): 05.12.2026 «Стол заказов» вышел в боевой
 * каталог без действий выплаты в манифесте — тесты шли отдельным конвейером, и
 * выпуск их не ждал. Теперь выпуск зависит от задания проверок.
 */
const TEMPLATE = join(resolve(__dirname, '../../../../app-kit'), 'template', '.gitea', 'workflows', 'release.yml');

type Step = { name?: string; run?: string; if?: string };
type Job = { needs?: string | string[]; steps: Step[] };

const workflow = parse(readFileSync(TEMPLATE, 'utf8')) as { jobs: Record<string, Job> };
const checks = workflow.jobs.checks;
const runs = (checks?.steps ?? []).map((s) => s.run ?? '').join('\n');

describe('шаблон конвейера выпуска приложения — проверки до выпуска (П8)', () => {
  it('[apps.release.checks.happy.01] выпуск ждёт задание проверок', () => {
    expect(checks).toBeDefined();
    expect([workflow.jobs.release.needs].flat()).toContain('checks');
  });

  it('[apps.release.checks.happy.02] проверки — сборка и тесты бэкенда, проверка типов, тесты и сборка фронта', () => {
    expect(runs).toMatch(/has build; then pnpm run build/);
    expect(runs).toMatch(/has test; then pnpm test/);
    expect(runs).toMatch(/has typecheck; then pnpm run typecheck/);
    expect(runs).toMatch(/pnpm run build\s*$/m);
  });

  it('[apps.release.checks.side.01] схема GraphQL фронта сверяется со схемой бэкенда, если фронт её хранит', () => {
    const step = checks.steps.find((s) => (s.run ?? '').includes('print-schema.js'));
    expect(step?.if).toContain("hashFiles('frontend/schema.graphql')");
    expect(step?.run).toContain('diff -u frontend/schema.graphql');
  });

  it('[apps.release.checks.break.01] печать схемы получает заглушки окружения узла — те же, что у печати схемы SDK', () => {
    // 06.12.2026: ku, chatcoop и autoboard падали на «SUBGRAPH_PORT не задан» —
    // модули приложения проверяют окружение узла при загрузке.
    const sdk = readFileSync(join(resolve(__dirname, '../../../../extension-sdk'), 'src', 'graphql', 'print-subgraph.ts'), 'utf8');
    const block = /PRINT_ENV[^{]*\{([^}]*)\}/.exec(sdk)?.[1] ?? '';
    const names = [...block.matchAll(/^\s*([A-Z_]+):/gm)].map((m) => m[1]);
    const step = checks.steps.find((s) => (s.run ?? '').includes('print-schema.js')) as Step & { env?: Record<string, string> };
    expect(names.length).toBeGreaterThan(0);
    expect(Object.keys(step.env ?? {}).sort()).toEqual(names.sort());
  });

  it('[apps.release.checks.side.02] бэкенд проверяется той же версией pnpm, что собирает его образ', () => {
    const dockerfile = readFileSync(join(resolve(__dirname, '../../../../app-kit'), 'template', 'backend', 'Dockerfile'), 'utf8');
    const image = /pnpm@([0-9.]+)/.exec(dockerfile)?.[1];
    const backend = checks.steps.find((s) => (s.name ?? '').startsWith('Бэкенд'));
    expect(image).toBeDefined();
    expect(backend?.run).toContain(`pnpm@${image}`);
  });
});

describe('шаблон конвейера выпуска приложения — срочное исправление (П12)', () => {
  const text = readFileSync(TEMPLATE, 'utf8');
  const on = (parse(text) as { on?: { push?: { branches?: string[] } }; true?: { push?: { branches?: string[] } } });
  const branches = (on.on ?? on.true)?.push?.branches ?? [];

  it('[apps.release.hotfix.happy.03] ветка hotfix/* запускает конвейер и выпускает в тестовый каталог', () => {
    expect(branches).toContain('hotfix/**');
    expect(text).toMatch(/testnet\|hotfix\/\*\) echo "url=https:\/\/catalog-test\.blago\.coop"/);
  });

  it('[apps.release.hotfix.break.02] ветка hotfix/* в боевой каталог не выпускается', () => {
    expect(text).not.toMatch(/main\|hotfix/);
    expect(text).toMatch(/main\)\s+echo "url=https:\/\/catalog\.blago\.coop"/);
  });
});
