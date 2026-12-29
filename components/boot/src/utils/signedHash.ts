import { createHash } from 'node:crypto'

/**
 * Вычисляет дайджест подписи документа по канону SDK и контрактов:
 * `sha256(hash_hex_lower || signed_at)`.
 */
export function computeSignedHash(hash: string, signedAt: string): string {
  return createHash('sha256').update(hash.toLowerCase() + signedAt).digest('hex')
}
