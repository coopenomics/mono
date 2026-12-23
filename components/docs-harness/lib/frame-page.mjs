// Страница приложения каталога живёт в изолированной рамке стола.
// Сценариям Благороста (`/voskhod/capital*`) привычны вызовы page.locator /
// page.evaluate по содержимому приложения. Этот адаптер оставляет page для
// хостовых шагов (вход, адрес, снимок окна), а содержимое маршрутов capital*
// адресует в iframe приложения. На страницах входа и других столах рамки нет —
// вызовы уходят в саму страницу, как раньше.

const APP_URL = /\/capital(?:-[a-z0-9-]+)?(?:\/|$|\?)/;
const FRAME_SEL = 'iframe.isolated-frame__view, iframe.isolated-frame__doc';
const FRAME_METHODS = new Set([
  'locator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder',
  'getByTestId', 'getByAltText', 'getByTitle', 'waitForSelector',
  'waitForFunction', 'evaluate', 'evaluateHandle', 'waitForLoadState',
  'click', 'fill', 'press', 'setInputFiles', 'selectOption', 'check',
  'uncheck', 'textContent', 'innerText', 'innerHTML', 'title', 'content',
  'waitForNavigation', 'waitForURL', 'frameLocator',
]);

export function makeFramePage(page) {
  let scope = null;
  let pending = null;

  const isAppUrl = () => APP_URL.test(page.url());

  async function resolveFrame() {
    if (!isAppUrl()) {
      scope = null;
      return;
    }
    await page.locator(FRAME_SEL).first().waitFor({ state: 'visible', timeout: 60000 });
    const handle = await page.locator(FRAME_SEL).first().elementHandle();
    if (!handle) throw new Error('рамка приложения capital не найдена');
    const frame = await handle.contentFrame();
    if (!frame) throw new Error('рамка приложения capital недоступна');
    await frame.locator('body *').first().waitFor({ timeout: 60000 }).catch(() => {});
    scope = frame;
  }

  function resolveOnce() {
    if (!pending) {
      pending = resolveFrame().finally(() => { pending = null; });
    }
    return pending;
  }

  function current() {
    return scope && !scope.isDetached() ? scope : page;
  }

  const wrapper = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'goto') {
        return async (url, opts) => {
          const r = await page.goto(url, opts);
          await resolveOnce();
          return r;
        };
      }
      if (prop === 'reload') {
        return async (opts) => {
          scope = null;
          const r = await page.reload(opts);
          await resolveOnce();
          return r;
        };
      }
      if (prop === 'host') return page;
      if (prop === 'frame') return () => current();
      if (prop === 'waitForTimeout') return (...a) => page.waitForTimeout(...a);
      if (prop === 'screenshot') return (...a) => page.screenshot(...a);
      if (prop === 'url') return () => page.url();
      if (prop === 'keyboard') return page.keyboard;
      if (prop === 'mouse') return page.mouse;
      if (prop === 'goBack') return (...a) => page.goBack(...a);
      if (prop === 'context') return () => page.context();
      if (prop === 'frames') return () => page.frames();
      if (prop === 'on') return (...a) => page.on(...a);
      if (prop === 'once') return (...a) => page.once(...a);
      if (prop === 'close') return (...a) => page.close(...a);
      if (prop === 'setViewportSize') return (...a) => page.setViewportSize(...a);
      if (FRAME_METHODS.has(prop)) {
        return (...args) => {
          const target = current();
          if (target !== page && typeof target[prop] === 'function') {
            return target[prop](...args);
          }
          return page[prop](...args);
        };
      }
      const val = page[prop];
      return typeof val === 'function' ? val.bind(page) : val;
    },
  });
  return wrapper;
}

export function makeFrameContext(context) {
  const wrapBrowser = (browser) => new Proxy(browser, {
    get(target, prop) {
      if (prop === 'newContext') {
        return async (...args) => makeFrameContext(await target.newContext(...args));
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
  return new Proxy(context, {
    get(target, prop) {
      if (prop === 'newPage') {
        return async (...args) => makeFramePage(await target.newPage(...args));
      }
      if (prop === 'browser') {
        return () => wrapBrowser(target.browser());
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    },
  });
}
