import { Module } from '@nestjs/common';
import { AddressLookupResolver } from './resolvers/address-lookup.resolver';

/**
 * Подсказки и проверка адреса анкеты (C28-106). Реестр поставщиков глобальный
 * (`AddressLookupRegistryModule`): в него пишет приложение каталога через порт,
 * читают этот резолвер и регистрация.
 */
@Module({
  providers: [AddressLookupResolver],
})
export class AddressLookupModule {}
