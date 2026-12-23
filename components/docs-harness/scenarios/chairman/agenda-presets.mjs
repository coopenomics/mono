// Сценарий: пресеты предложений повестки совета.
import { openChairman } from '../../lib/chairman.mjs';
export const meta = { mode: 'docs', feature: 'chairman.presets', title: 'Пресеты предложений', docPath: 'new/chairman/agenda-presets.md',
  assetsDir: 'assets/new/chairman/agenda-presets', role: 'chairman' };
export default async ({ page, context, shot }) => {
  await openChairman(page, context, 'agenda-presets');
  await shot(page, '01-presets', 'Пресеты предложений повестки: готовые вопросы для совета. Пресет собирает документы предложения по шаблону.');
  const create = page.locator('button:has-text("Сгенерировать")').first();
  if (await create.isVisible().catch(() => false)) {
    await create.click();
    const dialog = page.locator('.q-dialog').filter({ hasText: 'Предложение повестки' }).last();
    await dialog.waitFor({ state: 'visible', timeout: 60000 });
    await page.waitForTimeout(800);
    await shot(page, '02-dialog', 'Предложение повестки: вопрос на повестке и проект решения. Кнопка «Создать предложение» ставит вопрос в повестку совета.');
    await page.keyboard.press('Escape');
  }
};
