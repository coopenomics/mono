#!/usr/bin/env node
/**
 * Схема пробного приложения на общих типах SDK — для проверки в CI, что
 * приложение, которое отдаёт документ, подписи с сертификатом, транзакцию и
 * принимает подписанный документ и пагинацию, сводится со схемой ядра.
 *
 *   node scripts/print-sample-subgraph.cjs <файл схемы>
 *
 * Запуск после сборки SDK (`dist`). Сводку делает набор издателя:
 * `node components/app-kit/scripts/check-subgraph.mjs <ядро> <этот файл> sample`.
 * Пробное приложение повторяет то, что делает настоящее приложение с
 * документами: типы — из `@coopenomics/extension-sdk/graphql` без копий,
 * резолвер сертификата подписанта — провайдером, свои поля запросов — со
 * своей приставкой.
 */
require('reflect-metadata');
const { writeFileSync } = require('node:fs');
const { Args, Mutation, Query, Resolver } = require('@nestjs/graphql');
const g = require('../dist/graphql');

class SampleAppResolver {
  sampleAppDocument() {
    return null;
  }
  sampleAppTransaction() {
    return null;
  }
  sampleAppSign() {
    return null;
  }
}

function decorate(name, decorator, params = []) {
  const proto = SampleAppResolver.prototype;
  // В JS без компилятора TypeScript нет метаданных `design:*`; Nest читает их
  // даже при явном thunk'е типа, поэтому они задаются руками.
  Reflect.defineMetadata('design:paramtypes', params.map(() => Object), proto, name);
  Reflect.defineMetadata('design:returntype', Object, proto, name);
  params.forEach((paramDecorator, index) => paramDecorator(proto, name, index));
  decorator(proto, name, Object.getOwnPropertyDescriptor(proto, name));
}

decorate('sampleAppDocument', Query(() => g.DocumentAggregateDTO, { nullable: true }), [
  Args('options', { type: () => g.PaginationInputDTO, nullable: true }),
]);
decorate('sampleAppTransaction', Query(() => g.TransactionDTO, { nullable: true }));
decorate('sampleAppSign', Mutation(() => g.DocumentAggregateDTO, { nullable: true }), [
  Args('document', { type: () => g.SignedDigitalDocumentInputDTO }),
  Args('meta', { type: () => g.GenerateMetaDocumentInputDTO, nullable: true }),
  Args('options', { type: () => g.GenerateDocumentOptionsInputDTO, nullable: true }),
]);
Resolver()(SampleAppResolver);

async function main() {
  const target = process.argv[2];
  if (!target) throw new Error('не задан файл схемы');
  const sdl = await g.buildSubgraphSdl([SampleAppResolver, g.SignerCertificateResolver]);
  writeFileSync(target, sdl);
  console.log(`схема пробного приложения: ${target}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
