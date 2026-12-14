// i18n-ignore-file: системные плейбуки LLM (не UI-текст)
/**
 * Инструкции для ИИ-помощника по домену «Бухгалтерия и отчётность».
 * Объявляется самим расширением reports (без перекрёстных импортов).
 */
export const AI_PLAYBOOK = {
  id: 'reports',
  title: 'Бухгалтерия, реестр процессов, проводки, фонды и отчётность',
  summary: 'Процессы ledger2, проводки Дт/Кт, остатки счетов, фонды кооператива, календарь отчётов и удержанный налог',
  instructions: [
    'Реестр процессов и проводки по конкретному процессу:',
    '  1) Вызови reportsProcesses(filter: { coopname, processType?, username? }, pagination: { page: 1, limit: 20 }) и ОБЯЗАТЕЛЬНО запроси поле processHash (полный hex-64 хэш).',
    '  2) Для просмотра проводок Дт/Кт по процессу вызови reportsLedgerPostings(input: { coopname, processHash }) — передавай полный hex-64 processHash из шага 1, не укороченный.',
    '  3) Для деталей операций/кошельков по процессу вызови reportsLedgerHistory(input: { coopname, processHash }) или reportsProcess(hash: processHash, coopname) и reportsProcessContent(hash: processHash, coopname, process_type).',
    'Остатки по счетам плана счетов и кошелькам кооператива: reportsLedgerAccounts(coopname) и reportsLedgerWallets(coopname). Примечание: id счетов хранятся ×1000 (51000 = счёт 51, 76000 = счёт 76, 86000 = счёт 86) — форматирование приводится автоматически.',
    'Фонды кооператива: reportsFunds(input) и история движений reportsFundHistory(input).',
    'Отчётность и календарь сдачи: getReportCalendar(year), getAvailableReports(), getReportHistory(filter?), getReportRequisites(), checkReportReadiness(reportType).',
    'Удержанный налог к перечислению: getWithheldTaxState() и getWithheldTaxPayments().',
  ].join('\n'),
} as const;
