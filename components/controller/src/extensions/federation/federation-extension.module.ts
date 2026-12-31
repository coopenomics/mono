import './i18n';
import { Module } from '@nestjs/common';
import { APP_RIGHTS, RightsGuard } from '@coopenomics/extension-kit';
import { FederationRights } from './application/access/federation-rights';
import { FederationExtension } from './federation.extension';

/**
 * Модуль встроенного приложения ядра «Федерация».
 *
 * Не импортирует `~/...` контроллера; права (`FederationRights`) и
 * жизненный цикл (`FederationExtension`) экспортируются для composition root.
 */
@Module({
  imports: [],
  providers: [
    FederationExtension,
    FederationRights,
    { provide: APP_RIGHTS, useExisting: FederationRights },
    RightsGuard,
  ],
  exports: [FederationExtension, FederationRights],
})
export class FederationExtensionModule {
  constructor(private readonly federationExtension: FederationExtension) {}

  async initialize(): Promise<void> {
    await this.federationExtension.initialize();
  }
}
