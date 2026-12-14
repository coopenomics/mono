#!/usr/bin/env node
/**
 * Храповик инструкций расширений для ИИ-помощника (Ярус A).
 *
 * Каждое расширение в `components/controller/src/extensions/<ext>/` обязано явно
 * заявить `<ext>.ai-playbook.ts`, экспортирующий:
 *   - либо `export const AI_PLAYBOOK = { id, title, summary, instructions }`
 *     (и тогда оно обязано быть подключено в `extensions/ai-playbooks.registry.ts`),
 *   - либо явный отказ `export const AI_PLAYBOOK_NONE = '<причина>'`.
 *
 * Цель: ни одно новое приложение не сможет незаметно пройти проверку без
 * инструктирования ИИ-помощника (либо явного обоснования, почему инструкции не требуются).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const EXT_ROOT = path.join(REPO_ROOT, 'components/controller/src/extensions');
const REGISTRY_PATH = path.join(EXT_ROOT, 'ai-playbooks.registry.ts');

const errors = [];
const extDirs = fs
  .readdirSync(EXT_ROOT, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();

let registryContent = '';
if (!fs.existsSync(REGISTRY_PATH)) {
  errors.push(`Отсутствует единый реестр плейбуков: ${path.relative(REPO_ROOT, REGISTRY_PATH)}`);
} else {
  registryContent = fs.readFileSync(REGISTRY_PATH, 'utf8');
}

let activeCount = 0;
let optOutCount = 0;

for (const ext of extDirs) {
  const playbookFile = path.join(EXT_ROOT, ext, `${ext}.ai-playbook.ts`);
  const relPath = path.relative(REPO_ROOT, playbookFile);

  if (!fs.existsSync(playbookFile)) {
    errors.push(
      `Расширение «${ext}» не имеет файла ${relPath}. ` +
        `Добавьте AI_PLAYBOOK (инструкции агенту) или явный отказ AI_PLAYBOOK_NONE = '<причина>'.`
    );
    continue;
  }

  const content = fs.readFileSync(playbookFile, 'utf8');
  const hasPlaybook = /export\s+const\s+AI_PLAYBOOK\s*=/.test(content);
  const hasOptOut = /export\s+const\s+AI_PLAYBOOK_NONE\s*=\s*['"`][^'"`]{8,}['"`]/.test(content);

  if (!hasPlaybook && !hasOptOut) {
    errors.push(
      `Файл ${relPath} не экспортирует ни AI_PLAYBOOK, ни AI_PLAYBOOK_NONE (с непустой причиной).`
    );
    continue;
  }

  if (hasPlaybook) {
    activeCount += 1;
    for (const field of ['id:', 'title:', 'summary:', 'instructions:']) {
      if (!content.includes(field)) {
        errors.push(`Файл ${relPath}: в AI_PLAYBOOK отсутствует обязательное поле «${field.slice(0, -1)}».`);
      }
    }
    const importMarker = `./${ext}/${ext}.ai-playbook`;
    if (registryContent && !registryContent.includes(importMarker)) {
      errors.push(
        `Плейбук ${relPath} не зарегистрирован в ${path.relative(REPO_ROOT, REGISTRY_PATH)} (нет импорта '${importMarker}').`
      );
    }
  } else {
    optOutCount += 1;
  }
}

if (errors.length > 0) {
  console.error('✗ Проверка инструкций расширений для ИИ-помощника провалена:\n');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `✓ Проверено расширений: ${extDirs.length} (с плейбуками: ${activeCount}, явный отказ: ${optOutCount})`
);
