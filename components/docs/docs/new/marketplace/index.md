## Разработчикам

Стол заказов — приложение каталога `@voskhod/marketplace`. Его GraphQL-схема живёт в репозитории приложения и подключается к общему GraphQL-шлюзу узла; операции имеют префикс `marketplace*` (в схеме приложения 114 запросов и 109 мутаций). Фронтенд использует `@coopenomics/sdk` и `@coopenomics/ui-kit`.

**Каталог и заказчик**

{{ app_operation("marketplace", "marketplaceListCatalog") }}

{{ app_operation("marketplace", "marketplaceGetOffer") }}

{{ app_operation("marketplace", "marketplaceGetCart") }}

{{ app_operation("marketplace", "marketplaceAddToCart") }}

{{ app_operation("marketplace", "marketplaceUpdateCartItem") }}

{{ app_operation("marketplace", "marketplaceRemoveFromCart") }}

{{ app_operation("marketplace", "marketplaceCheckoutCart") }}

{{ app_operation("marketplace", "marketplaceListMyOrders") }}

{{ app_operation("marketplace", "marketplaceCancelOrder") }}

{{ app_operation("marketplace", "marketplaceCreateReview") }}

**Поставщик**

{{ app_operation("marketplace", "marketplaceListOutgoingPaymentsAsSupplier") }}

{{ app_operation("marketplace", "marketplaceCreateOffer") }}

{{ app_operation("marketplace", "marketplaceUpdateOffer") }}

{{ app_operation("marketplace", "marketplaceListSupplierOrders") }}

{{ app_operation("marketplace", "marketplaceCreateShipment") }}

{{ app_operation("marketplace", "marketplaceCreateAplReception") }}

{{ app_operation("marketplace", "marketplaceSignAplReceptionAsSupplier") }}

{{ app_operation("marketplace", "marketplaceSignAplReceptionAsChairman") }}

**Оператор ПВЗ и склад**

{{ app_operation("marketplace", "marketplaceCreateExpressReception") }}

{{ app_operation("marketplace", "marketplaceCloseIssuance") }}

{{ app_operation("marketplace", "marketplaceListInventory") }}

{{ app_operation("marketplace", "marketplaceMoveContainer") }}

{{ app_operation("marketplace", "marketplaceCreateWriteoffDraft") }}

{{ app_operation("marketplace", "marketplaceSubmitWriteoffDraft") }}

{{ app_operation("marketplace", "marketplaceGetBranchEconomy") }}

{{ app_operation("marketplace", "marketplaceGetBranchSummary") }}

**Администратор и подключение**

{{ app_operation("marketplace", "marketplaceSetKUStatus") }}

{{ app_operation("marketplace", "marketplaceSetMembershipFee") }}

{{ app_operation("marketplace", "marketplaceApproveOffer") }}

{{ app_operation("marketplace", "marketplaceRejectOffer") }}

{{ app_operation("marketplace", "marketplaceSetSupplierPayoutMethod") }}

{{ app_operation("marketplace", "marketplaceAcceptCpp") }}

Полный перечень полей и типов — в `schema.graphql` приложения `@voskhod/marketplace`; засев и сценарии документации используют те же операции.
