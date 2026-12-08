/**
 * Типы подписи документа и голоса совета.
 *
 * Пакет не зависит ни от клиента API ядра (`@coopenomics/sdk`), ни от типов
 * цепи (`cooptypes`): оба меняются почти каждым выпуском, а подпись — редко.
 * Типы описаны по форме полей. Совместимость с типами клиента API ядра
 * (`SignedDigitalDocument`, `SignatureInfo`) и цепи (`IChainDocument2`,
 * `IVotefor`) — структурная: набор полей тот же (487-69, 08.12.2026).
 */

/** Сгенерированный фабрикой документ, который требуется подписать. */
export interface IGeneratedDocument<T = any> {
  /** Хэш содержимого документа. */
  hash: string
  /** Метаданные документа: шаблон, кооператив, параметры. */
  meta: T
  [key: string]: any
}

/** Подпись документа для записи: метаданные подписи строкой JSON. */
export interface ISignatureInfoInput {
  id: number
  meta: string
  public_key: string
  signature: string
  signed_at: string
  signed_hash: string
  signer: string
}

/** Подпись документа в прочитанном документе. */
export interface ISignatureInfo {
  id: number
  meta: any
  public_key: string
  signature: string
  signed_at: string
  signed_hash: string
  signer: string
  /** Проверка подписи узлом. */
  is_valid?: boolean | null
  /** Сертификат подписанта (физическое лицо, предприниматель, организация). */
  signer_certificate?: any
}

/** Подписанный документ: метаданные объектом. */
export interface ISignedDocument {
  version: string
  hash: string
  doc_hash: string
  meta_hash: string
  meta: any
  signatures: ISignatureInfo[]
}

/** Подписанный документ в форме цепи: метаданные строкой JSON. */
export interface ISignedChainDocument {
  version: string
  hash: string
  doc_hash: string
  meta_hash: string
  meta: string
  signatures: ISignatureInfoInput[]
}

/** Данные голоса члена совета для действий `soviet::votefor` и `soviet::voteagainst`. */
export interface IVoteData {
  version: string
  coopname: string
  username: string
  decision_id: number | string
  signed_at: string
  signed_hash: string
  signature: string
  public_key: string
  permission: string
}
