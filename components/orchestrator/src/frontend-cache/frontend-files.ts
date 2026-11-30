/**
 * Файлы сборки фронта приложения каталога (487-39).
 *
 * Описатель фронта (`install.js`) бывает двух видов: страница HTML строкой
 * (`html`) либо папка сборки (`root`, `entry`, `files`). Во втором случае узел
 * берёт файлы сборки из архива пакета и отдаёт их по адресу версии; рамка
 * стола грузит их по ссылке, страницы приложения подгружаются по требованию.
 *
 * Описатель перечисляет файлы с их sha256. Хэш самого описателя узел сверяет
 * с манифестом версии, поэтому каждый файл проверен цепочкой: файл, которого
 * нет в перечне или чьё содержимое расходится с хэшем, в кэш не попадает.
 */

/** Предел числа файлов сборки: защита диска узла от мусорного пакета. */
const FILES_MAX = 2000;

/** Путь файла сборки: части из латиницы, цифр и `._-@`, без выхода наверх. */
const ASSET_PATH_REGEX = /^(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9._@-]+(\/[A-Za-z0-9._@-]+){0,7}$/;

/** sha256 в шестнадцатеричной записи. */
const SHA256_REGEX = /^[a-f0-9]{64}$/;

/** Перечень файлов сборки из описателя. */
export interface FrontendFiles {
  /** Папка сборки в архиве пакета, относительно его корня (`frontend/dist`). */
  root: string;
  /** Входной файл рамки (`index.html`). */
  entry: string;
  /** Путь файла относительно `root` → sha256. */
  files: Record<string, string>;
}

/** Путь годится для файла сборки: без выхода наверх, без абсолютного адреса. */
export function isSafeAssetPath(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 255 && ASSET_PATH_REGEX.test(value);
}

/**
 * Перечень файлов из описателя. `null` — описатель одностраничный (`html`) или
 * не JSON: файлов сборки у пакета нет. Ошибка — перечень заявлен, но составлен
 * неверно: такой фронт в кэш не пишется.
 */
export function parseFrontendFiles(installJs: Buffer): FrontendFiles | null {
  let data: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(installJs.toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) return null;
    data = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  if (data.files === undefined) return null;
  const { root, entry, files } = data;
  if (!isSafeAssetPath(root)) throw new Error('описатель фронта: папка сборки вне формата');
  if (!isSafeAssetPath(entry)) throw new Error('описатель фронта: входной файл вне формата');
  if (typeof files !== 'object' || files === null || Array.isArray(files)) {
    throw new Error('описатель фронта: перечень файлов не объект');
  }
  const entries = Object.entries(files as Record<string, unknown>);
  if (entries.length === 0 || entries.length > FILES_MAX) {
    throw new Error(`описатель фронта: файлов сборки ${entries.length}, допустимо от 1 до ${FILES_MAX}`);
  }
  for (const [file, sha] of entries) {
    if (!isSafeAssetPath(file)) throw new Error(`описатель фронта: путь файла ${file} вне формата`);
    if (typeof sha !== 'string' || !SHA256_REGEX.test(sha)) throw new Error(`описатель фронта: хэш файла ${file} вне формата`);
  }
  if (!(entry in (files as Record<string, unknown>))) throw new Error('описатель фронта: входного файла нет в перечне');
  return { root, entry, files: files as Record<string, string> };
}

/** Типы содержимого файлов сборки. Прочее отдаётся как двоичные данные. */
const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  map: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
};

export function contentTypeOf(file: string): string {
  const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
  return CONTENT_TYPES[ext] ?? 'application/octet-stream';
}
