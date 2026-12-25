// Сценарий: реестр общих собраний пайщиков и созыв собрания.

import { env, loginAsChairman } from '../../lib/harness.mjs';
import { openPage, settleAfterLogin } from '../../lib/edu.mjs';

export const meta = {
  mode: 'docs',
  feature: 'soviet.meets',
  title: 'Реестр собраний',
  docPath: 'new/council/meetings.md',
  assetsDir: 'assets/new/council/meetings',
  role: 'chairman',
};

const SOVIET = (p) => `${env.APP_PREFIX}/${env.COOPNAME}/soviet/${p}`;

export default async ({ page, context, shot, expect }) => {
  await loginAsChairman(page, context);
  await settleAfterLogin(page);
  await openPage(page, SOVIET('meets'), null);
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2000);
  await shot(page, '01-registry', 'Реестр общих собраний пайщиков: собрания с датой, состоянием и повесткой. Кнопка «Собрание» с плюсом в шапке созывает новое собрание.');

  const create = page.locator('#header-actions-host button').filter({ hasText: 'Собрание' }).first();
  await expect(create, 'кнопка «Собрание» в шапке не найдена').toBeVisible({ timeout: 30000 });
  await create.click();
  await page.waitForSelector('.meet-wizard', { timeout: 15000 });
  await page.waitForTimeout(1000);
  await shot(page, '02-create', 'Созыв общего собрания: первый шаг «Параметры собрания» — тип, председатель, секретарь, даты открытия и закрытия, дополнительная информация для пайщиков; дальше шаги «Повестка» и «Проверка и созыв».');
  await page.locator('.meet-wizard button[aria-label="Закрыть"]').first().click().catch(() => {});
  await page.locator('.meet-wizard').waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
};
