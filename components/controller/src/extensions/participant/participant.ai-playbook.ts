// i18n-ignore-file: системные плейбуки LLM (не UI-текст)
/**
 * Инструкции для ИИ-помощника по домену «Пайщики, кошелёк и общие собрания».
 * Объявляется самим расширением participant (без перекрёстных импортов).
 */
export const AI_PLAYBOOK = {
  id: 'participant',
  title: 'Пайщики, кошелёк, взносы и общие собрания',
  summary: 'Проверка участия пайщика в общем собрании, балансы и движения кошелька, поиск пайщиков и заявок на возврат',
  instructions: [
    'Общие собрания: вызови getMeets(data: { coopname }) для списка всех собраний или getMeet(data: { coopname, hash }) для одного собрания.',
    'Как проверить, участвовал ли конкретный пайщик (username) в общем собрании:',
    '  - Для текущего пользователя проверь processing.isVoted и processing.participation (canVote, canNotify, branchVoted).',
    '  - Для любого конкретного пайщика (если известен только ФИО — сначала найди его username через searchPrivateAccounts или getAccounts) проверь его вхождение в массивы processing.questions[].voters_for, voters_against, voters_abstained (голосование) и в processing.meet.notified_users (подтверждение уведомления).',
    '  - Если собрание уже завершено (статус processed), в агрегате остаются только итоговые счётчики (signed_ballots, quorum_percent, quorum_passed, results) без поимённых списков — прямо сообщи об этом пользователю.',
    'Кошелёк и взносы пайщика: getUserWallets(username, coopname), getProgramWallets(filter: { coopname, username? }), движения getMyWalletMovements(data: { coopname, username, page: 1, limit: 20 }), ожидающие выплаты getMyPendingPayouts(data: { coopname, username }).',
    'Реестр пайщиков: getAccounts(data?, options: { page: 1, limit: 50 }), getAccount(data: { username }), поиск по ФИО/ИНН/организации — searchPrivateAccounts(data).',
  ].join('\n'),
} as const;
