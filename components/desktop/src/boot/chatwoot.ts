import { boot } from 'quasar/wrappers';
import { currentLocale } from 'src/shared/i18n';
import { useActionsStore } from 'src/shared/lib/stores/actions.store';
import { useSessionStore } from 'src/entities/Session';
import { useSystemStore } from 'src/entities/System/model';

export default boot(async ({ app }) => {
  // ChatWoot работает только на клиенте
  if (process.env.SERVER) {
    return;
  }

  try {
    // Динамический импорт ChatWoot только на клиенте
    const { createChatWoot } = await import('@productdevbook/chatwoot/vue');

    // Глобальная инициализация ChatWoot - оборачиваем в отдельный try-catch
    let chatwoot;
    try {
      chatwoot = createChatWoot({

      init: {
        websiteToken: '5Fk9KiCGW3HaSD6qj8Rijgho',
        baseUrl: 'https://support.coopenomics.world'
      },
      settings: {
        // Языки платформы — подмножество языков виджета (ru, en, …).
        locale: currentLocale() as 'ru',
        position: 'right',
        launcherTitle: '',
        hideMessageBubble: true
      },
      partytown: false,
      });
    } catch (initError) {
      console.error('Failed to create ChatWoot instance:', initError);
      return; // Выходим из функции, не продолжаем инициализацию
    }

    try {
      app.use(chatwoot);
    } catch (useError) {
      console.error('Failed to use ChatWoot plugin:', useError);
      return; // Выходим из функции
    }

    // Регистрируем действие для открытия чата
    const actionsStore = useActionsStore();

    // SDK ChatWoot грузится с внешнего хоста (support.coopenomics.world).
    // Ждём готовности SDK с ЖЁСТКИМ таймаутом — без него опрос длился бы вечно,
    // если хост недоступен.
    const waitForChatWootReady = (timeoutMs = 15000): Promise<boolean> => {
      return new Promise((resolve) => {
        if (window.chatwootSDK) {
          resolve(true);
          return;
        }

        const startedAt = Date.now();
        const checkReady = () => {
          if (window.chatwootSDK) {
            resolve(true);
          } else if (Date.now() - startedAt >= timeoutMs) {
            resolve(false);
          } else {
            // timing: schedule — SDK поддержки грузится с внешнего хоста и событий готовности не шлёт; опрос с жёстким пределом
            setTimeout(checkReady, 100);
          }
        };
        checkReady();
      });
    };

    // КРИТИЧНО: НЕ await — вся доинициализация чата уходит в отделённую задачу.
    // Boot-файл завершается сразу после app.use(chatwoot), поэтому недоступный
    // support.coopenomics.world больше НЕ блокирует загрузку приложения
    // (раньше `await waitForChatWootReady()` без таймаута вешал весь boot →
    // бесконечный спиннер при недоступной поддержке).
    void (async () => {
      const ready = await waitForChatWootReady();
      if (!ready) {
        console.warn(
          'ChatWoot SDK не загрузился (support недоступен) — чат отключён, ' +
          'загрузка приложения при этом не блокируется',
        );
        return;
      }

      // Вызовы виджета — напрямую через window.$chatwoot, когда он готов.
      // useChatWoot() пакета для этого не годится: он регистрирует хуки
      // жизненного цикла Vue, а здесь не компонент — Vue писал
      // предупреждения «onMounted/onBeforeUnmount is called when there is no
      // active component instance» на каждой загрузке стола (487-42).
      const { toggle, setUser, setCustomAttributes } = chatwootApi();

      try {
        // Получаем доступ к stores
        const sessionStore = useSessionStore();
        const systemStore = useSystemStore();

        // Устанавливаем кастомные атрибуты
        const customAttributes: Record<string, string> = {};

        if (sessionStore.username) {
          customAttributes.username = sessionStore.username;
        }

        if (systemStore.info?.coopname) {
          customAttributes.coopname = systemStore.info.coopname;
        }

        if (sessionStore.privateAccount?.type) {
          customAttributes.account_type = sessionStore.privateAccount.type;
        }

        if (sessionStore.displayName) {
          customAttributes.full_name = sessionStore.displayName;
        }

        // Добавляем текущий сайт
        if (typeof window !== 'undefined' && window.location) {
          customAttributes.current_url = window.location.href;
          customAttributes.origin = window.location.origin;
        }

        // Устанавливаем информацию о пользователе
        if (sessionStore.username && setUser) {
          setUser(sessionStore.username, {
            email: sessionStore.providerAccount?.email || '',
            name: sessionStore.displayName || sessionStore.username,
            avatar_url: '',
            identifier_hash: '',
            company_name: systemStore.cooperativeDisplayName || '',
            description: JSON.stringify(customAttributes)
          });
        }

        // Устанавливаем кастомные атрибуты контакта
        if (Object.keys(customAttributes).length > 0 && setCustomAttributes) {
          setCustomAttributes(customAttributes);
        }

        if (actionsStore && toggle) {
          actionsStore.registerAction('toggleSupportChat', () => {
            toggle('open');
          });
        }

        console.log('ChatWoot initialized globally and action registered');
      } catch (setupError) {
        console.error('Failed to setup ChatWoot user and actions:', setupError);
      }
    })();
  } catch (error) {
    console.error('Failed to initialize ChatWoot globally:', error);
  }
});

/** Виджет поддержки: методы, которые стол вызывает у window.$chatwoot. */
interface ChatwootWidget {
  toggle(state?: string): void;
  setUser(key: string, args: Record<string, unknown>): void;
  setCustomAttributes(attributes: Record<string, unknown>): void;
}

/** Предел ожидания виджета после готовности SDK: виджет создаёт себя сам. */
const WIDGET_WAIT_MS = 30_000;
const WIDGET_POLL_MS = 150;

/** Дождаться window.$chatwoot; не дождались за предел — null, без исключения. */
function chatwootWidget(): Promise<ChatwootWidget | null> {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const check = () => {
      const widget = (window as unknown as { $chatwoot?: ChatwootWidget }).$chatwoot;
      if (widget) resolve(widget);
      else if (Date.now() - startedAt >= WIDGET_WAIT_MS) resolve(null);
      // timing: schedule — виджет поддержки событий готовности не шлёт; опрос с жёстким пределом
      else setTimeout(check, WIDGET_POLL_MS);
    };
    check();
  });
}

/** Те же вызовы, что у useChatWoot() пакета, но без хуков жизненного цикла Vue. */
function chatwootApi() {
  const call = (fn: (widget: ChatwootWidget) => void) => {
    void chatwootWidget().then((widget) => widget && fn(widget));
  };
  return {
    toggle: (state?: string) => call((w) => w.toggle(state)),
    setUser: (key: string, args: Record<string, unknown>) => call((w) => w.setUser(key, args)),
    setCustomAttributes: (attributes: Record<string, unknown>) => call((w) => w.setCustomAttributes(attributes)),
  };
}
