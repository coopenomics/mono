/**
 * CLI-утилита подписи `compatibility-manifest.json` ключом АНО (FR10, 99D-5).
 *
 * Использование:
 *   pnpm -F @coopenomics/controller run intercoop:sign-manifest \
 *     --in ./compatibility-manifest.raw.json \
 *     --out ./compatibility-manifest.signed.json \
 *     --wif <PVT_K1_...>
 *
 * Приватный ключ можно передать через переменную окружения `INTERCOOP_ANO_WIF`
 * (предпочтительно, чтобы не оставлять ключ в истории оболочки).
 * Без флага `--out` результат печатается в stdout.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PrivateKey } from '@wharfkit/antelope';
import { canonicalJcs, type SignedCompatibilityManifest } from '@coopenomics/intercoop';
import {
  compatibilityManifestSchema,
  signedCompatibilityManifestSchema,
} from '@coopenomics/intercoop/schemas';
import {
  fastSha256Hex,
  signIntercoopDigest,
  verifyIntercoopDigestSignature,
} from '../src/infrastructure/intercoop/crypto/intercoop-signature.util';

export function signCompatibilityManifestPayload(
  rawManifest: unknown,
  wif: string,
): SignedCompatibilityManifest {
  const manifest = compatibilityManifestSchema.parse(rawManifest);
  const manifestHash = fastSha256Hex(canonicalJcs(manifest));
  const signature = signIntercoopDigest(manifestHash, wif);
  const signerPublicKey = PrivateKey.fromString(wif).toPublic().toString();

  const verified = verifyIntercoopDigestSignature(manifestHash, signature, [signerPublicKey]);
  if (!verified) {
    throw new Error('Self-verification of generated manifest signature failed');
  }

  return signedCompatibilityManifestSchema.parse({
    manifest,
    manifest_hash: manifestHash,
    signature,
    signer_public_key: signerPublicKey,
  });
}

function readArg(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : undefined;
}

function main(): void {
  const args = process.argv.slice(2);
  const inputPath = readArg(args, '--in');
  const outputPath = readArg(args, '--out');
  const wif = readArg(args, '--wif') ?? process.env.INTERCOOP_ANO_WIF;

  if (!inputPath) {
    process.stderr.write('Usage: sign-intercoop-manifest --in <manifest.json> [--out <signed.json>] [--wif <WIF>]\n');
    process.exit(2);
  }
  if (!wif) {
    process.stderr.write('Error: signing WIF key is required (--wif or INTERCOOP_ANO_WIF env)\n');
    process.exit(2);
  }

  const resolvedIn = path.resolve(inputPath);
  const rawJson = JSON.parse(fs.readFileSync(resolvedIn, 'utf-8')) as unknown;
  const signed = signCompatibilityManifestPayload(rawJson, wif);
  const formatted = `${JSON.stringify(signed, null, 2)}\n`;

  if (outputPath) {
    const resolvedOut = path.resolve(outputPath);
    fs.writeFileSync(resolvedOut, formatted, 'utf-8');
    process.stdout.write(`Signed manifest written to ${resolvedOut} (hash=${signed.manifest_hash}, v${signed.manifest.version})\n`);
  } else {
    process.stdout.write(formatted);
  }
}

if (require.main === module) {
  main();
}
