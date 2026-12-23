import { Registry } from '@coopenomics/docs-templates';

/**
 * Название документа по типу (номеру шаблона) из реестра шаблонов фабрики —
 * текущая редакция названия, а не текст, вписанный в документ при генерации.
 * Переименование шаблона в фабрике сразу доходит до всех документов реестра.
 * Исключение — свободные решения (599): у каждого свой предмет в meta.title,
 * который нельзя затирать общим именем шаблона.
 */
const TITLES: ReadonlyMap<number, string> = new Map(
  Object.values(Registry as Record<string, { registry_id?: number; title?: string }>)
    .filter((entry) => typeof entry?.registry_id === 'number' && !!entry.title)
    .map((entry) => [entry.registry_id as number, entry.title as string])
);

const CUSTOM_TITLE_REGISTRY_IDS = new Set<number>([Registry.ProjectFreeDecision.registry_id]);

/** Убирает служебный хвост имени файла фабрики (` - ... - DD.MM.YYYY HH:mm.pdf`). */
export function cleanDocumentTitle(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/\s*-\s*[^-]*-\s*\d{2}\.\d{2}\.\d{4}(?:\s+\d{2}:\d{2})?\.pdf$/i, '')
    .replace(/\.pdf$/i, '')
    .trim();
}

/** Название по номеру шаблона; для свободных решений сохраняет заголовок предмета. */
export function documentTitle(
  registryId: number | null | undefined,
  fallback = '',
  customTitle?: string | null
): string {
  const cleanedCustom = cleanDocumentTitle(customTitle);
  const cleanedFallback = cleanDocumentTitle(fallback);

  if (registryId != null && CUSTOM_TITLE_REGISTRY_IDS.has(registryId)) {
    return cleanedCustom || cleanedFallback || TITLES.get(registryId) || '';
  }

  return (registryId != null && TITLES.get(registryId)) || cleanedCustom || cleanedFallback;
}
