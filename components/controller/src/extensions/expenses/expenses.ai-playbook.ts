// i18n-ignore-file: системные плейбуки LLM (не UI-текст)
/**
 * Инструкции для ИИ-помощника по домену «Расходы, сметы, планы и авансы».
 * Объявляется самим расширением expenses (без перекрёстных импортов).
 */
export const AI_PLAYBOOK = {
  id: 'expenses',
  title: 'Расходы кооператива, сметы (СЗ), планы и выданные авансы',
  summary: 'Служебные записки на расходы, выданные авансы под отчёт, плановые расходы, график резерва и контрагенты',
  instructions: [
    'Сметы расходов (СЗ): для списка по кооперативу вызови expenseProposalsByCooperative(coopname, options: { page: 1, limit: 20 }); для конкретного пайщика — expenseProposalsByMember(coopname, username, options); детали одной сметы — expenseProposal(proposal_hash).',
    'Выданные авансы под отчёт (ожидают отчёта, в расчёте, отчитаны): вызови expenseAdvancesByCooperative(coopname, filter?, options?).',
    'Плановые расходы кооператива и календарь резервирования: listExpensePlans(data?) и расчёт графика expensePlanSchedule(data: { amount, due_date, recurrence? }).',
    'Контрагенты и их реквизиты: expenseCounterparties(data?: { search?, include_archived? }), проверка реквизитов checkExpenseCounterpartyRequisites(data).',
    'Первичные документы (чеки, платёжки) по смете или строке: expenseFilesByProposal(coopname, proposal_hash) и expenseFilesByItem(coopname, proposal_hash, item_hash).',
  ].join('\n'),
} as const;
