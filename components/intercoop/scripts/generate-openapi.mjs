#!/usr/bin/env node
/**
 * Генерирует `dist/openapi.json` (OpenAPI 3.1.0) из строгих `.strict()`
 * Zod-схем собранного подпути `@coopenomics/intercoop/schemas`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { buildOpenApiDocument } = await import(resolve(PKG_ROOT, 'dist/schemas/index.mjs'));

const doc = buildOpenApiDocument();
const outFile = resolve(PKG_ROOT, 'dist/openapi.json');
mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
console.log(`@coopenomics/intercoop: записан ${outFile} (OpenAPI ${doc.openapi}, путей: ${Object.keys(doc.paths).length})`);
