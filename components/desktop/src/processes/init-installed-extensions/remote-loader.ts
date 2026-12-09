// Загрузчик фронтов приложений каталога (E12-3, 487-18).
//
// На загрузке стола и по таймеру стол спрашивает у ядра фронты пакетов,
// УСТАНОВЛЕННЫХ у кооператива, и подключает каждый рабочим столом:
//   - список — REST `GET /v1/apps-catalog/installed-frontends`: ядро отдаёт
//     кэш оркестратора, где лежат только пакеты с действующей подпиской;
//     sha256 файла фронта там уже сверен с манифестом пакета;
//   - файл фронта — REST `GET /v1/apps-catalog/install/:scope/:name` с ключом
//     пайщика; стол сверяет sha256 тела с `X-Install-Script-Sha256`;
//   - файл — описатель изолированной рамки: стол показывает страницу
//     приложения в iframe без сети, связь с ядром — мост postMessage.
//
// Код издателя в окне стола не выполняется (решение владельца 29.11.2026):
// файл-сценарий `install.js` стол отвергает, пакет не подключается.
// Падение одного пакета не валит остальные.

import { reactive } from 'vue';
import axios from 'axios';
import type { Router } from 'vue-router';
import { env } from 'src/shared/config';
import { resolveAccessToken } from 'src/shared/api/access-token';
import type { IWorkspaceConfig } from 'src/shared/lib/types/workspace';
import { requireFrameDescriptor, setFrameCapabilities } from 'src/widgets/IsolatedAppFrame';
import { frameWorkspace } from './frame-descriptor';
import { registerFrameSurfaces } from './frame-surfaces';
import { setAppWalletCards } from './app-wallet-cards';
import { useAppFrames } from 'src/entities/AppVersion';

export interface RemoteExtensionDescriptor {
  packageId: string;
  scope: string;
  name: string;
  publisher: string;
  version: string | null;
  title: string;
  description: string;
  /**
   * Права пайщика из таблицы прав приложения (487-46): ядро получает их у
   * приложения-наследника встроенного расширения и прикладывает к списку.
   */
  grants: string[];
  /** Права рамки (`maps.yandex`): по ним стол передаёт рамке ключ службы. */
  frameCapabilities: string[];
}

/**
 * Распилить `@scope/name` на компоненты. `null` если формат не подходит —
 * безымянные / без scope пакеты на MVP не поддерживаем.
 */
function splitPackageId(
  packageId: string,
): { scope: string; name: string } | null {
  const match = /^@([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})$/.exec(
    packageId,
  );
  if (!match) return null;
  return { scope: match[1], name: match[2] };
}

interface InstalledFrontendMeta {
  packageId: string;
  scope: string;
  name: string;
  version: string;
  sha256: string;
  cachedAt: string;
  grants?: string[];
  /** Права рамки из манифеста действующей версии (`maps.yandex`). */
  frameCapabilities?: string[];
}

/**
 * Запросить у coopback список фронтов, фактически установленных у
 * кооператива (E12-3): coopback проксирует кэш orchestrator'а, где
 * лежат только пакеты с активной подпиской. Публичный каталог как
 * источник установки мёртв — он остаётся только витриной.
 *
 * `null` — узел не ответил: список неизвестен, и стол ничего не снимает
 * (04.12.2026). Пустой список значит «приложений нет», а не «узел занят».
 */
export async function fetchInstalledRemotePackages(
  coopname: string,
): Promise<RemoteExtensionDescriptor[] | null> {
  // coopname в запрос не передаётся: контур кооператива один, JWT и так
  // привязан к нему; параметр сохранён в сигнатуре для совместимости.
  void coopname;
  // Токен — общим источником (CoopID или легаси-ключ). Гость получает список
  // без прав пайщика: стол покажет ему только гостевые страницы (09.12.2026).
  const token = await resolveAccessToken();
  // Серверная отрисовка токена не имеет: рамки приложений живут только в
  // браузере, гостевые страницы стол подключает там же.
  if (!token && typeof window === 'undefined') return [];
  try {
    const response = await axios.get<{ items: InstalledFrontendMeta[] }>(
      `${env.BACKEND_URL}/v1/apps-catalog/installed-frontends`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    return (response.data.items ?? [])
      .map(installedDescriptor)
      .filter((desc): desc is RemoteExtensionDescriptor => desc !== null);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(
      '[remote-loader] не удалось получить список установленных фронтов:',
      msg,
    );
    return null;
  }
}

/** Только строки из перечня узла: права и права рамки. */
function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** Запись списка узла — описатель пакета; пакет с неподдерживаемым именем пропускается. */
function installedDescriptor(item: InstalledFrontendMeta): RemoteExtensionDescriptor | null {
  const coords = splitPackageId(item.packageId);
  if (!coords) {
    console.warn(`[remote-loader] пропуск пакета с неподдерживаемым packageId: ${item.packageId}`);
    return null;
  }
  return {
    packageId: item.packageId,
    scope: coords.scope,
    name: coords.name,
    publisher: coords.scope,
    version: item.version ?? null,
    title: item.packageId,
    description: '',
    grants: stringsOf(item.grants),
    frameCapabilities: stringsOf(item.frameCapabilities),
  };
}

/**
 * sha256 (hex) строки через WebCrypto — есть и в браузере, и в Node 20
 * (SSR). null — окружение без crypto.subtle (например http-стенд не на
 * localhost): сверку пропускаем с warn'ом, не ломая загрузку.
 */
async function computeSha256Hex(code: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(code));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Тело install.js пакета и заявленный кэшем оркестратора sha256. */
async function fetchInstallScript(
  desc: RemoteExtensionDescriptor,
): Promise<{ code: string; declaredSha: unknown; version: string | null }> {
  const token = await resolveAccessToken();
  const url = `${env.BACKEND_URL}/v1/apps-catalog/install/${encodeURIComponent(
    desc.scope,
  )}/${encodeURIComponent(desc.name)}`;
  const response = await axios.get<string>(url, {
    responseType: 'text',
    transformResponse: (data: unknown) =>
      typeof data === 'string' ? data : String(data),
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const code: string = response.data;
  if (typeof code !== 'string' || code.length === 0) {
    throw new Error('empty install.js response');
  }
  const headers = response.headers as Record<string, unknown>;
  return {
    code,
    declaredSha: headers['x-install-script-sha256'],
    version: typeof headers['x-package-version'] === 'string' ? headers['x-package-version'] : null,
  };
}

/**
 * E12-3: до разбора тело сверяется с `X-Install-Script-Sha256` —
 * заголовок едет из volume-кэша orchestrator'а, где sha уже проверен
 * против декларации манифеста. Расхождение = повреждение/подмена по
 * дороге → пакет не устанавливается.
 */
async function verifyInstallScript(
  code: string,
  declaredSha: unknown,
  desc: RemoteExtensionDescriptor,
): Promise<void> {
  if (typeof declaredSha !== 'string' || declaredSha.length !== 64) return;
  const actualSha = await computeSha256Hex(code);
  if (actualSha === null) {
    console.warn(
      `[remote-loader] crypto.subtle недоступен — sha256 install.js пакета ${desc.packageId} не сверен`,
    );
    return;
  }
  if (actualSha !== declaredSha) {
    throw new Error(
      // i18n-ignore: ошибка загрузки пакета для журнала разработчика — installRemoteExtensions ловит её и пишет в консоль, пайщику текст не показывается
      `sha256 install.js пакета ${desc.packageId} не совпал: ожидался ${declaredSha}, получен ${actualSha}`,
    );
  }
}

/**
 * Адрес входного файла сборки фронта (487-39): узел отдаёт файлы по адресу
 * версии, рамка грузит их по ссылке. `null` — фронт одностраничный.
 */
function frameSource(desc: RemoteExtensionDescriptor, entry: string | null, version: string | null): string | null {
  if (entry === null) return null;
  if (!version) {
    // i18n-ignore: ошибка загрузки пакета для журнала разработчика
    throw new Error(`пакет ${desc.packageId}: узел не назвал версию фронта — адрес сборки не построить`);
  }
  const parts = [desc.scope, desc.name, version, ...entry.split('/')].map(encodeURIComponent);
  return `${env.BACKEND_URL}/v1/apps-frontend/${parts.join('/')}`;
}

/** Скачать файл фронта пакета, сверить sha256 и подключить рамку: рабочий стол пакета. */
export async function loadRemoteExtension(
  desc: RemoteExtensionDescriptor,
): Promise<IWorkspaceConfig[]> {
  const { code, declaredSha, version } = await fetchInstallScript(desc);
  await verifyInstallScript(code, declaredSha, desc);
  const descriptor = requireFrameDescriptor(code, desc.packageId);
  const frameVersion = version ?? desc.version;
  const src = frameSource(desc, descriptor.entry, frameVersion);
  // Версия фронта — хранилищу рамок (02.12.2026): открытая рамка прежней версии
  // получает тост «Обновить», закрытая — новый адрес сразу.
  // Тост называет приложение, а не его первый стол («Стол заказов», не «Стол заказчика»).
  useAppFrames().offer(desc.packageId, descriptor.appTitle ?? descriptor.workspace.title, {
    version: frameVersion,
    src,
    html: descriptor.html ?? '',
    coreOperations: descriptor.coreOperations,
    chainTables: descriptor.chainTables,
  });
  // Число у пункта меню, вкладка участка и окно поверх стола — из описателя (487-46).
  registerFrameSurfaces(desc.packageId, descriptor, src);
  setAppWalletCards(desc.packageId, descriptor.walletCards);
  return frameWorkspace(desc.packageId, descriptor, src);
}

/**
 * Память pass'а: столы уже подключённых в этой SPA-сессии пакетов.
 * Ключ — `packageId@version`: новая версия пакета считается новым
 * кандидатом на установку (тот же файл повторно не скачивается), а
 * столы прежних остаются в памяти — выключенное и снова включённое
 * приложение возвращается на стол без повторной загрузки.
 */
const installedRemoteConfigs = new Map<string, IWorkspaceConfig[]>();

/**
 * Последние подключённые столы пакета (04.12.2026, слово владельца): новая
 * версия не загрузилась — стол остаётся на прежней, а не пропадает до
 * следующего прохода. Стол снимается только когда пакета нет в списке узла.
 */
const lastRemoteConfigs = new Map<string, IWorkspaceConfig[]>();

function remoteKeyOf(desc: RemoteExtensionDescriptor): string {
  return `${desc.packageId}@${desc.version ?? 'unversioned'}`;
}

/** Столы одного пакета каталога вместе с его именем. */
export interface RemotePackageWorkspaces {
  packageId: string;
  configs: IWorkspaceConfig[];
  /** Права пайщика из таблицы прав приложения; свежие на каждом проходе. */
  grants: string[];
}

/**
 * Один pass remote-loader'а: получить список → загрузить каждый НОВЫЙ
 * (не установленный в этой сессии) → отдать слитый массив workspace'ов
 * вызывателю, который сам впишет их в store/router.
 *
 * Pass идемпотентен — его можно вызывать периодически (auto-refresh
 * «workspace появился без F5», см. Architecture v3 шаг 18): уже
 * установленные пакеты пропускаются по `packageId@version`.
 *
 * Падение одного пакета не должно валить остальные (try/catch per item).
 */
/**
 * Причина, по которой стол не подключил фронт пакета каталога: описатель
 * составлен неверно, файл не загрузился. Без неё приложение пропадало из меню
 * молча — ошибка была только в консоли браузера (стенд 5, 09.12.2026:
 * описание карточки кошелька длиннее предела). Экран установки приложения
 * показывает причину на шаге «Стол добавляется в меню».
 */
export const remoteLoadFailures = reactive(new Map<string, string>());

export async function installRemoteExtensions(
  coopname: string,
  router: Router,
): Promise<RemotePackageWorkspaces[] | null> {
  // router зарезервирован для будущей story 11.x (sandbox-аутоинъекция
  // роутов из install.js без возврата в caller); сейчас caller сам
  // вписывает routes в `router.addRoute('base', ...)`.
  void router;
  const descriptors = await fetchInstalledRemotePackages(coopname);
  if (descriptors === null) return null;
  const all: RemotePackageWorkspaces[] = [];
  for (const desc of descriptors) {
    // Права рамки обновляются каждым проходом: пересогласие прав при
    // обновлении версии доходит до рамки без перезагрузки стола.
    setFrameCapabilities(desc.packageId, desc.frameCapabilities);
    const key = remoteKeyOf(desc);
    const cached = installedRemoteConfigs.get(key);
    if (cached) {
      lastRemoteConfigs.set(desc.packageId, cached);
      all.push({ packageId: desc.packageId, configs: cached, grants: desc.grants });
      continue;
    }
    try {
      const cfgs = await loadRemoteExtension(desc);
      installedRemoteConfigs.set(key, cfgs);
      lastRemoteConfigs.set(desc.packageId, cfgs);
      all.push({ packageId: desc.packageId, configs: cfgs, grants: desc.grants });
      remoteLoadFailures.delete(desc.packageId);
      console.log(
        `[remote-loader] установлен ${desc.packageId}${desc.version ? '@' + desc.version : ''} (${cfgs.length} workspace[ов])`,
      );
    } catch (err) {
      console.error(
        `[remote-loader] не удалось установить ${desc.packageId}:`,
        err,
      );
      remoteLoadFailures.set(desc.packageId, err instanceof Error ? err.message : String(err));
      // Прежняя версия остаётся на столе; новую подключит следующий проход.
      const previous = lastRemoteConfigs.get(desc.packageId);
      if (previous) all.push({ packageId: desc.packageId, configs: previous, grants: desc.grants });
    }
  }
  return all;
}
