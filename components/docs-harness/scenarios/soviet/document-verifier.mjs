// Сценарий: локальный верификатор документов кооператива — вкладка
// «Верификатор документов» в реестре документов стола совета.
//
// Берём настоящий пакет документов из реестра (кнопка «Скачать пакет» →
// ZIP с PDF, .coopsig и manifest.json), загружаем его в верификатор и снимаем
// экран до загрузки и отчёт по проверкам C1–C6. Проверки C1–C5 идут в браузере,
// C6 — запросом к локальному индексу ключей узла.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { env, loginAsChairman } from '../../lib/harness.mjs';
import { openPage, settleAfterLogin } from '../../lib/edu.mjs';

export const meta = {
  mode: 'docs',
  feature: 'soviet.document-verifier',
  title: 'Верификатор документов',
  docPath: 'new/council/document-verifier.md',
  assetsDir: 'assets/new/council/document-verifier',
  role: 'chairman',
  prepare: ['soviet:01-template'],
};

const SOVIET = (p) => `${env.APP_PREFIX}/${env.COOPNAME}/soviet/${p}`;

export default async ({ page, context, shot, expect }) => {
  await loginAsChairman(page, context);
  await settleAfterLogin(page);

  // Настоящий подписанный пакет документа из реестра: клик по иконке «Скачать пакет»
  // собирает ZIP локально в браузере и отдаёт его как файл загрузки. Берём
  // подписанное согласие с политикой обработки данных, а не первую строку:
  // после вынесения редакции шаблона на совет вверху может лежать ещё не
  // подписанный проект, который верификатор закономерно забракует.
  await openPage(page, SOVIET('documents'), 'Документы');
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  const signedRow = page
    .locator('.document-row')
    .filter({ hasText: 'политики обработки конфиденциальных данных' })
    .first();
  const downloadButton = signedRow.locator('button[aria-label="Скачать пакет"]').first();
  await expect(downloadButton, 'в реестре документов нет подписанного согласия с кнопкой скачивания пакета').toBeVisible({ timeout: 30000 });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    downloadButton.click(),
  ]);
  const archivePath = path.join(os.tmpdir(), `doc-verifier-${Date.now()}.zip`);
  await download.saveAs(archivePath);

  await openPage(page, SOVIET('documents/verifier'), 'Верификатор документов');
  await page.waitForSelector('.doc-verifier .file-uploader__drop', { timeout: 30000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await shot(
    page,
    '01-upload',
    'Верификатор документов на столе совета: сверху сводка локального индекса ключей (аккаунты и записи истории ключей, состояние синхронизации), ниже — зона загрузки ZIP-архива пакета либо пары файлов .pdf и .coopsig. Проверка идёт в браузере, файлы документа на сервер не передаются.',
  );

  await page.locator('.doc-verifier .file-uploader__native').first().setInputFiles(archivePath);
  await page.waitForSelector('.verifier-report', { timeout: 90000 });
  await page.waitForTimeout(1200);
  await page.locator('.verifier-report').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot(
    page,
    '02-report',
    'Отчёт по документу из пакета: вердикт «Документ подлинный», подписанты и дата подписания, проверки C1–C6 — целостность PDF, хэш метаданных, композитный хэш, криптографическая подпись, сертификат подписанта и принадлежность ключа аккаунту на момент подписания. Кнопки «Печать отчёта» и «Новая проверка» — над отчётом.',
    {
      expect: async (p) => {
        await expect(p.locator('.verifier-report').first()).toBeVisible({ timeout: 30000 });
      },
    },
  );

  fs.rmSync(archivePath, { force: true });
};
