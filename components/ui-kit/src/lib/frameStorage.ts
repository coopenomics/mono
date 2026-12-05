/**
 * Хранилище браузера в рамке приложения каталога (05.12.2026).
 *
 * Рамка изолирована (`sandbox` без `allow-same-origin`): обращение к
 * `localStorage`/`sessionStorage` бросает SecurityError. Страницы держат там
 * черновики форм и скрытые подсказки (`useDismissibleBanner`), поэтому рамка
 * получает хранилище в памяти. Черновик живёт, пока открыта рамка: переход на
 * другой стол и обратно его не стирает, перезагрузка стола и новая версия
 * приложения — стирают.
 *
 * Подключается ПЕРВОЙ строкой точки входа приложения, а остальное приложение
 * грузится после неё динамическим импортом:
 *
 *     import '@coopenomics/ui-kit/lib/frameStorage';
 *     void import('./bootstrap');
 *
 * Модуль Quasar `LocalStorage` один раз при загрузке проверяет, есть ли
 * хранилище, и без него навсегда подставляет пустое: запись теряется, чтение
 * отдаёт `null`. В выпущенной сборке библиотеки лежат в общем файле, и он
 * выполняется раньше кода точки входа — подмена в точке входа опаздывала,
 * черновики на тестнете не сохранялись вовсе (на стенде с Vite dev порядок
 * модулей другой, и там всё работало). Модуль без зависимостей: сборщик
 * встраивает его в точку входа, и он выполняется до любой библиотеки.
 */
class MemoryStorage implements Storage {
  private items = new Map<string, string>();

  get length(): number {
    return this.items.size;
  }

  clear(): void {
    this.items.clear();
  }

  getItem(key: string): string | null {
    return this.items.has(key) ? (this.items.get(key) as string) : null;
  }

  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }

  setItem(key: string, value: string): void {
    this.items.set(key, String(value));
  }
}

function usable(target: Window, name: 'localStorage' | 'sessionStorage'): boolean {
  try {
    const storage = target[name];
    storage.getItem('');
    return true;
  } catch {
    return false;
  }
}

/** Подставить хранилище в памяти, если браузер закрыл рамке своё. Повторный вызов ничего не меняет. */
export function installFrameStorage(target: Window = window): void {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    if (!usable(target, name)) Object.defineProperty(target, name, { value: new MemoryStorage(), configurable: true });
  }
}

if (typeof window !== 'undefined') installFrameStorage();
