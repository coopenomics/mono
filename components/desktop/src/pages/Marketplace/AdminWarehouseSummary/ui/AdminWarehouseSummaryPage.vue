<script lang="ts" setup>
/**
 * Стол администратора → «Склад»: что лежит на пунктах выдачи кооператива.
 *
 * Страница только читает: приёмку, выдачу и списание ведут на столах ПВЗ.
 * Сверху — короткая сводка (сколько позиций, единиц, участков, просрочки и
 * непромаркированного), ниже — та же таблица позиций склада, что на столе
 * ПВЗ, с колонкой пункта выдачи (решение владельца 19.11.2026). Строка
 * открывает карточку «Имущество на складе»; предложение — ссылкой из неё.
 *
 * Рейтинг позиций по обороту переехал на «Экономику»: это денежный срез за
 * период, а не состояние полок.
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { PageTabs, BaseInput, EmptyState } from '@coopenomics/ui-kit';
import type { PageTab } from '@coopenomics/ui-kit';
import { WarehouseArchive } from 'src/widgets/Marketplace/WarehouseArchive'
import { useLiveReload } from 'src/shared/lib/realtime';
import { debounce } from 'quasar'
import { Zeus } from '@coopenomics/sdk'
import { FailAlert } from 'src/shared/api'
import { useSystemStore } from 'src/entities/System/model'
import { PageHint } from 'src/shared/ui/domain'
import { marketplaceOrderUnitLabel } from 'src/shared/lib/consts/marketplace-units'
import { marketLiveTables } from 'src/shared/lib/marketplace';
import { useQueryOverlay } from 'src/shared/lib/navigation'
import { OfferRegistryOverlay } from 'src/widgets/Marketplace/OfferRegistryOverlay'
import type { WarehouseRow } from 'src/widgets/Marketplace/WarehouseSummaryGrid'
import { WarehouseInventoryTable } from 'src/widgets/Marketplace/WarehouseInventoryTable'
import { InventoryItemDrawer } from 'src/widgets/Marketplace/InventoryItemDrawer'
import { useFirstLoad } from 'src/shared/lib/composables'
import { fetchCategoryNames } from 'src/entities/MarketplaceOffer'
import {
  MARKETPLACE_ON_WAREHOUSE_STATUSES,
  inventoryOrdererName,
  listInventory,
  type MarketplaceInventoryItemView,
} from 'src/entities/MarketplaceInventory'
import { t as i18nT } from 'src/shared/i18n';

const { info } = useSystemStore()
const offerOverlay = useQueryOverlay('offer')
const itemOverlay = useQueryOverlay('item')

// Вкладки «На складе» и «Архив» (решение владельца 19.11.2026); вкладка живёт
// в адресе (`?tab=archive`), ссылку можно послать коллеге.
const route = useRoute()
const router = useRouter()
const activeTab = computed(() => (route.query.tab === 'archive' ? 'archive' : 'stock'))
const tabs = computed<PageTab[]>(() => [
  { key: 'stock', label: i18nT('marketplace.adminWarehouseSummary.tabStock') },
  { key: 'archive', label: i18nT('marketplace.adminWarehouseSummary.tabArchive') },
])
function onSelectTab(tab: PageTab): void {
  void router.replace({ query: { ...route.query, tab: tab.key === 'archive' ? 'archive' : undefined, item: undefined } })
}

const items = ref<MarketplaceInventoryItemView[]>([])
const categoryNames = ref<Record<number, string>>({})
// true до первого запроса: иначе первый кадр до загрузки показывает пустое
// состояние вместо каркаса, и первая загрузка неотличима от пустого списка.
const loading = ref(true)

async function load(): Promise<void> {
  loading.value = true
  try {
    items.value = await listInventory()
  } catch (e) {
    FailAlert(e, i18nT('marketplace.warehouseSummary.loadFailedError'))
  } finally {
    loading.value = false
  }
}

async function loadCategories(): Promise<void> {
  try {
    categoryNames.value = await fetchCategoryNames()
  } catch {
    // Справочник категорий не критичен: без него фильтр покажет номера.
  }
}

// Realtime вместо кнопки «Обновить»: склад двигают приёмки (акт →
// ACCEPTED_TO_COOP), выдачи (заказ → RECEIVED) и исполненные списания.
// Председатель получает служебный канал персонала КУ по праву admin —
// сигналы всех участков приходят без фильтра.
const reloadLive = debounce(() => {
  if (loading.value) return
  void load()
}, 400)
useLiveReload(marketLiveTables('reception', 'order', 'writeoff'), () => reloadLive());

onMounted(() => {
  void load()
  void loadCategories()
})

// Имущество на складе — то, что физически лежит на участке: принятое,
// промаркированное и возвращённое. Выданное пайщику и списанное со склада
// ушло, но остаётся в приходе и в своей колонке расхода.
function isOnWarehouse(status: MarketplaceInventoryItemView['status']): boolean {
  return (
    status === Zeus.MarketplaceInventoryStatus.RECEIVED ||
    status === Zeus.MarketplaceInventoryStatus.LABELED ||
    status === Zeus.MarketplaceInventoryStatus.RETURNED
  )
}

interface Bucket {
  key: string
  offerId: string | null
  title: string
  categoryId: number | null
  pvzName: string | null
  pvzAddress: string | null
  pvzBraname: string
  unit: string
  incoming: number
  issued: number
  writtenOff: number
  expiryAt: number | null
  unlabeled: number
}

/** Дата в миллисекундах; пусто и мусор — null. */
function timeOf(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const t = new Date(String(value)).getTime()
  return Number.isFinite(t) ? t : null
}

/** Пустая строка сводки по позиции участка — реквизиты берём из первой наклейки. */
function emptyBucket(key: string, row: MarketplaceInventoryItemView): Bucket {
  return {
    key,
    offerId: row.offer_id ?? null,
    title: row.product_name_snapshot,
    categoryId: row.category_id ?? null,
    pvzName: row.delivery_point_name ?? null,
    pvzAddress: row.delivery_point_address ?? null,
    pvzBraname: row.braname,
    unit: marketplaceOrderUnitLabel(row.unit_of_measure),
    incoming: 0,
    issued: 0,
    writtenOff: 0,
    expiryAt: null,
    unlabeled: 0,
  }
}

/** Добавляем в сводку одну наклейку склада. */
function addToBucket(b: Bucket, row: MarketplaceInventoryItemView): void {
  b.incoming += row.quantity_per_label
  if (row.status === Zeus.MarketplaceInventoryStatus.ISSUED) b.issued += row.quantity_per_label
  if (row.status === Zeus.MarketplaceInventoryStatus.WRITTEN_OFF) {
    b.writtenOff += row.quantity_per_label
  }
  if (!isOnWarehouse(row.status)) return
  // Из лежащего на полке берём ближайший срок годности: по нему участок
  // списывает просрочку, и он же тревожит администратора первым.
  const expiry = timeOf(row.expiry_date)
  if (expiry !== null && (b.expiryAt === null || expiry < b.expiryAt)) b.expiryAt = expiry
  if (!row.barcode_value) b.unlabeled += row.quantity_per_label
}

// Группируем по паре (пункт выдачи × позиция): на складе кооператива одна и та
// же позиция может лежать на разных КУ — это разные строки. Позиции одного
// предложения сводим по нему, без предложения — по наименованию товара.
const buckets = computed<Bucket[]>(() => {
  const map = new Map<string, Bucket>()
  for (const row of items.value) {
    const key = `${row.braname}::${row.offer_id ?? row.product_name_snapshot}`
    const bucket = map.get(key) ?? emptyBucket(key, row)
    addToBucket(bucket, row)
    map.set(key, bucket)
  }
  return [...map.values()]
})

const warehouseRows = computed<WarehouseRow[]>(() =>
  buckets.value.map((b) => ({
    key: b.key,
    offerId: b.offerId,
    title: b.title,
    categoryId: b.categoryId,
    categoryName: b.categoryId != null ? (categoryNames.value[b.categoryId] ?? null) : null,
    pvzName: b.pvzName,
    pvzAddress: b.pvzAddress,
    pvzBraname: b.pvzBraname,
    unit: b.unit,
    incoming: b.incoming,
    issued: b.issued,
    writtenOff: b.writtenOff,
    balance: b.incoming - b.issued - b.writtenOff,
    expiryAt: b.expiryAt,
    unlabeled: b.unlabeled,
  })),
)

interface WarehouseStat {
  key: string
  label: string
  value: number
  /** Значение подсвечивается красным, когда оно больше нуля. */
  alarm?: boolean
}

/** Короткая сводка склада — то, на что администратор смотрит первым делом. */
const stats = computed<WarehouseStat[]>(() => {
  const rows = warehouseRows.value
  const inStock = rows.filter((r) => r.balance > 0)
  const now = Date.now()
  return [
    { key: 'positions', label: i18nT('marketplace.warehouseSummary.statPositions'), value: inStock.length },
    {
      key: 'units',
      label: i18nT('marketplace.warehouseSummary.statUnits'),
      value: inStock.reduce((sum, r) => sum + r.balance, 0),
    },
    {
      key: 'points',
      label: i18nT('marketplace.warehouseSummary.statIssuancePoints'),
      value: new Set(inStock.map((r) => r.pvzBraname)).size,
    },
    {
      key: 'expired',
      label: i18nT('marketplace.warehouseSummary.statExpired'),
      value: inStock.filter((r) => r.expiryAt !== null && r.expiryAt < now).length,
      alarm: true,
    },
    {
      key: 'unlabeled',
      label: i18nT('marketplace.warehouseSummary.statNoBarcode'),
      value: inStock.reduce((sum, r) => sum + r.unlabeled, 0),
    },
  ]
})

// ─── Таблица позиций: что сейчас лежит на складах кооператива ───
const firstLoad = useFirstLoad(loading)
const search = ref('')
const ON_WAREHOUSE = new Set<string>(MARKETPLACE_ON_WAREHOUSE_STATUSES)

const tableRows = computed(() => {
  const q = search.value.trim().toLowerCase()
  return items.value.filter((row) => {
    if (!ON_WAREHOUSE.has(row.status)) return false
    if (!q) return true
    return [row.product_name_snapshot, inventoryOrdererName(row), row.orderer_account_snapshot, row.delivery_point_name, row.barcode_value]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q)
  })
})

// Справочник мест хранения есть только у участка: здесь место подписывается
// упрощённо — размещено или нет. Точный адрес видит оператор участка.
function placeLabel(row: MarketplaceInventoryItemView): string {
  return row.container_id || row.cell_id
    ? i18nT('marketplace.warehouseInventoryTable.placed')
    : i18nT('marketplaceStorage.format.noLocation')
}

function openItem(row: MarketplaceInventoryItemView): void {
  itemOverlay.open(row.id)
}
</script>

<template lang="pug">
q-page.warehouse-summary(role='region', :aria-label='$t("marketplace.warehouseSummary.pageAriaLabel")')
  PageHint(storage-key='mp:admin-warehouse-summary:banner-dismissed')
    | {{ $t('marketplace.adminWarehouseSummary.intro') }}

  PageTabs(:tabs='tabs', :active-key='activeTab', @select='onSelectTab')

  WarehouseArchive(
    v-if='activeTab === "archive"',
    show-branch,
    show-offer-full-page,
    order-route-name='marketplace-admin-order-detail'
  )

  template(v-else)
    .warehouse-summary__stats
      .warehouse-summary__stat(v-for='s in stats', :key='s.key')
        .warehouse-summary__stat-label {{ s.label }}
        .warehouse-summary__stat-value(
          :class='s.alarm && s.value > 0 ? "warehouse-summary__stat-value--alarm" : ""'
        ) {{ s.value }}

    BaseInput.warehouse-summary__search.field-flush(
      v-model='search',
      type='search',
      :placeholder='$t("marketplace.warehouseInventoryTable.searchPlaceholder")',
      clearable
    )

    WarehouseInventoryTable(
      v-if='firstLoad || tableRows.length',
      :rows='tableRows',
      :loading='loading',
      show-branch,
      :place-label='placeLabel',
      @row-click='openItem'
    )
    EmptyState(
      v-else,
      :title='$t("marketplace.operatorOwnWarehouse.emptyTitle")',
      :body='$t("marketplace.operatorOwnWarehouse.emptyBody")'
    )
      template(#icon)
        q-icon(name='inventory_2', size='48px')

    InventoryItemDrawer(
      :items='items',
      :place-label='placeLabel',
      order-route-name='marketplace-admin-order-detail',
      @open-offer='(id) => offerOverlay.open(id)'
    )

    OfferRegistryOverlay(:coopname='info.coopname', from='warehouse')
</template>

<style scoped lang="scss">
.warehouse-summary {
  padding: var(--p-6, 24px);
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);

  &__search {
    max-width: 420px;
    width: 100%;
  }

  &__stats {
    display: flex;
    flex-wrap: wrap;
    gap: var(--p-3, 12px);
  }

  &__stat {
    flex: 1 1 160px;
    min-width: 150px;
    border: 1px solid var(--p-line);
    border-radius: var(--p-r-md, 12px);
    background: var(--p-surface);
    padding: var(--p-3, 12px) var(--p-4, 16px);
  }

  &__stat-label {
    color: var(--p-ink-3);
    font-size: var(--p-fs-meta, 12px);
  }

  &__stat-value {
    margin-top: var(--p-1, 4px);
    color: var(--p-ink);
    font-size: var(--p-fs-h2, 20px);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  &__stat-value--alarm {
    color: var(--p-neg);
  }
}

@media (max-width: 768px) {
  .warehouse-summary {
    padding: var(--p-4, 16px);
  }
}
</style>
