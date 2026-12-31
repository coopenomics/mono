/**
 * Наследники расширений, снятых из ядра (06.12.2026, задача 12 заключения
 * аудита приложений каталога).
 *
 * Расширение ядра стало приложением каталога; строка расширения в реестре
 * расширений узла осталась. По этому перечню ядро связывает строку
 * расширения с пакетом-наследником: права пайщика на столы пакета (хук прав
 * расширения), объявления наследника в реестрах ядра (шаги совета,
 * документы, оферта, программа).
 *
 * Перенос данных расширений в приложения (порты `legacyData.*`, перечень
 * таблиц, перешифровка ключей, установка наследника без председателя) снят
 * после сверки всех активных узлов 06.12.2026. Неактивный кооператив перед
 * возвращением в работу переносится отдельно: код переноса — в истории git
 * (`legacy-data.service.ts`, `legacy-heirs.service.ts`, 02–06.12.2026).
 */
export interface HeirExtension {
  /** Пакеты каталога — наследники расширения. */
  heirs: readonly string[];
  /** Разрешить запрос публичных прав стола для неавторизованного гостя (например, каталог курсов). */
  allowGuestGrants?: boolean;
}

/** Перечень по имени расширения ядра. */
export const HEIR_EXTENSIONS: Readonly<Record<string, HeirExtension>> = {
  /** «Стол связи». */
  chatcoop: { heirs: ['@voskhod/chatcoop'] },
  /** «Робот совета». */
  robot: { heirs: ['@voskhod/autoboard'] },
  /** «Кооперативный участок». */
  trustee: { heirs: ['@voskhod/ku'] },
  /** «Карта кооператора». */
  cardcoop: { heirs: ['@voskhod/cardcoop'] },
  /** «Стол заказов». */
  market: { heirs: ['@voskhod/marketplace'] },
  /** «Стол образования». */
  edubridge: { heirs: ['@voskhod/edubridge'], allowGuestGrants: true },
  /** «Благорост». */
  capital: { heirs: ['@voskhod/capital'] },
  /** «Робот Сбер-платежей» — приложение «Сберкасса». */
  sberkassa: { heirs: ['@voskhod/sberkassa'] },
};

/** Имя расширения, наследником которого назван пакет; `null` — пакет не наследник. */
export function heirExtensionOf(packageId: string): string | null {
  for (const [extension, data] of Object.entries(HEIR_EXTENSIONS)) {
    if (data.heirs.includes(packageId)) return extension;
  }
  return null;
}
