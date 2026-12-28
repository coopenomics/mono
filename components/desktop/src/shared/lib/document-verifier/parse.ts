import { unzipSync } from 'fflate';
import {
  DocumentParseError,
  type PackageManifest,
  type ParsedDocument,
  type ParseResult,
  type SigFile,
} from './types';

const decoder = new TextDecoder();

/**
 * Восстанавливает UTF-8 имя записи ZIP, если упаковщик записал байты UTF-8
 * без флага bit-11 и `fflate` прочитал имя как latin1.
 */
export function recoverUtf8Name(name: string): string {
  for (let i = 0; i < name.length; i++) {
    if (name.charCodeAt(i) > 0xff) return name;
  }
  try {
    const bytes = Uint8Array.from(name, (ch) => ch.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return name;
  }
}

function parseSigText(text: string, sourceLabel: string): SigFile {
  try {
    const parsed = JSON.parse(text) as SigFile;
    if (!parsed || typeof parsed !== 'object' || !parsed.canonical || !Array.isArray(parsed.signatures)) {
      throw new Error('invalid .coopsig schema');
    }
    return parsed;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new DocumentParseError('invalidSigFile', { file: sourceLabel, error: message });
  }
}

/** Разбор одиночной пары PDF + `.coopsig`. */
export async function parseSingle(pdf: File, sig: File): Promise<ParseResult> {
  const sigJson = parseSigText(await sig.text(), sig.name);
  const pdfBytes = new Uint8Array(await pdf.arrayBuffer());
  return {
    documents: [
      {
        name: pdf.name.replace(/\.pdf$/i, ''),
        pdf: pdfBytes,
        sig: sigJson,
        legacy: false,
      },
    ],
    isPackage: false,
  };
}

function buildZipNameMap(files: Record<string, Uint8Array>): Map<string, Uint8Array> {
  const byName = new Map<string, Uint8Array>();
  for (const [raw, data] of Object.entries(files)) {
    byName.set(raw, data);
    const fixed = recoverUtf8Name(raw);
    if (fixed !== raw && !byName.has(fixed)) {
      byName.set(fixed, data);
    }
  }
  return byName;
}

function parseManifestZip(
  manifestRaw: Uint8Array,
  byName: Map<string, Uint8Array>
): ParseResult {
  const pick = (path: string): Uint8Array | undefined => byName.get(path) ?? byName.get(recoverUtf8Name(path));

  let manifest: PackageManifest;
  try {
    manifest = JSON.parse(decoder.decode(manifestRaw)) as PackageManifest;
  } catch {
    throw new DocumentParseError('corruptedManifest');
  }
  if (!Array.isArray(manifest.documents) || manifest.documents.length === 0) {
    throw new DocumentParseError('emptyManifest');
  }

  const documents: ParsedDocument[] = manifest.documents.map((entry) => {
    const pdf = pick(entry.document);
    const sigRaw = pick(entry.signature);
    if (!pdf || !sigRaw) {
      throw new DocumentParseError('missingPackageEntry', { name: entry.name });
    }
    return {
      name: entry.name,
      pdf,
      sig: parseSigText(decoder.decode(sigRaw), entry.signature),
      legacy: false,
    };
  });
  return { documents, isPackage: true };
}

function parseUnmanifestedZip(files: Record<string, Uint8Array>): ParseResult {
  const documents: ParsedDocument[] = [];
  for (const path of Object.keys(files)) {
    if (!/\.pdf$/i.test(path)) continue;
    const base = path.replace(/\.pdf$/i, '');
    const sigRaw = files[`${base}.coopsig`];
    if (!sigRaw) continue;
    documents.push({
      name: recoverUtf8Name(base),
      pdf: files[path]!,
      sig: parseSigText(decoder.decode(sigRaw), recoverUtf8Name(`${base}.coopsig`)),
      legacy: Boolean(files[`${base}.signature.txt`]),
    });
  }

  if (documents.length === 0) {
    throw new DocumentParseError('noPairsInZip');
  }
  return { documents, isPackage: documents.length > 1 };
}

/** Разбор ZIP-архива из сырых байтов (используется и в браузере, и в модульных тестах). */
export function parseZipBytes(bytes: Uint8Array): ParseResult {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new DocumentParseError('corruptedZip', { error: message });
  }

  const byName = buildZipNameMap(files);
  const manifestRaw = byName.get('manifest.json');
  return manifestRaw ? parseManifestZip(manifestRaw, byName) : parseUnmanifestedZip(files);
}

/** Разбор загруженного `.zip`-архива. */
export async function parseZip(zip: File): Promise<ParseResult> {
  return parseZipBytes(new Uint8Array(await zip.arrayBuffer()));
}

function classifyUploadedFiles(files: File[]) {
  return {
    zips: files.filter((f) => /\.zip$/i.test(f.name)),
    pdfs: files.filter((f) => /\.pdf$/i.test(f.name)),
    sigs: files.filter((f) => /\.coopsig$/i.test(f.name)),
    unknown: files.filter((f) => !/\.(zip|pdf|coopsig)$/i.test(f.name)),
  };
}

/** Разбор произвольного набора выбранных пользователем файлов (`.zip` либо пара `.pdf` + `.coopsig`). */
export async function parseUploadedFiles(files: File[]): Promise<ParseResult> {
  if (!files || files.length === 0) {
    throw new DocumentParseError('emptyFiles');
  }

  const { zips, pdfs, sigs, unknown } = classifyUploadedFiles(files);
  if (unknown.length > 0) {
    throw new DocumentParseError('unsupportedFormat', {
      files: unknown.map((f) => f.name).join(', '),
    });
  }
  if (zips.length > 0) {
    if (files.length > 1) throw new DocumentParseError('mixedZip');
    return parseZip(zips[0]!);
  }
  if (pdfs.length === 1 && sigs.length === 1) {
    return parseSingle(pdfs[0]!, sigs[0]!);
  }
  if (sigs.length === 0) throw new DocumentParseError('missingSig');
  if (pdfs.length === 0) throw new DocumentParseError('missingPdf');
  throw new DocumentParseError('invalidPairCount');
}
