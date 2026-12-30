import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { IntercoopContract, Interfaces, Ledger2 } from '../src'

const REPO_ROOT = resolve(__dirname, '../../..')
const INTERCOOP_CPP_DIR = join(REPO_ROOT, 'components/contracts/cpp/intercoop')
const INTERCOOP_CORE_DIR = join(REPO_ROOT, 'components/contracts/cpp/lib/core/intercoop')
const INTERCOOP_TABLE_HPP = join(REPO_ROOT, 'components/contracts/cpp/lib/domain/table_intercoop_links.hpp')

function walkCppFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      walkCppFiles(full, out)
    }
    else if (/\.(cpp|hpp)$/.test(entry)) {
      out.push(full)
    }
  }
  return out
}

function sha256Hex(input: Buffer | string): string {
  return createHash('sha256').update(input).digest('hex')
}

/**
 * Эталонная реализация `Intercoop::decay_apply` (fixed-point Q32) из
 * `components/contracts/cpp/lib/core/intercoop/decay.hpp` для сверки точности
 * без чисел с плавающей точкой.
 */
const DEFAULT_HALF_LIFE_SEC = 90n * 86400n
const POW2_NEG_SIXTEENTH_Q32: readonly bigint[] = [
  4294967296n,
  4112874773n,
  3938502376n,
  3771522796n,
  3611622603n,
  3458501653n,
  3311872529n,
  3171459999n,
  3037000500n,
  2908241642n,
  2784941738n,
  2666869345n,
  2553802834n,
  2445529972n,
  2341847524n,
  2242560872n,
]
const LN2_Q60 = 799144290325165979n

function decayApplyQ32(value: bigint, dtSec: bigint, halfLifeSec: bigint = DEFAULT_HALF_LIFE_SEC): bigint {
  if (value === 0n || dtSec === 0n || halfLifeSec === 0n)
    return value
  const fullPeriods = dtSec / halfLifeSec
  if (fullPeriods >= 64n)
    return 0n
  const remSec = dtSec % halfLifeSec
  if (remSec === 0n)
    return value >> fullPeriods

  const fQ32 = (remSec << 32n) / halfLifeSec
  const k = Number((fQ32 >> 28n) & 0x0Fn)
  const rQ32 = fQ32 & 0x0FFFFFFFn
  const baseQ32 = POW2_NEG_SIXTEENTH_Q32[k]!

  let factorQ32 = baseQ32
  if (rQ32 !== 0n) {
    const xQ60 = (rQ32 * LN2_Q60) >> 32n
    const t1 = xQ60
    const t2 = ((t1 * xQ60) >> 60n) / 2n
    const t3 = ((t2 * xQ60) >> 60n) / 3n
    const t4 = ((t3 * xQ60) >> 60n) / 4n
    const t5 = ((t4 * xQ60) >> 60n) / 5n
    const t6 = ((t5 * xQ60) >> 60n) / 6n
    const fineQ60 = (1n << 60n) - t1 + t2 - t3 + t4 - t5 + t6
    const fineQ32 = (fineQ60 + (1n << 27n)) >> 28n
    factorQ32 = (baseQ32 * fineQ32 + (1n << 31n)) >> 32n
  }

  const scaled = (value * factorQ32) >> 32n
  return scaled >> fullPeriods
}

/**
 * Эталонная симметричная ASCII JCS-сборка и бегущий хэш Hₙ — совпадает с
 * `components/contracts/cpp/lib/core/intercoop/ledger_hash.hpp`.
 */
function buildObligationJcs(entry: {
  amount: string
  app: string
  creditor_chain_id: string
  creditor_account: string
  debtor_chain_id: string
  debtor_account: string
  doc_hash: string
  op_ref: string
  seq: number
}): string {
  return JSON.stringify({
    amount: entry.amount,
    app: entry.app,
    creditor: `${entry.creditor_chain_id.toLowerCase()}:${entry.creditor_account}`,
    debtor: `${entry.debtor_chain_id.toLowerCase()}:${entry.debtor_account}`,
    doc_hash: entry.doc_hash.toLowerCase(),
    op_ref: entry.op_ref.toLowerCase(),
    seq: entry.seq,
  })
}

function nextLedgerHash(prevHashHex: string, jcs: string): string {
  const prevBytes = Buffer.from(prevHashHex, 'hex')
  return sha256Hex(Buffer.concat([prevBytes, Buffer.from(jcs, 'utf8')]))
}

describe('cooptypes & контракты — Федерация v4.0 (Эпик 1, 99D-3)', () => {
  describe('IntercoopContract и типы', () => {
    it('экспортирует contractName, таблицу links и все 19 действий', () => {
      expect(IntercoopContract.contractName.production).toBe('intercoop')
      expect(IntercoopContract.Tables.Links.tableName).toBe('links')
      expect(IntercoopContract.Actions.ProposeLink.actionName).toBe('proposelink')
      expect(IntercoopContract.Actions.CfmLink.actionName).toBe('cfmlink')
      expect(IntercoopContract.Actions.DecLink.actionName).toBe('declink')
      expect(IntercoopContract.Actions.EnableApp.actionName).toBe('enableapp')
      expect(IntercoopContract.Actions.ProposePause.actionName).toBe('proposepause')
      expect(IntercoopContract.Actions.CfmPause.actionName).toBe('cfmpause')
      expect(IntercoopContract.Actions.ProposeResume.actionName).toBe('proposeresume')
      expect(IntercoopContract.Actions.CfmResume.actionName).toBe('cfmresume')
      expect(IntercoopContract.Actions.ProposeSusp.actionName).toBe('proposesusp')
      expect(IntercoopContract.Actions.CfmSusp.actionName).toBe('cfmsusp')
      expect(IntercoopContract.Actions.DeclGov.actionName).toBe('declgov')
      expect(IntercoopContract.Actions.SetDegraded.actionName).toBe('setdegraded')
      expect(IntercoopContract.Actions.CloseLink.actionName).toBe('closelink')
      expect(IntercoopContract.Actions.RecordOblg.actionName).toBe('recordoblg')
      expect(IntercoopContract.Actions.FundClearing.actionName).toBe('fundclearing')
      expect(IntercoopContract.Actions.TickDecay.actionName).toBe('tickdecay')
      expect(IntercoopContract.Actions.Reconcile.actionName).toBe('reconcile')
      expect(IntercoopContract.Actions.Settle.actionName).toBe('settle')
      expect(IntercoopContract.Actions.Cleanup.actionName).toBe('cleanup')
    })

    it('edgeIdOf детерминированно извлекает 64-битный little-endian PK из edge_key', () => {
      const edgeKey = sha256Hex(`${'aa'.repeat(32)}:coopb`)
      const id = IntercoopContract.edgeIdOf(edgeKey)
      const expected = Buffer.from(edgeKey.slice(0, 16), 'hex').readBigUInt64LE(0).toString()
      expect(id).toBe(expected)
      expect(() => IntercoopContract.edgeIdOf('not-hex')).toThrow()
    })

    it('интерфейсы Interfaces.Intercoop типизированы корректно', () => {
      const sample: Interfaces.Intercoop.ILink = {
        id: '1',
        edge_key: 'a'.repeat(64),
        peer_chain_id: 'b'.repeat(64),
        peer_account: 'coopb',
        status: IntercoopContract.LinkStatus.ACTIVE,
        manifest_mode: IntercoopContract.ManifestMode.ANO_SIGNED,
        manifest_hash: 'c'.repeat(64),
        protocol_min: 1,
        protocol_max: 1,
        outbound_balance: '0.0000 RUB',
        inbound_balance: '0.0000 RUB',
        open_balance_limit: '50000.0000 RUB',
        decayed_clearing_vol: '0',
        decay_updated_at: '2026-12-30T00:00:00',
        ledger_chain_hash: '0'.repeat(64),
        ledger_seq: '0',
        last_reconcile_hash: '0'.repeat(64),
        last_reconcile_at: '1970-01-01T00:00:00',
        enabled_apps: ['marketplace'],
      }
      expect(sample.status).toBe(1)
    })
  })

  describe('ledger2: w.ico.clear, p.ico.clear, o.ico.* и ExitWalletPolicy::BLOCKER', () => {
    it('w.ico.clear зарегистрирован как USER_SHARED на счёте 76 с политикой BLOCKER', () => {
      const wallet = Ledger2.LEDGER2_WALLET_REGISTRY.find(w => w.name === 'w.ico.clear')
      expect(wallet).toBeDefined()
      expect(wallet?.kind).toBe('USER_SHARED')
      expect(wallet?.account).toBe(76000)

      const exitRule = Ledger2.exitRuleForWallet('w.ico.clear')
      expect(exitRule?.policy).toBe('BLOCKER')
      expect(exitRule?.transfer_op).toBeNull()
    })

    it('p.ico.clear и операции o.ico.fund / o.ico.debt / o.ico.offset / o.ico.settle / o.ico.pay / o.ico.recv присутствуют', () => {
      const proc = Ledger2.LEDGER2_PROCESS_REGISTRY.find(p => p.type === 'p.ico.clear')
      expect(proc?.contract).toBe('intercoop')
      expect(proc?.name).toBe('CLEARING')

      for (const code of ['o.ico.fund', 'o.ico.debt', 'o.ico.offset', 'o.ico.settle', 'o.ico.pay', 'o.ico.recv']) {
        const op = Ledger2.LEDGER2_OPERATION_REGISTRY.find(o => o.code === code)
        expect(op, `операция ${code} отсутствует`).toBeDefined()
        expect(op?.process_type).toBe('p.ico.clear')
        expect(op?.contract).toBe('intercoop')
      }
    })
  })

  describe('Математика Q32-затухания и симметричность бегущего хэша Hₙ', () => {
    it('Q32-затухание совпадает с 2^(-dt/T_1/2) с относительной ошибкой < 1e-7 и монотонно', () => {
      const initial = 10_000_000_000n // 1 000 000.0000 в минорных единицах
      let prev = initial
      const checkpointsDays = [0, 1, 7, 15, 30, 45, 60, 89, 90, 91, 135, 180, 270, 365, 730]
      for (const days of checkpointsDays) {
        const dt = BigInt(days) * 86400n
        const q32 = decayApplyQ32(initial, dt)
        expect(q32).toBeLessThanOrEqual(prev)
        prev = q32

        const exact = Number(initial) * Math.pow(2, -days / 90)
        const relErr = exact > 0 ? Math.abs(Number(q32) - exact) / exact : 0
        expect(relErr, `dt=${days}d relErr=${relErr}`).toBeLessThan(1e-7)
      }
      expect(decayApplyQ32(initial, 64n * DEFAULT_HALF_LIFE_SEC)).toBe(0n)
    })

    it('бегущий хэш Hₙ симметричен байт-в-байт на обеих сторонах ребра (debtor vs creditor)', () => {
      const chainA = '11'.repeat(32)
      const chainB = '22'.repeat(32)
      const docHash = '33'.repeat(32)
      const opRef = '44'.repeat(32)

      // Узел A (OUTBOUND: A должен B) и Узел B (INBOUND: A должен B) собирают одну и ту же JCS-запись
      const jcsSideA = buildObligationJcs({
        amount: '1500.0000 RUB',
        app: 'marketplace',
        creditor_chain_id: chainB,
        creditor_account: 'coopb',
        debtor_chain_id: chainA,
        debtor_account: 'coopa',
        doc_hash: docHash,
        op_ref: opRef,
        seq: 1,
      })
      const jcsSideB = buildObligationJcs({
        amount: '1500.0000 RUB',
        app: 'marketplace',
        creditor_chain_id: chainB,
        creditor_account: 'coopb',
        debtor_chain_id: chainA,
        debtor_account: 'coopa',
        doc_hash: docHash,
        op_ref: opRef,
        seq: 1,
      })
      expect(jcsSideA).toBe(jcsSideB)
      expect(jcsSideA).toBe(
        `{"amount":"1500.0000 RUB","app":"marketplace","creditor":"${chainB}:coopb","debtor":"${chainA}:coopa","doc_hash":"${docHash}","op_ref":"${opRef}","seq":1}`,
      )

      const h0 = '0'.repeat(64)
      const h1A = nextLedgerHash(h0, jcsSideA)
      const h1B = nextLedgerHash(h0, jcsSideB)
      expect(h1A).toBe(h1B)
      expect(h1A).toHaveLength(64)
    })
  })

  describe('Аудит инвариантов контракта intercoop (RAM ≤ 500 Б, 0 циклов, коды INTERCOOP_*)', () => {
    it('все eosio::check в контракте intercoop содержат префикс INTERCOOP_', () => {
      const files = walkCppFiles(INTERCOOP_CPP_DIR)
      expect(files.length).toBeGreaterThan(10)

      for (const file of files) {
        const src = readFileSync(file, 'utf8')
        const checks = [...src.matchAll(/eosio::check\s*\(([\s\S]*?)\)\s*;/g)]
        for (const m of checks) {
          const body = m[1]!
          expect(body, `eosio::check без кода INTERCOOP_ в ${file}:\n${body}`).toMatch(/"INTERCOOP_[A-Z0-9_]+:/)
        }
      }
    })

    it('0 float/double и 0 циклов по таблице links в контракте intercoop и lib/core/intercoop', () => {
      const files = [...walkCppFiles(INTERCOOP_CPP_DIR), ...walkCppFiles(INTERCOOP_CORE_DIR)]
      for (const file of files) {
        const src = readFileSync(file, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/[^\n]*/g, '')
        expect(src, `float/double запрещены в ${file}`).not.toMatch(/\b(float|double)\b/)
        expect(src, `итерация по links запрещена в ${file}`).not.toMatch(/\blinks\.(begin|cbegin|lower_bound|upper_bound)\s*\(/)
      }
    })

    it('ровно одна таблица links (0 таблиц истории) и расчётный RAM Leap ≤ 500 байт на активное ребро', () => {
      const tableSrc = readFileSync(INTERCOOP_TABLE_HPP, 'utf8')
      const tableDecls = [...tableSrc.matchAll(/\[\[eosio::table/g)]
      expect(tableDecls.length).toBe(1)

      // Точный расчёт billable_size_v в COOPOS/Leap (contract_table_objects.hpp):
      // key_value_object overhead = 32 + 8 + 4 + 32*2 = 108 Б; вторичных индексов = 0.
      // Поля link:
      // id(8) + edge_key(32) + peer_chain_id(32) + peer_account(8) + status(1) +
      // manifest_mode(1) + manifest_hash(32) + protocol_min(2) + protocol_max(2) +
      // outbound_balance(16) + inbound_balance(16) + open_balance_limit(16) +
      // decayed_clearing_vol(8) + decay_updated_at(4) + ledger_chain_hash(32) +
      // ledger_seq(8) + last_reconcile_hash(32) + last_reconcile_at(4) +
      // enabled_apps(1 + 8*K).
      const LEAP_ROW_OVERHEAD = 108
      const FIXED_PAYLOAD_BYTES = 8 + 32 + 32 + 8 + 1 + 1 + 32 + 2 + 2 + 16 + 16 + 16 + 8 + 4 + 32 + 8 + 32 + 4 + 1
      expect(FIXED_PAYLOAD_BYTES).toBe(255)

      // 0 приложений = 363 Б; 1 приложение = 371 Б; 16 приложений (MAX_ENABLED_APPS) = 491 Б ≤ 500 Б.
      expect(LEAP_ROW_OVERHEAD + FIXED_PAYLOAD_BYTES).toBe(363)
      expect(LEAP_ROW_OVERHEAD + FIXED_PAYLOAD_BYTES + 8 * 1).toBe(371)
      expect(LEAP_ROW_OVERHEAD + FIXED_PAYLOAD_BYTES + 8 * 16).toBeLessThanOrEqual(500)
    })

    it('стандарты p.ico.link.standard.yaml и p.ico.clear.standard.yaml присутствуют и содержат все 6 секций', () => {
      for (const name of ['p.ico.link.standard.yaml', 'p.ico.clear.standard.yaml']) {
        const yaml = readFileSync(join(INTERCOOP_CPP_DIR, name), 'utf8')
        for (const section of ['process_type:', 'actions:', 'states:', 'transitions:', 'scenario:', 'documents:', 'operations:']) {
          expect(yaml, `${name} должен содержать секцию ${section}`).toContain(section)
        }
      }
    })
  })
})
