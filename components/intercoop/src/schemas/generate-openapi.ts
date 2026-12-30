import { zodToJsonSchema } from 'zod-to-json-schema';
import type { ZodTypeAny } from 'zod';
import {
  appFederationManifestSchema,
  changelogEnvelopeSchema,
  changesResponseSchema,
  clearingConfirmRequestSchema,
  clearingConfirmResponseSchema,
  clearingReconcileRequestSchema,
  clearingReconcileResponseSchema,
  compatibilityManifestSchema,
  documentBundleSchema,
  fxQuoteSchema,
  holdTicketSchema,
  intercoopErrorPayloadSchema,
  intercoopNodeRefSchema,
  linkAcceptRequestSchema,
  linkAppEnableRequestSchema,
  linkGovernanceActionRequestSchema,
  linkProposeRequestSchema,
  linkStateAnnouncementSchema,
  linkStatusResponseSchema,
  moneyAmountSchema,
  routeCommandRequestSchema,
  routeCommandResponseSchema,
  routeCommitRequestSchema,
  routeCommitResponseSchema,
  routeCompensateRequestSchema,
  routeReleaseRequestSchema,
  routeReserveRequestSchema,
  signedCompatibilityManifestSchema,
  snapshotResponseSchema,
  wellKnownIntercoopDescriptorSchema,
} from './zod-schemas';

function toJsonSchema(schema: ZodTypeAny): Record<string, unknown> {
  const raw = zodToJsonSchema(schema, { target: 'openApi3', $refStrategy: 'none' }) as Record<string, unknown>;
  delete raw.$schema;
  return raw;
}

const SIGNED_HEADERS_PARAMETERS = [
  { name: 'X-Coop', in: 'header', required: true, schema: { type: 'string' }, description: 'Имя аккаунта кооператива-отправителя в цепи COOPOS' },
  { name: 'X-Chain', in: 'header', required: true, schema: { type: 'string' }, description: '64-символьный hex chain_id подсети COOPOS отправителя' },
  { name: 'X-Timestamp', in: 'header', required: true, schema: { type: 'string', format: 'date-time' }, description: 'Метка времени ISO-8601 UTC (допустимое окно ±300 с)' },
  { name: 'X-Signature', in: 'header', required: true, schema: { type: 'string' }, description: 'Подпись SIG_K1_… по sha256(METHOD\\nPATH_WITH_QUERY\\nsha256(rawBody)\\nX-Timestamp)' },
] as const;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

function jsonContent(schemaName: string) {
  return { 'application/json': { schema: ref(schemaName) } };
}

function errorResponse(description: string) {
  return { description, content: jsonContent('IntercoopErrorPayload') };
}

function postEndpoint(summary: string, requestSchema: string, responseSchema: string, tag: string) {
  return {
    tags: [tag],
    summary,
    parameters: [...SIGNED_HEADERS_PARAMETERS],
    requestBody: { required: true, content: jsonContent(requestSchema) },
    responses: {
      '200': { description: 'Успешный ответ', content: jsonContent(responseSchema) },
      '400': errorResponse('Ошибка валидации DTO или запрещённые поля ПДн'),
      '401': errorResponse('Недействительная подпись, истёкшее окно времени или повтор'),
      '403': errorResponse('Нет взаимного членства или аттестации стандарта'),
      '409': errorResponse('Конфликт состояния, лимита, резерва или бегущего хэша'),
      '429': errorResponse('Превышен DoS-лимит запросов'),
      '503': errorResponse('Ребро в состоянии paused/suspended или нет активного маршрута'),
    },
  };
}

/**
 * Собирает спецификацию OpenAPI 3.1.0 протокола `intercoop` v1 из строгих
 * `.strict()` Zod-схем пакета `@coopenomics/intercoop`.
 */
export function buildOpenApiDocument(): Record<string, unknown> {
  const schemas: Record<string, Record<string, unknown>> = {
    IntercoopNodeRef: toJsonSchema(intercoopNodeRefSchema),
    MoneyAmount: toJsonSchema(moneyAmountSchema),
    FxQuote: toJsonSchema(fxQuoteSchema),
    HoldTicket: toJsonSchema(holdTicketSchema),
    ChangelogEnvelope: toJsonSchema(changelogEnvelopeSchema),
    LinkStateAnnouncement: toJsonSchema(linkStateAnnouncementSchema),
    DocumentBundle: toJsonSchema(documentBundleSchema),
    IntercoopErrorPayload: toJsonSchema(intercoopErrorPayloadSchema),
    WellKnownIntercoopDescriptor: toJsonSchema(wellKnownIntercoopDescriptorSchema),
    CompatibilityManifest: toJsonSchema(compatibilityManifestSchema),
    SignedCompatibilityManifest: toJsonSchema(signedCompatibilityManifestSchema),
    AppFederationManifest: toJsonSchema(appFederationManifestSchema),
    ChangesResponse: toJsonSchema(changesResponseSchema),
    SnapshotResponse: toJsonSchema(snapshotResponseSchema),
    LinkProposeRequest: toJsonSchema(linkProposeRequestSchema),
    LinkAcceptRequest: toJsonSchema(linkAcceptRequestSchema),
    LinkAppEnableRequest: toJsonSchema(linkAppEnableRequestSchema),
    LinkGovernanceActionRequest: toJsonSchema(linkGovernanceActionRequestSchema),
    LinkStatusResponse: toJsonSchema(linkStatusResponseSchema),
    RouteReserveRequest: toJsonSchema(routeReserveRequestSchema),
    RouteCommitRequest: toJsonSchema(routeCommitRequestSchema),
    RouteCommitResponse: toJsonSchema(routeCommitResponseSchema),
    RouteReleaseRequest: toJsonSchema(routeReleaseRequestSchema),
    RouteCompensateRequest: toJsonSchema(routeCompensateRequestSchema),
    RouteCommandRequest: toJsonSchema(routeCommandRequestSchema),
    RouteCommandResponse: toJsonSchema(routeCommandResponseSchema),
    ClearingConfirmRequest: toJsonSchema(clearingConfirmRequestSchema),
    ClearingConfirmResponse: toJsonSchema(clearingConfirmResponseSchema),
    ClearingReconcileRequest: toJsonSchema(clearingReconcileRequestSchema),
    ClearingReconcileResponse: toJsonSchema(clearingReconcileResponseSchema),
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'Coopenomics Intercoop Protocol API',
      version: '1.0.0',
      description: 'Спецификация HTTP/SSE-протокола Федерации цифровых кооперативов v4.0 (замороженные и v1 маршруты)',
    },
    paths: {
      '/.well-known/coopenomics-intercoop.json': {
        get: {
          tags: ['Frozen v1'],
          summary: 'Динамический discovery-дескриптор узла кооператива (заморожен с v1)',
          responses: {
            '200': { description: 'Дескриптор узла', content: jsonContent('WellKnownIntercoopDescriptor') },
          },
        },
      },
      '/intercoop/manifest': {
        get: {
          tags: ['Frozen v1'],
          summary: 'Кэшированный подписанный манифест совместимости compatibility-manifest.json (заморожен с v1)',
          responses: {
            '200': { description: 'Манифест совместимости', content: jsonContent('SignedCompatibilityManifest') },
            '503': errorResponse('Манифест ещё не загружен'),
          },
        },
      },
      '/intercoop/documents/{hash}': {
        get: {
          tags: ['Frozen v1'],
          summary: 'Content-addressed выдача полного комплекта подписанного документа (заморожен с v1)',
          parameters: [
            ...SIGNED_HEADERS_PARAMETERS,
            { name: 'hash', in: 'path', required: true, schema: { type: 'string', pattern: '^[0-9a-f]{64}$' } },
          ],
          responses: {
            '200': { description: 'Комплект документа', content: jsonContent('DocumentBundle') },
            '401': errorResponse('Ошибка аутентификации'),
            '403': errorResponse('Доступ к документу запрещён'),
            '404': errorResponse('Документ не найден'),
          },
        },
      },
      '/intercoop/changes': {
        get: {
          tags: ['Sync'],
          summary: 'Порция журнала изменений intercoop_changelog по курсору',
          parameters: [
            ...SIGNED_HEADERS_PARAMETERS,
            { name: 'since', in: 'query', required: false, schema: { type: 'string', pattern: '^\\d+$' } },
            { name: 'apps', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 500 } },
          ],
          responses: {
            '200': { description: 'Порция изменений', content: jsonContent('ChangesResponse') },
            '401': errorResponse('Ошибка аутентификации'),
            '410': errorResponse('Курсор старше горизонта компактизации (30 дней) — загрузите /intercoop/snapshot'),
          },
        },
      },
      '/intercoop/changes/stream': {
        get: {
          tags: ['Sync'],
          summary: 'SSE-поток изменений intercoop_changelog поверх pg_notify',
          parameters: [
            ...SIGNED_HEADERS_PARAMETERS,
            { name: 'since', in: 'query', required: false, schema: { type: 'string', pattern: '^\\d+$' } },
            { name: 'apps', in: 'query', required: false, schema: { type: 'string' } },
          ],
          responses: {
            '200': {
              description: 'Поток событий text/event-stream (data: ChangelogEnvelope JSON, heartbeat каждые 15 с)',
              content: { 'text/event-stream': { schema: { type: 'string' } } },
            },
            '401': errorResponse('Ошибка аутентификации'),
            '410': errorResponse('Курсор устарел'),
          },
        },
      },
      '/intercoop/snapshot': {
        get: {
          tags: ['Sync'],
          summary: 'Полный снимок компактизированного состояния для bootstrap и восстановления после 410 Gone',
          parameters: [
            ...SIGNED_HEADERS_PARAMETERS,
            { name: 'apps', in: 'query', required: false, schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Снимок состояния', content: jsonContent('SnapshotResponse') },
            '401': errorResponse('Ошибка аутентификации'),
          },
        },
      },
      '/intercoop/link/propose': {
        post: postEndpoint('Предложение установления федеративной связи (Уровень 1)', 'LinkProposeRequest', 'LinkStatusResponse', 'Link'),
      },
      '/intercoop/link/accept': {
        post: postEndpoint('Подтверждение федеративной связи после решения Совета', 'LinkAcceptRequest', 'LinkStatusResponse', 'Link'),
      },
      '/intercoop/link/app-enable': {
        post: postEndpoint('Подключение и аттестация приложения на ребре (Уровень 2)', 'LinkAppEnableRequest', 'LinkStatusResponse', 'Link'),
      },
      '/intercoop/link/pause': {
        post: postEndpoint('Уведомление о переводе ребра в паузу (paused) по решению Совета', 'LinkGovernanceActionRequest', 'LinkStatusResponse', 'Link'),
      },
      '/intercoop/link/resume': {
        post: postEndpoint('Уведомление о возобновлении работы ребра по решению Совета', 'LinkGovernanceActionRequest', 'LinkStatusResponse', 'Link'),
      },
      '/intercoop/link/suspend': {
        post: postEndpoint('Уведомление о выходе из связи (suspended) по решению Совета', 'LinkGovernanceActionRequest', 'LinkStatusResponse', 'Link'),
      },
      '/intercoop/route/reserve': {
        post: postEndpoint('Фаза 1: каскадный синхронный резерв ресурса и лимита сальдо → HoldTicket', 'RouteReserveRequest', 'HoldTicket', 'Route'),
      },
      '/intercoop/route/commit': {
        post: postEndpoint('Фаза 2: подтверждение резерва с транзитной и целевой фиксацией', 'RouteCommitRequest', 'RouteCommitResponse', 'Route'),
      },
      '/intercoop/route/release': {
        post: postEndpoint('Досрочное освобождение резерва до фиксации', 'RouteReleaseRequest', 'RouteCommitResponse', 'Route'),
      },
      '/intercoop/route/compensate': {
        post: postEndpoint('Компенсация вперёд при аварийном истечении HoldTicket', 'RouteCompensateRequest', 'RouteCommitResponse', 'Route'),
      },
      '/intercoop/route/command': {
        post: postEndpoint('Адресная предметная команда по маршруту графа', 'RouteCommandRequest', 'RouteCommandResponse', 'Route'),
      },
      '/intercoop/clearing/confirm': {
        post: postEndpoint('Сверка записи обязательства и бегущего хэша H_n по ребру', 'ClearingConfirmRequest', 'ClearingConfirmResponse', 'Clearing'),
      },
      '/intercoop/clearing/reconcile': {
        post: postEndpoint('Закрытие расчётного периода и обмен двусторонним Актом сверки', 'ClearingReconcileRequest', 'ClearingReconcileResponse', 'Clearing'),
      },
    },
    components: {
      schemas,
    },
  };
}
