/**
 * `@coopenomics/intercoop` — предметно-нейтральный пакет портов, хуков,
 * конвертов, кодов отказов и примитивов протокола Федерации цифровых
 * кооперативов v4.0.
 *
 * Ортогонален `@coopenomics/innercoop` и `@coopenomics/extension-kit`:
 * единственная peer-зависимость — `@nestjs/common`.
 */

export * from './errors/intercoop-error-codes';
export * from './ports';
export * from './hooks/intercoop-hooks.contract';
export * from './protocol/envelopes';
export * from './protocol/manifest';
export * from './protocol/federation-manifest';
export * from './protocol/edge-key';
export * from './protocol/jcs';
export * from './protocol/pii-guard';
