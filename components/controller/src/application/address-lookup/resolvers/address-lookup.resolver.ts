import { Args, Query, Resolver } from '@nestjs/graphql';
import { Throttle } from '@nestjs/throttler';
import { AddressLookupRegistry } from '../address-lookup.registry';
import { AddressSuggestionDTO, SuggestAddressInputDTO } from '../dto/address-lookup.dto';

/**
 * Подсказки адреса для анкеты вступления (C28-106).
 *
 * Анкету заполняет человек без учётной записи, поэтому запросы открыты, а
 * частота ограничена: иначе узел стал бы бесплатным посредником к сервису
 * адресов кооператива. Ключ сервиса остаётся у приложения на сервере.
 */
@Resolver()
export class AddressLookupResolver {
  constructor(private readonly registry: AddressLookupRegistry) {}

  @Query(() => [String], {
    name: 'getAddressLookupCountries',
    description: 'Страны, для которых анкета подсказывает и проверяет адрес по государственному реестру',
  })
  getAddressLookupCountries(): Promise<string[]> {
    return this.registry.countries();
  }

  @Query(() => [AddressSuggestionDTO], {
    name: 'suggestAddress',
    description: 'Подсказки адреса из государственного адресного реестра; пусто — подсказок нет, адрес вводится вручную',
  })
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  suggestAddress(
    @Args('data', { type: () => SuggestAddressInputDTO }) data: SuggestAddressInputDTO
  ): Promise<AddressSuggestionDTO[]> {
    return this.registry.suggest(data.country, data.query);
  }
}
