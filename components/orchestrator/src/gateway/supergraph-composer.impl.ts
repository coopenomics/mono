/**
 * @fileoverview Реальный импл {@link SupergraphComposerPort} — Story 10.3b.
 *
 * Для каждого subgraph'а из registry делает federation-introspection
 * (`{ _service { sdl } }` — стандартный механизм Apollo Federation,
 * его отдаёт и coopback на `ApolloFederationDriver`, и расширения на
 * `@coopenomics/extension-sdk`), затем собирает supergraph SDL через
 * `@apollo/composition.composeServices` — той же библиотекой, которой
 * пользуется `IntrospectAndCompose` внутри Apollo Gateway.
 *
 * Ошибки композиции (несовместимые схемы, недоступный subgraph)
 * пробрасываются наверх — менеджер не обновляет fingerprint и
 * повторит попытку на следующем tick'е.
 *
 * Перед сведением схема каждого приложения каталога проверяется правилом
 * (`@coopenomics/extension-sdk/subgraph-rules`): собственные типы и поля
 * запросов — с приставкой по имени пакета, общие типы — в форме ядра.
 * Нарушение — отказ с причиной: проверка на стороне издателя узел не
 * защищает, выпуск можно собрать и без набора издателя (03.12.2026).
 */
import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { parse } from 'graphql';
import { composeServices } from '@apollo/composition';
import { checkAppSubgraph } from '@coopenomics/extension-sdk/subgraph-rules';
import type { SupergraphComposerPort } from './supergraph-manager';
import type { SubgraphDescriptor } from './subgraph-registry.service';

const SDL_QUERY = '{ _service { sdl } }';
const REQUEST_TIMEOUT_MS = 10_000;
/**
 * Сколько держать схему подграфа. Сборка с исключением приложения сводит
 * подграфы по одному — без запоминания схема ядра запрашивалась бы на
 * каждом шаге.
 */
const SDL_CACHE_MS = 5_000;

/** Приложение каталога — пакет `@область/имя`; ядро записано иначе (`core@coopback`). */
export const isCatalogApp = (s: SubgraphDescriptor): boolean => (s.packageId ?? '').startsWith('@');

/** Схема приложения нарушает правило схемы платформы. */
export class SubgraphRuleError extends Error {
  constructor(
    readonly subgraph: string,
    readonly violations: ReadonlyArray<{ subject: string; reason: string }>,
  ) {
    super(
      `схема ${subgraph} нарушает правило схемы платформы: ` +
        violations.map((v) => `${v.subject} — ${v.reason}`).join('; '),
    );
  }
}

export class IntrospectionSupergraphComposer implements SupergraphComposerPort {
  private readonly logger = new Logger(IntrospectionSupergraphComposer.name);

  private readonly sdlCache = new Map<string, { sdl: string; at: number }>();

  async compose(subgraphs: ReadonlyArray<SubgraphDescriptor>): Promise<string> {
    const sdls = await Promise.all(subgraphs.map((s) => this.cachedSdl(s.url)));
    const coreIndex = subgraphs.findIndex((s) => !isCatalogApp(s));
    if (coreIndex >= 0) {
      subgraphs.forEach((s, i) => {
        if (!isCatalogApp(s)) return;
        const violations = checkAppSubgraph({ coreSdl: sdls[coreIndex], appSdl: sdls[i], packageId: s.packageId as string });
        if (violations.length > 0) throw new SubgraphRuleError(s.name, violations);
      });
    }
    const services = subgraphs.map((s, i) => ({ name: s.name, url: s.url, typeDefs: parse(sdls[i]) }));
    const result = composeServices(services);
    if (result.errors && result.errors.length > 0) {
      throw new Error(
        `supergraph compose failed: ${result.errors.map((e) => e.message).join('; ')}`,
      );
    }
    if (typeof result.supergraphSdl !== 'string' || result.supergraphSdl.length === 0) {
      throw new Error('supergraph compose: пустой supergraphSdl');
    }
    this.logger.debug(`composed supergraph from ${services.length} subgraphs`);
    return result.supergraphSdl;
  }

  /** Хеш схем подграфов: имя, адрес и текст схемы каждого, в порядке имён. */
  async sdlFingerprint(subgraphs: ReadonlyArray<SubgraphDescriptor>): Promise<string> {
    const sorted = subgraphs.slice().sort((a, b) => a.name.localeCompare(b.name));
    const sdls = await Promise.all(sorted.map((s) => this.cachedSdl(s.url)));
    const hash = createHash('sha256');
    sorted.forEach((s, i) => hash.update(`${s.name}\n${s.url}\n${sdls[i]}\n`));
    return hash.digest('hex');
  }

  private async cachedSdl(url: string): Promise<string> {
    const hit = this.sdlCache.get(url);
    if (hit && Date.now() - hit.at < SDL_CACHE_MS) return hit.sdl;
    const sdl = await this.fetchSdl(url);
    this.sdlCache.set(url, { sdl, at: Date.now() });
    return sdl;
  }

  private async fetchSdl(url: string): Promise<string> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: SDL_QUERY }),
        signal: ctrl.signal,
      });
      if (!resp.ok) {
        throw new Error(`subgraph ${url} → HTTP ${resp.status}`);
      }
      const body = (await resp.json()) as { data?: { _service?: { sdl?: string } } };
      const sdl = body.data?._service?.sdl;
      if (typeof sdl !== 'string' || sdl.length === 0) {
        throw new Error(`subgraph ${url}: пустой _service.sdl — это federation-subgraph?`);
      }
      return sdl;
    } finally {
      clearTimeout(timer);
    }
  }
}
