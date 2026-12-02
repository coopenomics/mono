/**
 * Сборка фронта приложения по адресу версии (487-39): перечень файлов в
 * описателе, сверка с архивом пакета, кэш и отдача файла.
 */
import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { contentTypeOf, isSafeAssetPath, parseFrontendFiles } from './frontend-files';
import { collectAssets, FrontendCacheService } from './frontend-cache.service';
import type { FrontendInstallSourcePort } from './ports';

const sha = (data: string) => createHash('sha256').update(data).digest('hex');
const INDEX = '<!doctype html><script type="module" src="./assets/app.js"></script>';
const APP = 'console.log(1)';

function descriptor(over: Record<string, unknown> = {}): Buffer {
  return Buffer.from(
    JSON.stringify({
      coopenomicsFrontend: 'frame',
      workspace: { name: 'greetings', title: 'Рассылки' },
      root: 'frontend/dist',
      entry: 'index.html',
      files: { 'index.html': sha(INDEX), 'assets/app.js': sha(APP) },
      ...over,
    }),
  );
}

const archiveOf = (files: Record<string, string>) => (p: string) => (p in files ? Buffer.from(files[p]) : null);
const ARCHIVE = archiveOf({ 'package/frontend/dist/index.html': INDEX, 'package/frontend/dist/assets/app.js': APP });

describe('isSafeAssetPath', () => {
  it('happy: обычные пути сборки', () => {
    for (const p of ['index.html', 'assets/index-AbC_1.js', 'assets/fonts/material@2.woff2']) expect(isSafeAssetPath(p)).toBe(true);
  });

  it('break: выход наверх, абсолютный путь, обратная косая, пустые части', () => {
    for (const p of ['../etc/passwd', 'assets/../../x', '/etc/passwd', 'a\\b', 'a//b', '', '.', 'a/./b']) expect(isSafeAssetPath(p)).toBe(false);
  });
});

describe('parseFrontendFiles', () => {
  it('happy: перечень файлов, папка сборки и входной файл', () => {
    expect(parseFrontendFiles(descriptor())).toEqual({
      root: 'frontend/dist',
      entry: 'index.html',
      files: { 'index.html': sha(INDEX), 'assets/app.js': sha(APP) },
    });
  });

  it('side: одностраничный описатель и не JSON — сборки нет', () => {
    expect(parseFrontendFiles(Buffer.from(JSON.stringify({ coopenomicsFrontend: 'frame', html: '<p>x</p>' })))).toBeNull();
    expect(parseFrontendFiles(Buffer.from('module.exports = {}'))).toBeNull();
  });

  it.each([
    ['путь файла с выходом наверх', { files: { '../x.js': sha('x'), 'index.html': sha(INDEX) } }],
    ['хэш не sha256', { files: { 'index.html': 'abc' } }],
    ['входного файла нет в перечне', { entry: 'main.html' }],
    ['папка сборки с выходом наверх', { root: '../..' }],
    ['пустой перечень', { files: {} }],
  ])('break: %s — описатель отклонён', (_title, over) => {
    expect(() => parseFrontendFiles(descriptor(over))).toThrow(/описатель фронта/);
  });
});

describe('collectAssets', () => {
  it('happy: файлы взяты из архива и сверены с перечнем', () => {
    const assets = collectAssets(descriptor(), ARCHIVE);
    expect([...(assets as Map<string, Buffer>).keys()].sort()).toEqual(['assets/app.js', 'index.html']);
  });

  it('break: содержимое файла в архиве расходится с хэшем перечня — пакет не кэшируется', () => {
    const tampered = archiveOf({ 'package/frontend/dist/index.html': INDEX, 'package/frontend/dist/assets/app.js': 'steal()' });
    expect(() => collectAssets(descriptor(), tampered)).toThrow(/sha256 файла сборки assets\/app.js/);
  });

  it('break: файла перечня нет в архиве; источник без архива', () => {
    expect(() => collectAssets(descriptor(), archiveOf({ 'package/frontend/dist/index.html': INDEX }))).toThrow(/нет в архиве/);
    expect(() => collectAssets(descriptor(), undefined)).toThrow(/архив/);
  });

  it('side: одностраничный фронт — файлов сборки нет', () => {
    expect(collectAssets(Buffer.from(JSON.stringify({ html: '<p/>' })), ARCHIVE)).toBeNull();
  });
});

describe('FrontendCacheService — сборка фронта', () => {
  async function cached(archive = ARCHIVE) {
    const dir = await mkdtemp(path.join(tmpdir(), 'frontend-cache-'));
    const content = descriptor();
    const source: FrontendInstallSourcePort = {
      fetchInstallScript: async () => ({ status: 'ok', content, declaredSha256: sha(content.toString()), version: '0.2.0', archive }),
    };
    const service = new FrontendCacheService(dir, source, null);
    return { service, outcome: await service.syncPackage('@voskhod/greetings') };
  }

  it('happy: файлы сборки в кэше и отдаются по версии с типом содержимого', async () => {
    const { service, outcome } = await cached();
    expect(outcome).toEqual(expect.objectContaining({ status: 'cached', version: '0.2.0' }));
    const index = await service.readAsset('voskhod', 'greetings', '0.2.0', 'index.html');
    expect(index?.content.toString()).toBe(INDEX);
    expect(index?.contentType).toBe('text/html; charset=utf-8');
    expect((await service.readAsset('voskhod', 'greetings', '0.2.0', 'assets/app.js'))?.contentType).toBe('text/javascript; charset=utf-8');
    expect((await service.read('voskhod', 'greetings'))?.meta.entry).toBe('index.html');
  });

  it('break: чужая версия, файл вне перечня, выход наверх — файла нет', async () => {
    const { service } = await cached();
    expect(await service.readAsset('voskhod', 'greetings', '0.1.0', 'index.html')).toBeNull();
    expect(await service.readAsset('voskhod', 'greetings', '0.2.0', 'assets/other.js')).toBeNull();
    expect(await service.readAsset('voskhod', 'greetings', '0.2.0', '../install.js')).toBeNull();
    expect(await service.readAsset('voskhod', 'greetings', '0.2.0', '../meta.json')).toBeNull();
  });

  it('happy: обновление — прежняя версия отдаётся до следующего обновления, список видит только действующую (02.12.2026)', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'frontend-cache-'));
    const content = descriptor();
    let version = '0.2.0';
    const source: FrontendInstallSourcePort = {
      fetchInstallScript: async () => ({ status: 'ok', content, declaredSha256: sha(content.toString()), version, archive: ARCHIVE }),
    };
    const service = new FrontendCacheService(dir, source, null);
    await service.syncPackage('@voskhod/greetings');
    version = '0.3.0';
    await service.syncPackage('@voskhod/greetings');
    // Открытая рамка 0.2.0 догружает свои файлы, новая рамка получает 0.3.0.
    expect((await service.readAsset('voskhod', 'greetings', '0.2.0', 'assets/app.js'))?.content.toString()).toBe(APP);
    expect((await service.readAsset('voskhod', 'greetings', '0.3.0', 'assets/app.js'))?.content.toString()).toBe(APP);
    expect((await service.list()).map((m) => m.version)).toEqual(['0.3.0']);
    version = '0.4.0';
    await service.syncPackage('@voskhod/greetings');
    expect(await service.readAsset('voskhod', 'greetings', '0.2.0', 'assets/app.js')).toBeNull();
    expect(await service.readAsset('voskhod', 'greetings', '0.3.0', 'assets/app.js')).not.toBeNull();
    // Снятие пакета стирает и прежнюю версию.
    await service.evict('@voskhod/greetings');
    expect(await service.readAsset('voskhod', 'greetings', '0.3.0', 'assets/app.js')).toBeNull();
  });

  it('break: подменённый файл в архиве — пакет отклонён, в кэш ничего не записано', async () => {
    const { service, outcome } = await cached(archiveOf({ 'package/frontend/dist/index.html': INDEX, 'package/frontend/dist/assets/app.js': 'steal()' }));
    expect(outcome.status).toBe('rejected');
    expect(await service.read('voskhod', 'greetings')).toBeNull();
  });
});

describe('contentTypeOf', () => {
  it('happy и side: известные расширения и двоичные данные по умолчанию', () => {
    expect(contentTypeOf('a/b.woff2')).toBe('font/woff2');
    expect(contentTypeOf('x.css')).toBe('text/css; charset=utf-8');
    expect(contentTypeOf('blob')).toBe('application/octet-stream');
  });
});
