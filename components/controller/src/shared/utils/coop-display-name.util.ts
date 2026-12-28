export interface CooperativeDisplayParts {
  short_abbr: string;
  name: string;
}

export interface CooperativeNameSources {
  vars?: { shortAbbr?: string | null; short_abbr?: string | null; name?: string | null } | null;
  organization?: { short_name?: string | null; full_name?: string | null } | null;
}

/**
 * Проверяет, что значение не пусто и не совпадает с техническим именем
 * аккаунта кооператива (`coopname`) без учёта регистра.
 */
export function isOfficialCoopName(value: string | null | undefined, coopname?: string | null): value is string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) return false;
  if (coopname && trimmed.toLowerCase() === coopname.trim().toLowerCase()) return false;
  return true;
}

/**
 * Официальное отображаемое наименование кооператива для пользовательских уведомлений.
 *
 * Порядок источников: `organization.short_name` → `organization.full_name` →
 * `vars.short_abbr + vars.name`. Технический `coopname` не возвращается никогда.
 */
export function resolveCooperativeDisplayName(
  coopname: string | null | undefined,
  sources: CooperativeNameSources
): string {
  const shortName = sources.organization?.short_name;
  if (isOfficialCoopName(shortName, coopname)) return shortName.trim();

  const fullName = sources.organization?.full_name;
  if (isOfficialCoopName(fullName, coopname)) return fullName.trim();

  const varsName = sources.vars?.name;
  if (isOfficialCoopName(varsName, coopname)) {
    const abbr = (sources.vars?.shortAbbr ?? sources.vars?.short_abbr ?? '').trim();
    return [abbr, varsName.trim()].filter(Boolean).join(' ');
  }

  return '';
}

/**
 * Составное наименование кооператива (`short_abbr` + `name`) для шаблонов уведомлений.
 *
 * Приоритет — `vars` (`shortAbbr`/`short_abbr` + `name`), если `name` заполнено и не
 * равно техническому `coopname`. Иначе берёт наименование организации с пустым
 * `short_abbr`, чтобы не дублировать аббревиатуру («ПК ПК «ВОСХОД»»).
 */
export function resolveCooperativeNameParts(
  coopname: string | null | undefined,
  sources: CooperativeNameSources
): CooperativeDisplayParts {
  const varsName = sources.vars?.name;
  if (isOfficialCoopName(varsName, coopname)) {
    const abbr = (sources.vars?.shortAbbr ?? sources.vars?.short_abbr ?? '').trim();
    return { short_abbr: abbr, name: varsName.trim() };
  }

  const orgName = resolveCooperativeDisplayName(coopname, { organization: sources.organization });
  if (orgName) return { short_abbr: '', name: orgName };

  return { short_abbr: '', name: '' };
}
