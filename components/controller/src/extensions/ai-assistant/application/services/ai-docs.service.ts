// i18n-ignore-file: технический сервис загрузки и индексации внешней документации
import { Inject, Injectable } from '@nestjs/common';
import { LOGGER_PORT, type ILoggerPort } from '@coopenomics/innercoop';
import { assertSafeExternalUrl, readResponseTextWithLimit } from './ai-url-safety';

export const DOCS_BASE_URL = 'https://docs.blago.coop';
const DOCS_INDEX_URL = `${DOCS_BASE_URL}/search/search_index.json`;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 час
const MAX_DOC_CHARS = 6_000;

interface DocEntry {
  location: string;
  title: string;
  plainText: string;
  searchTitle: string;
  searchText: string;
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

@Injectable()
export class AiDocsService {
  private cache: DocEntry[] = [];
  private loadedAt = 0;
  private loadingPromise: Promise<DocEntry[]> | null = null;

  constructor(@Inject(LOGGER_PORT) private readonly logger: ILoggerPort) {
    this.logger.setContext(AiDocsService.name);
  }

  private async ensureLoaded(): Promise<DocEntry[]> {
    const now = Date.now();
    if (this.cache.length > 0 && now - this.loadedAt < CACHE_TTL_MS) {
      return this.cache;
    }
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = (async () => {
      const controller = new AbortController();
      // timing: timeout — предел ожидания загрузки индекса документации
      const timeout = setTimeout(() => controller.abort(), 15_000);
      try {
        await assertSafeExternalUrl(DOCS_INDEX_URL);
        const res = await fetch(DOCS_INDEX_URL, { signal: controller.signal, redirect: 'error' });
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          this.logger.warn(`Failed to fetch docs index: HTTP ${res.status}`);
          return this.cache;
        }
        const rawText = await readResponseTextWithLimit(res);
        const json = JSON.parse(rawText) as {
          docs?: Array<{ location?: string; title?: string; text?: string }>;
        };
        const rawDocs = Array.isArray(json.docs) ? json.docs : [];
        const entries: DocEntry[] = rawDocs
          .filter((d) => typeof d.title === 'string' && d.title.trim().length > 0)
          .map((d) => {
            const location = String(d.location ?? '').replace(/^\/+/, '');
            const title = String(d.title ?? '').trim();
            const plainText = stripHtml(String(d.text ?? ''));
            return {
              location,
              title,
              plainText,
              searchTitle: title.toLowerCase(),
              searchText: plainText.toLowerCase(),
            };
          });

        this.cache = entries;
        this.loadedAt = Date.now();
        this.logger.log(`Loaded ${entries.length} docs sections from ${DOCS_BASE_URL}`);
        return entries;
      } catch (err: unknown) {
        this.logger.warn(`Docs index fetch error: ${err instanceof Error ? err.message : String(err)}`);
        return this.cache;
      } finally {
        clearTimeout(timeout);
        this.loadingPromise = null;
      }
    })();

    return this.loadingPromise;
  }

  async searchDocs(
    query: string,
    limit = 6
  ): Promise<Array<{ location: string; title: string; url: string; snippet: string }>> {
    const docs = await this.ensureLoaded();
    if (docs.length === 0) return [];

    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .map((s) => s.replace(/[^a-zа-яё0-9_]/gi, '').trim())
      .filter((s) => s.length >= 2)
      .map((s) => (s.length >= 6 ? s.slice(0, s.length - 2) : s));

    if (terms.length === 0) return [];

    const scored: Array<{ doc: DocEntry; score: number }> = [];
    for (const doc of docs) {
      let score = 0;
      for (const t of terms) {
        if (doc.searchTitle.includes(t)) score += 5;
        if (doc.searchText.includes(t)) score += 1;
      }
      if (score > 0) scored.push({ doc, score });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, Math.min(limit, 10)).map(({ doc }) => ({
      location: doc.location,
      title: doc.title,
      url: `${DOCS_BASE_URL}/${doc.location}`,
      snippet: doc.plainText.slice(0, 260),
    }));
  }

  async readDoc(location: string): Promise<{ title: string; url: string; content: string } | null> {
    const docs = await this.ensureLoaded();
    const clean = location.replace(/^\/+/, '').trim();
    const exact = docs.find((d) => d.location === clean);
    if (!exact) return null;

    // Если это корневая страница (без #), объединяем также её подразделы, чтобы дать полную инструкцию
    let combined = exact.plainText;
    if (!clean.includes('#')) {
      const prefix = `${clean}#`;
      const children = docs.filter((d) => d.location.startsWith(prefix));
      if (children.length > 0) {
        combined = [
          exact.plainText,
          ...children.map((c) => `\n## ${c.title}\n${c.plainText}`),
        ]
          .filter(Boolean)
          .join('\n');
      }
    }

    return {
      title: exact.title,
      url: `${DOCS_BASE_URL}/${exact.location}`,
      content:
        combined.length > MAX_DOC_CHARS
          ? `${combined.slice(0, MAX_DOC_CHARS)}… [обрезано]`
          : combined,
    };
  }
}
