/**
 * Фаза 06 — наполненная витрина для скриншотов документации.
 *
 * Каталог с одним-двумя предложениями выглядит на скриншотах как пустой
 * стенд, а не как работающий стол заказов. Фаза заводит десять предложений
 * с фотографиями от «фонового» поставщика sidorov: он существует только ради
 * витрины, поэтому списки «Мои предложения» рабочих поставщиков сценариев
 * (ivanpetrov) остаются управляемыми.
 *
 * Требует фаз 01–05 (sidorov добавлен в SUPPLIERS фазы 04 и MEMBERS фазы 05)
 * и фикстуры docs-harness state/participants/sidorov.json.
 *
 * Идемпотентна: предложение пропускается, если у sidorov уже есть offer с тем
 * же product_name (любой статус).
 *
 * Предложения остаются PENDING_MODERATION: сценарий catalog-empty снимает
 * пустую витрину «между подачей и модерацией», а категории по умолчанию
 * открыты все — сценарий category-whitelist рассчитывает на «Открыт весь
 * каталог». Одобряет витрину фаза 06b-approve-catalog, которую сценарий
 * offer-moderation вызывает после своих кадров.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@coopenomics/sdk'
import { appGraphql } from '../../lib/app-graphql'
import { loginChairman } from '../../lib/chairman-login'
import Blockchain from '../../../blockchain'
import config from '../../../configs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ASSETS_DIR = path.resolve(HERE, '../assets')
const STATE_DIR = path.resolve(HERE, '../../../../../docs-harness/state/participants')

const log = (...a: unknown[]) => console.error('[seed-marketplace:06]', ...a)

const CHAIRMAN = 'ant'
const CHAIRMAN_EMAIL = 'ivanov@example.com'
const SUPPLIER = 'sidorov'
const BRANAME = 'krg'

/** Единица отпуска — перечень MarketplaceUnitOfMeasure схемы приложения. */
type UnitOfMeasure = 'KG' | 'LITER' | 'PIECE'

// Операции «Стола заказов» — приложения каталога: идут через шлюз узла.
const ADD_SUPPLIER = 'mutation($input: MarketplaceAddSupplierInput!) { marketplaceAddSupplier(input: $input) { member_account } }'
const LIST_ALL_OFFERS = 'query($input: MarketplaceListAllOffersInput) { marketplaceListAllOffers(input: $input) { items { supplier_account product_name } } }'
const CREATE_OFFER = 'mutation($input: MarketplaceCreateOfferInput!) { marketplaceCreateOffer(input: $input) { id } }'

interface SeedOffer {
  /** Имя файла фотографии в assets (без расширения). */
  slug: string
  product_name: string
  description: string
  category_id: number
  price_per_unit: string
  unit_of_measure: UnitOfMeasure
  shelf_life_days: number
  min_supply_volume: number
}

const OFFERS: SeedOffer[] = [
  { slug: 'kartofel', product_name: 'Картофель деревенский', description: 'Картофель разных сортов нового урожая, выращен без химических удобрений. Хранится в прохладном месте.', category_id: 1, price_per_unit: '45.00', unit_of_measure: 'KG', shelf_life_days: 30, min_supply_volume: 25 },
  { slug: 'morkov', product_name: 'Морковь с ботвой', description: 'Свежая морковь пучками, с грядки. Ботва пригодна для салатов и заготовок.', category_id: 1, price_per_unit: '60.00', unit_of_measure: 'KG', shelf_life_days: 21, min_supply_volume: 10 },
  { slug: 'yabloki', product_name: 'Яблоки сезонные', description: 'Сладкие хрустящие яблоки из собственного сада. Сорт сезона, без парафина.', category_id: 1, price_per_unit: '120.00', unit_of_measure: 'KG', shelf_life_days: 21, min_supply_volume: 15 },
  { slug: 'ogurtsy', product_name: 'Огурцы грунтовые', description: 'Хрустящие огурцы открытого грунта, собраны накануне поставки.', category_id: 1, price_per_unit: '150.00', unit_of_measure: 'KG', shelf_life_days: 7, min_supply_volume: 10 },
  { slug: 'tomaty', product_name: 'Томаты сливовидные', description: 'Мясистые томаты для салатов и заготовок. Дозревают при комнатной температуре.', category_id: 1, price_per_unit: '180.00', unit_of_measure: 'KG', shelf_life_days: 7, min_supply_volume: 10 },
  { slug: 'moloko', product_name: 'Молоко цельное', description: 'Цельное коровье молоко утренней дойки. Не сепарировано, жирность естественная.', category_id: 2, price_per_unit: '90.00', unit_of_measure: 'LITER', shelf_life_days: 5, min_supply_volume: 20 },
  { slug: 'tvorog', product_name: 'Творог фермерский', description: 'Творог из цельного молока, традиционная закваска. Жирность 9%.', category_id: 2, price_per_unit: '350.00', unit_of_measure: 'KG', shelf_life_days: 7, min_supply_volume: 5 },
  { slug: 'khleb', product_name: 'Хлеб подовый ржано-пшеничный', description: 'Подовый хлеб на закваске, выпечка в день поставки. Вес буханки около 700 г.', category_id: 5, price_per_unit: '140.00', unit_of_measure: 'PIECE', shelf_life_days: 3, min_supply_volume: 20 },
  { slug: 'yaytsa', product_name: 'Яйца куриные домашние', description: 'Яйца кур свободного выгула. Цена за штуку, заказ любым количеством.', category_id: 9, price_per_unit: '12.00', unit_of_measure: 'PIECE', shelf_life_days: 30, min_supply_volume: 60 },
  { slug: 'med', product_name: 'Мёд цветочный', description: 'Мёд разнотравья с собственной пасеки, урожай этого года. Без подкормки сахаром.', category_id: 9, price_per_unit: '600.00', unit_of_measure: 'KG', shelf_life_days: 0, min_supply_volume: 3 },
]

interface ParticipantState {
  username: string
  email: string
  wif: string
}

async function loginToken(username: string, email: string, wif: string) {
  const blockchain = new Blockchain(config.network, config.private_keys)
  await blockchain.update_pass_instance()
  const info = await blockchain.getInfo()
  const client = Client.create({
    api_url: process.env.CONTROLLER_GRAPHQL_URL || 'http://127.0.0.1:2998/v1/graphql',
    chain_url: `${config.network.protocol}://${config.network.host}${config.network.port}`,
    chain_id: info.chain_id,
    wif,
    username,
  })
  // Председатель после пароля подписью не входит — токен из файла харнесса.
  return loginChairman(client, email, wif, username)
}

export async function phase06(): Promise<void> {
  const chairmanWif = config.private_keys[0]
  if (!chairmanWif) throw new Error('EOSIO_PRV_KEY не задан — председателя нечем логинить')

  const stateFile = path.join(STATE_DIR, `${SUPPLIER}.json`)
  if (!fs.existsSync(stateFile)) {
    throw new Error(`нет ${stateFile} — сначала фикстура «${SUPPLIER}» (docs-harness ensureFixture)`)
  }
  const supplier = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as ParticipantState

  const chairman = await loginToken(CHAIRMAN, CHAIRMAN_EMAIL, chairmanWif)

  try {
    await appGraphql(chairman, ADD_SUPPLIER, { input: { member_account: SUPPLIER } })
    log(`${SUPPLIER} добавлен в реестр поставщиков`)
  }
  catch (e) {
    log(`${SUPPLIER} уже в реестре (${(e as Error).message.slice(0, 80)})`)
  }

  // Существующие предложения sidorov — идемпотентность по product_name.
  const listed = await appGraphql<{ marketplaceListAllOffers: { items?: Array<{ supplier_account: string, product_name: string }> } }>(
    chairman, LIST_ALL_OFFERS, { input: {} })
  const existing = new Set(
    (listed.marketplaceListAllOffers?.items ?? [])
      .filter(o => o.supplier_account === SUPPLIER)
      .map(o => o.product_name),
  )

  const sidorov = await loginToken(supplier.username, supplier.email, supplier.wif)

  for (const offer of OFFERS) {
    if (existing.has(offer.product_name)) {
      log(`«${offer.product_name}» уже есть — пропуск`)
      continue
    }
    const imagePath = path.join(ASSETS_DIR, `${offer.slug}.jpg`)
    if (!fs.existsSync(imagePath)) throw new Error(`нет фотографии ${imagePath}`)
    const base64 = fs.readFileSync(imagePath).toString('base64')

    const created = await appGraphql<{ marketplaceCreateOffer: { id: string } }>(sidorov, CREATE_OFFER, {
        input: {
          product_name: offer.product_name,
          description: offer.description,
          category_id: offer.category_id,
          price_per_unit: offer.price_per_unit,
          unit_of_measure: offer.unit_of_measure,
          quantity_available: null,
          unlimited_flag: true,
          delivery_points: [{ braname: BRANAME, min_supply_volume: offer.min_supply_volume }],
          shelf_life_days: offer.shelf_life_days,
          images: [{ base64, mime_type: 'image/jpeg' }],
        },
    })
    const offerId = created.marketplaceCreateOffer?.id
    if (!offerId) throw new Error(`createOffer не вернул id для «${offer.product_name}»`)
    log(`создано «${offer.product_name}» (${offerId})`)
  }

  log('витрина наполнена')
}
