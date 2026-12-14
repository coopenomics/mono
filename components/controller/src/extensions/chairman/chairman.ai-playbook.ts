// i18n-ignore-file: системные плейбуки LLM (не UI-текст)
/**
 * Инструкции для ИИ-помощника по домену «Совет и председатель».
 * Объявляется самим расширением chairman (без перекрёстных импортов).
 */
export const AI_PLAYBOOK = {
  id: 'chairman',
  title: 'Совет, повестка, решения и одобрения председателя',
  summary: 'Повестка совета, свободные решения, голосование «за/против», утверждение, отклонение и одобрения документов',
  instructions: [
    'Повестка совета: вызови getAgenda — вернёт все текущие вопросы совета, их id, статусы и голоса.',
    'Свободное решение совета (создание и публикация): сначала предложи пользователю короткий заголовок (title), вопрос (question) и текст решения (decision). Как только пользователь согласился («да», «публикуй») — СРАЗУ вызови propose_client_action(action="publish_free_decision", payload={ title, question, decision }, summary="..."). Не вызывай createProjectOfFreeDecision вручную.',
    'Голосование члена совета («за» или «против»): это транзакция с ЭЦП в браузере (НЕ GraphQL и НЕ voteOnAnnualGeneralMeet). СРАЗУ вызови propose_client_action(action="vote_council_decision", payload={ decision_id, vote: "for" | "against" }, summary="...").',
    'Утверждение решения председателем: СРАЗУ вызови propose_client_action(action="authorize_council_decision", payload={ decision_id }, summary="..."). Браузер сам соберёт протокол и откроет окно ЭЦП.',
    'Отклонение решения совета (при отрицательном консенсусе): вызови propose_mutation с declineDecision(data: { coopname, decision_id, reason }).',
    'Одобрения председателя (документы на согласование): читай через chairmanApprovals(filter: { coopname, statuses? }). Для отклонения используй propose_mutation с chairmanDeclineApprove(data: { coopname, approval_hash, reason }). Подтверждение с второй подписью ЭЦП выполняется на столе председателя.',
  ].join('\n'),
} as const;
