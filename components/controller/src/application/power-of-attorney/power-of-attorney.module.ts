import { Module } from '@nestjs/common';
import { CoreRightsModule } from '../rights/core-rights.module';
import { PowersOfAttorneyResolver } from './resolvers/powers-of-attorney.resolver';
import { PowersOfAttorneyService } from './services/powers-of-attorney.service';

/**
 * Реестр доверенностей кооператива (решение владельца 03.12.2026). Сервис
 * отдаётся портами: Столу заказов — `POWERS_OF_ATTORNEY_PORT` (истёкшие
 * полномочия), приложениям — удалённый порт `powersOfAttorney`. Биндинг —
 * в `innercoop-bridge.module.ts`.
 */
@Module({
  imports: [CoreRightsModule],
  providers: [PowersOfAttorneyService, PowersOfAttorneyResolver],
  exports: [PowersOfAttorneyService],
})
export class PowerOfAttorneyModule {}
