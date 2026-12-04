import { Inject, UseGuards } from '@nestjs/common';
import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  CurrentUser,
  ExtensionAccessGuard,
  RequireRight,
  RightsGuard,
  loadExtensionConfig,
  type ExtensionIdentity,
} from '@coopenomics/extension-sdk';
import {
  CHAIN_PORT,
  COOPERATIVE_VARS_PORT,
  DOCUMENT_PORT,
  type IChainPort,
  type ICooperativeVarsPort,
  type IDocumentPort,
} from '@coopenomics/innercoop';
import {
  ExampleappCooperative,
  ExampleappDraftDocument,
  ExampleappSignProbe,
} from './core-demo.types';

/**
 * Действие цепи для пробы подписи. Заявлено в манифесте пакета
 * (`coopenomics.chainActions`); другое действие ядро отклонит.
 */
const PROBE_ACTION = { account: 'eosio', name: 'refund' } as const;

/**
 * Работа с ядром по сети — образец для вынесенного приложения.
 *
 * Порты инжектятся так же, как в расширении внутри монолита:
 * `@Inject(DOCUMENT_PORT)`. Отличие одно — за токеном стоит не объект ядра, а
 * сетевой вызов (`ExtensionPortsModule`). Ключа кооператива и секрета ядра у
 * приложения нет: пайщика опознаёт ядро, действия цепи подписывает ядро.
 */
@Resolver()
export class CoreDemoResolver {
  private readonly coopname = loadExtensionConfig().coopname;

  constructor(
    @Inject(COOPERATIVE_VARS_PORT) private readonly vars: ICooperativeVarsPort,
    @Inject(DOCUMENT_PORT) private readonly documents: IDocumentPort,
    @Inject(CHAIN_PORT) private readonly chain: IChainPort,
  ) {}

  @Query(() => ExampleappCooperative, {
    name: 'exampleappCooperative',
    nullable: true,
    description:
      'Реквизиты кооператива узла — чтение у ядра портом cooperativeVars',
  })
  async cooperative(): Promise<ExampleappCooperative | null> {
    return this.vars.get();
  }

  @Mutation(() => ExampleappDraftDocument, {
    name: 'exampleappDraftDocument',
    description: 'Документ на подпись пайщику: формирует ядро портом document',
  })
  @UseGuards(ExtensionAccessGuard)
  async draftDocument(
    @CurrentUser() identity: ExtensionIdentity,
    @Args('registryId', {
      type: () => Int,
      defaultValue: 1,
      description: 'Номер шаблона в реестре документов',
    })
    registryId: number,
  ): Promise<ExampleappDraftDocument> {
    const doc = await this.documents.generate({
      data: {
        registry_id: registryId,
        coopname: this.coopname,
        username: identity.username,
      },
      // Документ сохраняется в ядре: стол берёт его текст у ядра по хэшу,
      // когда показывает пайщику окно подписи.
      options: { skip_save: false },
    });
    return {
      fullTitle: doc.full_title,
      hash: doc.hash,
      html: doc.html,
      pdfBytes: Buffer.from(doc.binary, 'base64').length,
    };
  }

  @Mutation(() => ExampleappSignProbe, {
    name: 'exampleappSignProbe',
    description:
      'Проба подписи: ядро подписывает заявленное действие цепи своим ключом, в цепь транзакция не отправляется',
  })
  // Право из таблицы `rights.ts`: не председателю гард отказывает кодом
  // EXAMPLEAPP_INSUFFICIENT_RIGHTS. Свой отказ приложение бросает `AppError`
  // из SDK: исключение Nest в ответе подграфа код теряет (правило app-kit check).
  @UseGuards(ExtensionAccessGuard, RightsGuard)
  @RequireRight('SignProbe', 'run')
  async signProbe(): Promise<ExampleappSignProbe> {
    // broadcast=false: транзакция подписана и возвращена, состояние цепи не меняется.
    const result = await this.chain.transact(
      { ...PROBE_ACTION, authorization: [], data: { owner: this.coopname } },
      false,
    );
    const signatures = (result as { signatures?: unknown[] }).signatures;
    return {
      action: `${PROBE_ACTION.account}::${PROBE_ACTION.name}`,
      signatures: Array.isArray(signatures) ? signatures.length : 0,
      broadcast: false,
    };
  }
}
