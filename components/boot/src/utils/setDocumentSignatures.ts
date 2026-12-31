import { fakeDocument, signedDocument } from '../tests/shared/fakeDocument'

/**
 * Устанавливает подписи документа на основе массива имен аккаунтов
 * @param usernames массив имен аккаунтов для подписи документа
 * @param hash хэш документа — от него считается signed_hash подписи
 * @returns документ с подписями
 *
 * С 17.09.2026 контракты сверяют подпись с ключом аккаунта подписанта
 * (`verify_signer_keys_or_fail`). Пайщиков стенда `addUser` заводит ключом
 * `EOSIO_PRV_KEY`, поэтому подпись берётся из той же фикстуры `signedDocument`
 * для нужного хэша: контракт сверяет `signed_hash` с `hash` и `signed_at`.
 */
export function setDocumentSignatures(usernames: string[], hash: string = fakeDocument.doc_hash) {
  const base = signedDocument(hash)
  const [signature] = base.signatures

  return {
    ...base,
    signatures: usernames.map((username, index) => ({
      ...signature,
      id: index + 1,
      signer: username,
    })),
  }
}
