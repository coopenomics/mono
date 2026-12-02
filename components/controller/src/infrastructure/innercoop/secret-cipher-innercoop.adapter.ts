import { Injectable } from '@nestjs/common';
import type { ISecretCipherPort } from '@coopenomics/innercoop';
import { AppSecrets, appSecretsKey } from '@coopenomics/extension-kit';
import config from '~/config/config';
import { encrypt, decrypt } from '~/utils/aes';

/**
 * Реализация `ISecretCipherPort`: ключ кооператива и алгоритм остаются в ядре,
 * ядро отдаёт расширениям только операции над строкой.
 */
@Injectable()
export class SecretCipherInnercoopAdapter implements ISecretCipherPort {
  encrypt(plaintext: string): string {
    return encrypt(plaintext);
  }

  decrypt(ciphertext: string): string {
    return decrypt(ciphertext);
  }

  /**
   * Ключ приложения выводится той же формулой, что у оркестратора
   * (`@coopenomics/extension-sdk/secrets`): иначе наследник не расшифровал бы
   * перенесённое.
   */
  resealForApp(ciphertext: string, packageId: string): string {
    return new AppSecrets(appSecretsKey(config.server_secret, packageId)).seal(decrypt(ciphertext));
  }
}
