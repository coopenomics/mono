/**
 * `hooks/` — контракты, которые предоставляет РАСШИРЕНИЕ, а вызывает ядро.
 *
 * Направление обратное `core-ports/`: там ядро отдаёт возможность расширению,
 * здесь расширение отдаёт возможность ядру. Ядро инжектит хуки необязательными
 * — расширения может не быть в кооперативе.
 */
export * from './registration-document-parameters.hook';
export * from './desktop-grants.hook';
export * from './desktop-grants-filter.hook';
export * from './registration-offer-filter.hook';
export * from './global-search.hook';
export * from './organization-lookup.hook';
export * from './address-lookup.hook';
export * from './app-settings.hook';
export * from './process-content.hook';
