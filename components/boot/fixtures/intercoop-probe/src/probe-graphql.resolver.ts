import { Query, Resolver } from '@nestjs/graphql';

@Resolver()
export class ProbeGraphqlResolver {
  @Query(() => String, {
    name: 'intercoopProbeStatus',
    description: 'Проверка доступности тестового приложения федерации',
  })
  intercoopProbeStatus(): string {
    return `ok:${process.env.COOPNAME ?? 'probe'}`;
  }
}
