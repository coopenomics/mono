import crypto from 'node:crypto'
import { PrivateKey } from 'eosjs/dist/eosjs-key-conversions'

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex')
}

/** Каноническая JCS-сериализация (RFC 8785) для JSON-объектов с детерминированной сортировкой ключей. */
export function canonicalJcs(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(item => canonicalJcs(item)).join(',')}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter(k => obj[k] !== undefined)
    .sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJcs(obj[k])}`).join(',')}}`
}

/**
 * Собирает и подписывает манифест совместимости `compatibility-manifest.json` v1.0,
 * строго соответствующий `signedCompatibilityManifestSchema` из `@coopenomics/intercoop/schemas`.
 */
export function buildSignedManifest(
  codeHashesByContract: Record<string, string[]>,
  anoWif: string,
  version = 1,
) {
  const coreContracts: Record<string, { allowed_code_hashes: string[] }> = {}
  for (const [name, hashes] of Object.entries(codeHashesByContract)) {
    coreContracts[name] = { allowed_code_hashes: [...new Set(hashes.map(h => h.toLowerCase()))] }
  }

  const manifest = {
    schema_version: '1.0' as const,
    version,
    published_at: new Date().toISOString(),
    protocol_min: 1,
    protocol_max: 1,
    jurisdictions: {
      RU: {
        jurisdiction: 'RU',
        allowed_units: ['RUB'],
        core_contracts: coreContracts,
      },
      GLOBAL: {
        jurisdiction: 'GLOBAL',
        allowed_units: ['RUB'],
        core_contracts: coreContracts,
      },
    },
    apps: {
      interprobe: {
        app: 'interprobe',
        allowed_dto_versions: ['1.0'],
        contracts: {},
      },
      marketplace: {
        app: 'marketplace',
        allowed_dto_versions: ['1.0'],
        contracts: {},
      },
    },
    rules: [
      {
        id: 'core-intercoop-required',
        description: 'Обязательные базовые контракты Уровня 1 Федерации',
        min_protocol_version: 1,
        requires_contracts: ['intercoop', 'registrator', 'soviet', 'wallet', 'ledger2'],
      },
    ],
  }

  const jcs = canonicalJcs(manifest)
  const manifestHash = sha256Hex(jcs)
  const key = PrivateKey.fromString(anoWif)

  return {
    manifest,
    manifest_hash: manifestHash,
    signature: key.sign(Buffer.from(manifestHash, 'hex'), false).toString(),
    signer_public_key: key.getPublicKey().toString(),
  }
}
