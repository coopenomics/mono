// Сценарий: карта графа федерации, реестр прямых связей и правая панель управления через Совет.
import { loginAsChairman } from '../../lib/harness.mjs';
import { openPage, settleAfterLogin } from '../../lib/edu.mjs';
import {
  ensureFederationEnabled,
  FED,
  seedFederationDemoData,
} from '../../lib/federation.mjs';

export const meta = {
  mode: 'docs',
  feature: 'federation.graph-and-links',
  title: 'Карта федерации и управление связями',
  docPath: 'new/federation/graph-and-links.md',
  assetsDir: 'assets/new/federation/graph-and-links',
  role: 'chairman',
};

export default async ({ page, context, shot, expect }) => {
  await loginAsChairman(page, context);
  await settleAfterLogin(page);

  await ensureFederationEnabled();
  seedFederationDemoData();

  await openPage(page, FED('graph'), 'Прямые рёбра нашего кооператива');
  await page.waitForSelector('.federation-graph-canvas', { timeout: 20000 });
  await page.waitForTimeout(1500);
  await shot(
    page,
    '01-graph',
    'Карта федерации: карточки показателей, интерактивный граф связей и таблица прямых рёбер.',
  );

  await openPage(page, FED('links'), 'ПК «Рассвет»');
  await page.waitForTimeout(1200);
  await shot(
    page,
    '02-links',
    'Реестр прямых связей: фильтры по статусу, поиск, версии протокола, приложения и обязательства.',
  );

  const row = page.locator('tbody tr').filter({ hasText: 'ПК «Рассвет»' }).first();
  await expect(row, 'в таблице связей нет строки ПК «Рассвет»').toBeVisible({ timeout: 15000 });
  await row.click();
  await page.waitForSelector('.link-governance', { timeout: 15000 });
  await page.waitForTimeout(900);
  await shot(
    page,
    '03-link-drawer',
    'Правая панель федеративной связи: параметры ребра, подключённые приложения и блок управления через Совет.',
  );
};
