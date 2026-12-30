/**
 * Порт проверки решения общего собрания для force-recovery (CoopID, Story 6.9).
 *
 * Решение общего собрания — это не просто строка из 64 hex-символов: в цепи оно
 * существует действием `meet::newgdecision` (в транзакции подписания протокола
 * председателем), а принятые вопросы должны быть видны в журнале. Порт отдаёт
 * разобранное решение по идентификатору транзакции; политику проверки (кооператив,
 * кворум, упоминание пайщика) держит приложение.
 */

export const FORCE_RECOVERY_ASSEMBLY_PORT = Symbol('ForceRecoveryAssemblyPort');

/** Принятый вопрос собрания с раскрытыми текстами (хеши уже заменены текстами из chain_texts). */
export interface ForceRecoveryAssemblyQuestion {
  number?: number;
  title?: string;
  decision?: string;
  context?: string;
}

/** Решение общего собрания, найденное по транзакции в журнале действий цепи. */
export interface ForceRecoveryAssemblyDecision {
  txId: string;
  coopname: string;
  quorumPassed: boolean;
  /** Только вопросы с `accepted = true`. */
  acceptedQuestions: ForceRecoveryAssemblyQuestion[];
}

export interface IForceRecoveryAssemblyVerifier {
  /** Решение собрания из транзакции txId или null, если в транзакции нет `meet::newgdecision`. */
  findByTransactionId(txId: string): Promise<ForceRecoveryAssemblyDecision | null>;
}
