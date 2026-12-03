import { UseGuards } from '@nestjs/common';
import { Args, Query, Resolver } from '@nestjs/graphql';
import {
  GqlJwtAuthGuard,
  PaginationInputDTO,
  RequireRight,
  RightsGuard,
  createPaginationResult,
  type PaginationResult,
} from '@coopenomics/extension-kit';
import { PowerOfAttorneyDTO, PowerOfAttorneyFilterInputDTO } from '../dto/power-of-attorney.dto';
import { PowersOfAttorneyService } from '../services/powers-of-attorney.service';

const paginatedPowersOfAttorneyResult = createPaginationResult(PowerOfAttorneyDTO, 'PaginatedPowersOfAttorney');

/** Реестр доверенностей кооператива: вкладка «Доверенности» реестра документов стола совета. */
@Resolver()
export class PowersOfAttorneyResolver {
  constructor(private readonly powersOfAttorney: PowersOfAttorneyService) {}

  @Query(() => paginatedPowersOfAttorneyResult, {
    name: 'getPowersOfAttorney',
    description: 'Реестр доверенностей кооператива',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('PowerOfAttorney', ['read:own', 'read:all'], { owner: 'filter.holder' })
  async getPowersOfAttorney(
    @Args('filter', { type: () => PowerOfAttorneyFilterInputDTO }) filter: PowerOfAttorneyFilterInputDTO,
    @Args('options', { nullable: true }) options?: PaginationInputDTO
  ): Promise<PaginationResult<PowerOfAttorneyDTO>> {
    return this.powersOfAttorney.listDTO(filter, options);
  }
}
