import type { Pinia } from 'pinia';
import type { Router } from 'vue-router';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { useCommandStore } from 'src/entities/Command';
import type { IWorkspaceConfig } from 'src/shared/lib/types/workspace';
import { extensionsRegistry, getAvailableExtensions } from './extensions-registry';
import { runRemotePass } from './remote-pass';
import { APPS_CATALOG_LIVE, registerLiveReload } from 'src/shared/lib/realtime';

// Виджеты приложений каталога импортируют проход напрямую из './remote-pass':
// импорт этого модуля из страниц замыкал цикл extensions-registry → install
// расширения → страница → виджет → этот модуль, и на сервере страница
// приложений оказывалась undefined при установке расширения «apps».
export { runRemotePass };

export async function useInitExtensionsProcess(router: Router, pinia?: Pinia) {
  const store = useDesktopStore(pinia);
  const commandStore = useCommandStore(pinia);

  // Получаем список всех доступных расширений
  const availableExtensions = getAvailableExtensions();

  // Загружаем все расширения из регистра
  for (const extensionName of availableExtensions) {
    try {

      const installFunction = extensionsRegistry[extensionName];
      const result = await installFunction();

      // Поддержка обоих форматов: массив или одиночный объект (для обратной совместимости)
      const workspaceConfigs: IWorkspaceConfig[] = Array.isArray(result) ? result : [result];
      // Обрабатываем каждый workspace из расширения
      for (const config of workspaceConfigs) {
        if (config?.workspace && config?.routes?.length) {

          // Записываем маршруты в соответствующий workspace. setRoutes
          // привязывает их только к столу, который бэкенд отдал для этого
          // кооператива (см. desktop.interactor): он отдаёт столы установленных
          // расширений, а здесь грузятся все расширения сборки. Стола нет —
          // значит расширение в кооперативе не установлено, это штатно, и
          // предупреждать не о чем (раньше шло 57 тыс. строк в неделю на узел).
          store.setRoutes(config.workspace, config.routes as any, config.defaultRoute);
          commandStore.register(config.workspace, config.commands);

          // Регистрируем маршруты в router, добавляя их в базовый родительский маршрут
          const baseRoute = router.getRoutes().find((r) => r.name === 'base');
          if (baseRoute) {
            config.routes.forEach((r: any) => {
              // Проверяем, не зарегистрирован ли уже маршрут
              const existingRoute = router.getRoutes().find((route) => route.name === r.name);
              if (!existingRoute) {
                router.addRoute('base', r);
              } else {
              }
            });
          }
        }
      }
    } catch (error) {
      // Продолжаем загрузку других расширений даже если одно не загрузилось,
      // но НЕ глотаем ошибку молча — иначе сломанный install выглядит как
      // «пустой стол» без единой подсказки в консоли.
      console.error(
        `📦 [InitExtensions] Не удалось загрузить расширение "${extensionName}":`,
        error,
      );
    }
  }

  // Epic 9 story 9.4 — remote-loader pass: fetch + eval install.js
  // пакетов из apps-catalog (см. remote-loader.ts).
  await runRemotePass(router, pinia);

  // Оркестратор поставил, обновил или снял приложение — ядро шлёт сигнал всем
  // пайщикам (опрос оркестратора ядром, 02.12.2026), проход подхватывает
  // перемену сразу. Прежде стол сам повторял проход раз в минуту: лента об
  // установке не сообщала. Открытой рамке хранилище рамок предлагает «Обновить».
  // Процесс зовётся повторно, когда в меню пайщика добавлен новый стол, — подписка одна.
  if (typeof window !== 'undefined' && !installedLiveRegistered) {
    installedLiveRegistered = true;
    registerLiveReload([APPS_CATALOG_LIVE.installed], () => runRemotePass(router));
  }
}

let installedLiveRegistered = false;


// Функция для динамической загрузки маршрутов конкретного расширения.
// Возвращает список workspace-конфигов расширения — вызывающий код
// (кнопки включения) использует `defaultRoute` первого стола для редиректа
// на «домашнюю» страницу расширения (для расширений с онбордингом это
// страница подключения, см. канон в EXTENSIONS_SCHEMA_SYSTEM.md).
export async function loadExtensionRoutes(
  extensionName: string,
  router: Router,
): Promise<IWorkspaceConfig[]> {
  const store = useDesktopStore();
  const commandStore = useCommandStore();

  try {

    // Получаем функцию установки из регистра
    const installFunction = extensionsRegistry[extensionName];

    if (!installFunction) {
      return [];
    }

    const result = await installFunction();

    // Поддержка обоих форматов: массив или одиночный объект (для обратной совместимости)
    const workspaceConfigs: IWorkspaceConfig[] = Array.isArray(result) ? result : [result];

    // Обрабатываем каждый workspace из расширения
    for (const config of workspaceConfigs) {
      if (config?.workspace && config?.routes?.length) {
        // Записываем маршруты в соответствующий workspace
        store.setRoutes(config.workspace, config.routes as any, config.defaultRoute);
        // Команды стола — вместе с маршрутами, чтобы новое приложение сразу
        // появилось в окне столов и отвечало на свои сочетания клавиш.
        commandStore.register(config.workspace, config.commands);

        // Регистрируем маршруты в router
        const baseRoute = router.getRoutes().find((r) => r.name === 'base');
        if (baseRoute) {
          config.routes.forEach((r: any) => {
            // Проверяем, не зарегистрирован ли уже маршрут
            const existingRoute = router
              .getRoutes()
              .find((route) => route.name === r.name);
            if (!existingRoute) {
              router.addRoute('base', r);
            } else {
            }
          });
        }
      }
    }

    return workspaceConfigs;
  } catch (error) {
    console.error(
      `📦 [LoadExtensionRoutes] Failed to load routes for extension "${extensionName}":`,
      error,
    );
    return [];
  }
}
