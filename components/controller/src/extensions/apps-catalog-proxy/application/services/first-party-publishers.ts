/**
 * Первые приложения платформы — пакеты, вынесенные из ядра mono в каталог
 * (487-42). Их издатель — кооператив, которому принадлежит scope пакета
 * (`@voskhod/…` — ВОСХОД), и узел этого кооператива сам назначает председателя
 * издателем при включении стола разработчика. Так пакет сразу виден в «Моих
 * пакетах» на стендах, testnet и проде: председатель назначает цену и выпуск
 * проходит модерацию без ручной регистрации.
 *
 * Новый пакет из ядра дописывается в перечень FIRST_PARTY_PACKAGES одной строкой.
 */
export const FIRST_PARTY_PACKAGES: readonly string[] = ['@voskhod/greetings'];

/** Пакеты перечня в scope кооператива узла. */
export function firstPartyPackagesOf(coopname: string, packages: readonly string[] = FIRST_PARTY_PACKAGES): string[] {
  return packages.filter((packageId) => packageId.startsWith(`@${coopname}/`));
}
