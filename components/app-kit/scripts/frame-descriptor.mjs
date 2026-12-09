#!/usr/bin/env node
/**
 * Описатель фронта приложения (install.js) — один для выпуска и для режима
 * разработки (`app-kit dev`). Стол показывает фронт приложения в рамке и сам
 * его не выполняет: описатель несёт рабочий стол, его страницы и вид фронта.
 *
 *  - выпуск (scripts/catalog-release.sh): `node frame-descriptor.mjs <frame> <dist> <main>` —
 *    описатель с перечнем файлов сборки и их sha256 пишется в <main>, папка
 *    сборки добавляется в поле files манифеста;
 *  - режим разработки: `frameDescriptor(pkg, { dev: true })` — входной файл
 *    `index.html` отдаёт dev-сервер Vite, перечня файлов нет.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Пределы карточек кошельков — те же, что проверяет стол
 * (desktop/src/widgets/IsolatedAppFrame/model/descriptor.ts). Стол отклоняет
 * описатель с неверной карточкой целиком, и приложение пропадает из меню без
 * видимой ошибки (стенд 5, 09.12.2026: описание в 95 знаков). Проверка здесь
 * останавливает режим разработки и выпуск с понятным сообщением.
 */
const WALLET_CARDS_MAX = 12;
const WALLET_TEXT_MAX = 80;

/** Ошибки карточек кошельков манифеста; пустой список — карточки годятся. */
export function walletCardErrors(cards) {
  if (cards === undefined) return [];
  if (!Array.isArray(cards)) return ['coopenomics.frontend.walletCards — не список'];
  const errors = [];
  if (cards.length > WALLET_CARDS_MAX) errors.push(`walletCards: ${cards.length} карточек, предел ${WALLET_CARDS_MAX}`);
  cards.forEach((card, index) => {
    const where = `walletCards[${index}]${typeof card?.wallet === 'string' ? ` (${card.wallet})` : ''}`;
    if (typeof card?.wallet !== 'string' || card.wallet.trim() === '') errors.push(`${where}: нет имени кошелька wallet`);
    for (const field of ['title', 'description']) {
      const value = card?.[field];
      if (value === undefined && field === 'description') continue;
      const text = typeof value === 'string' ? value.trim() : '';
      if (text.length === 0) errors.push(`${where}.${field}: пусто`);
      else if (text.length > WALLET_TEXT_MAX) errors.push(`${where}.${field}: ${text.length} знаков, предел ${WALLET_TEXT_MAX}`);
    }
  });
  return errors;
}

/** Описатель без файлов сборки: столы, страницы, операции, места на экранах стола. */
export function frameDescriptor(pkg) {
  const frontend = pkg.coopenomics?.frontend ?? {};
  const cardErrors = walletCardErrors(frontend.walletCards);
  if (cardErrors.length > 0) {
    throw new Error(`Карточки кошельков манифеста не примет стол:\n  - ${cardErrors.join('\n  - ')}`);
  }
  const short = pkg.name.includes('/') ? pkg.name.split('/')[1] : pkg.name;
  // Стол рамки: страницы передаются как есть, вместе с правом страницы `requires`.
  const frameWorkspace = (workspace) => ({
    name: workspace.name ?? short,
    title: workspace.title ?? short,
    icon: workspace.icon ?? 'extension',
    ...(Array.isArray(workspace.pages) ? { pages: workspace.pages } : {}),
    ...(typeof workspace.access === 'string' ? { access: workspace.access } : {}),
  });
  // Несколько столов (`frontend.workspaces`, 487-46): первый повторяется в
  // `workspace` — стол прежней версии подключит хотя бы его.
  const workspaces = Array.isArray(frontend.workspaces) ? frontend.workspaces.map(frameWorkspace) : null;
  return {
    coopenomicsFrontend: 'frame',
    // Название приложения — заголовок группы его столов в переключателе стола.
    ...(typeof pkg.coopenomics?.title === 'string' && pkg.coopenomics.title.trim() ? { appTitle: pkg.coopenomics.title.trim() } : {}),
    workspace: workspaces ? workspaces[0] : frameWorkspace(frontend.workspace ?? {}),
    ...(workspaces ? { workspaces } : {}),
    // Операции ядра, которые рамка выполняет через стол токеном пайщика (487-46).
    ...(Array.isArray(frontend.coreOperations) ? { coreOperations: frontend.coreOperations } : {}),
    // Таблицы цепи, которые рамка слушает командой `watch` (487-46).
    ...(Array.isArray(frontend.chainTables) ? { chainTables: frontend.chainTables } : {}),
    // Места приложения на экранах стола ядра (487-46): вкладки страницы участка
    // и окна поверх стола; число у пункта меню — поле `badge` страницы.
    ...(Array.isArray(frontend.branchTabs) ? { branchTabs: frontend.branchTabs } : {}),
    ...(Array.isArray(frontend.overlays) ? { overlays: frontend.overlays } : {}),
    // Кошельки приложения на странице кошелька пайщика (487-51): стол рисует
    // карточки и сам берёт остатки у ядра.
    ...(Array.isArray(frontend.walletCards) ? { walletCards: frontend.walletCards } : {}),
  };
}

/** Описатель для режима разработки: входной файл отдаёт dev-сервер Vite. */
export function devFrameDescriptor(pkg) {
  return { ...frameDescriptor(pkg), entry: 'index.html' };
}

/** sha256 каждого файла папки сборки: путь от папки → хэш. */
function distFiles(distDir) {
  const files = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const rel = relative(distDir, full).split(sep).join('/');
        files[rel] = createHash('sha256').update(readFileSync(full)).digest('hex');
      }
    }
  };
  walk(distDir);
  return files;
}

/** Выпуск: описатель с файлами сборки либо одной страницей пишется в mainFile. */
function writeReleaseDescriptor(frameFile, distDir, mainFile) {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const descriptor = frameDescriptor(pkg);
  if (distDir) {
    descriptor.root = distDir.replace(/\/+$/, '');
    descriptor.entry = 'index.html';
    descriptor.files = distFiles(distDir);
    // Папка сборки едет в архиве пакета: узел берёт файлы из него.
    pkg.files = Array.from(new Set([...(pkg.files ?? []), descriptor.root]));
    writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
  } else {
    descriptor.html = readFileSync(frameFile, 'utf8');
  }
  writeFileSync(mainFile, JSON.stringify(descriptor) + '\n');
}

// Запуск командой (выпуск), а не импорт: путь сценария сверяется без ссылок.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [frameFile, distDir, mainFile] = process.argv.slice(2);
  writeReleaseDescriptor(frameFile, distDir, mainFile);
}
