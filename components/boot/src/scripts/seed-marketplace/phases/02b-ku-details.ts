/**
 * Фаза 02b — пункты выдачи участков krg / odn / myt (05.12.2026).
 *
 * Прежде строки `marketplace_ku_details` вписывал прямым INSERT сидер
 * `seed:marketplace-ku` в базу ядра. С выносом «Стола заказов» в приложение
 * каталога (487-46) таблица живёт в базе приложения, сидер её в базе ядра не
 * находил и молча пропускал шаг: участки стенда оставались без пункта выдачи,
 * наборы ku-details и branch-summary падали на пустом селекте.
 *
 * Теперь пункт выдачи заводится тем же действием, что у председателя на
 * столе: `marketplaceDetailKU` через шлюз узла. Адрес и реквизиты приложение
 * берёт из реестра участков ядра (фаза 02), координаты — геокодером.
 * Идемпотентна: повторный вызов обновляет режим работы.
 */
import { Client } from '@coopenomics/sdk'
import { appGraphql } from '../../lib/app-graphql'
import { loginChairman } from '../../lib/chairman-login'
import Blockchain from '../../../blockchain'
import config from '../../../configs'

const log = (...a: unknown[]) => console.error('[seed-marketplace:02b]', ...a)

const CHAIRMAN = 'ant'
const CHAIRMAN_EMAIL = 'ivanov@example.com'
const COOPNAME = 'voskhod'
const BRANCHES = [
  { braname: 'krg', pos: '37.3301 55.8224' },
  { braname: 'odn', pos: '37.2639 55.6789' },
  { braname: 'myt', pos: '37.7574 55.9105' },
]

// Будни 09:00–18:00, суббота 10:00–16:00, воскресенье выходной — как у прежнего сидера.
const WEEKDAY = { open: '09:00', close: '18:00', breaks: [] }
const WORKING_HOURS = { mon: WEEKDAY, tue: WEEKDAY, wed: WEEKDAY, thu: WEEKDAY, fri: WEEKDAY, sat: { open: '10:00', close: '16:00', breaks: [] } }

const DETAIL = 'mutation($d:MarketplaceDetailKUInput!){ marketplaceDetailKU(data:$d){ coreBraname status } }'
const RETRY_GEOCODE = 'mutation($c:String!,$b:String!){ marketplaceRetryKUGeocode(coopname:$c, coreBraname:$b){ coreBraname geocodeStatus lat lng geocodeErrorMessage } }'

function yandexResponse(pos: string) {
  return {
    status: 200,
    body: { response: { GeoObjectCollection: { featureMember: [{ GeoObject: { Point: { pos } } }] } } },
  }
}

async function programStubGeocoder(pos: string): Promise<boolean> {
  const controlUrl = process.env.STUB_CONTROL_URL || 'http://127.0.0.1:8091'
  try {
    const res = await fetch(`${controlUrl}/routes`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'GET', path: '/geocoder', responses: [yandexResponse(pos)] }),
      signal: AbortSignal.timeout(2000),
    })
    return res.ok
  }
  catch {
    return false
  }
}

export async function phase02b(): Promise<void> {
  const wif = config.private_keys[0]
  if (!wif) throw new Error('EOSIO_PRV_KEY не задан — председателя нечем логинить')

  const blockchain = new Blockchain(config.network, config.private_keys)
  await blockchain.update_pass_instance()
  const info = await blockchain.getInfo()
  const client = Client.create({
    api_url: process.env.CONTROLLER_GRAPHQL_URL || 'http://127.0.0.1:2998/v1/graphql',
    chain_url: `${config.network.protocol}://${config.network.host}${config.network.port}`,
    chain_id: info.chain_id,
    wif,
    username: CHAIRMAN,
  })
  const token = await loginChairman(client, CHAIRMAN_EMAIL, wif)

  for (const { braname, pos } of BRANCHES) {
    const stubbed = await programStubGeocoder(pos)
    const d = await appGraphql<{ marketplaceDetailKU: { coreBraname: string, status: string } }>(token, DETAIL, {
      d: { coopname: COOPNAME, coreBraname: braname, workingHours: WORKING_HOURS },
    })
    if (stubbed) {
      const geo = await appGraphql<{ marketplaceRetryKUGeocode: { geocodeStatus: string, lat: number | null, lng: number | null, geocodeErrorMessage: string | null } }>(
        token,
        RETRY_GEOCODE,
        { c: COOPNAME, b: braname },
      )
      log(`пункт выдачи ${braname}: ${d.marketplaceDetailKU.status}, geocode=${geo.marketplaceRetryKUGeocode.geocodeStatus} (${geo.marketplaceRetryKUGeocode.lat}, ${geo.marketplaceRetryKUGeocode.lng})`)
    }
    else {
      log(`пункт выдачи ${braname}: ${d.marketplaceDetailKU.status}`)
    }
  }
}
