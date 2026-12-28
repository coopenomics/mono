import { PublicKey } from '@wharfkit/antelope';

/**
 * Приводит публичный ключ secp256k1 к каноническому виду (`PUB_K1_...`),
 * чтобы один и тот же ключ в форматах `EOS...` и `PUB_K1_...` совпадал при сравнении.
 * Для невалидной строки возвращает исходное значение.
 */
export function canonicalPublicKey(key: string): string {
  try {
    return PublicKey.from(key).toString();
  } catch {
    return key;
  }
}
