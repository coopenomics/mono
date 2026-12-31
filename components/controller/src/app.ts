import express, { type Express } from 'express';
import helmet from 'helmet';
import compression from 'compression';
import cors from 'cors';
import config from './config/config';
import morgan from './config/morgan';
import { APP_PUBLIC_PREFIX, LEGACY_PUBLIC_PREFIXES } from './extensions/apps-catalog-proxy/app-public.prefixes';

const app: Express = express();

if (config.env !== 'test') {
  app.use(morgan.successHandler);
  app.use(morgan.errorHandler);
}

// Приложение стоит за nginx (receiver → внутренний nginx), а на контуре ещё и
// за L7, который затирает X-Forwarded-For адресом клиента. Без доверия к
// цепочке `req.ip` — адрес соседнего контейнера, и все лимиты «по IP»
// (вход, восстановление, ссылки из писем, регистрация) считают всех
// пользователей кооператива одним клиентом. Верим только прокси из
// TRUST_PROXY (по умолчанию — частные сети), см. index.ts.
app.set('trust proxy', config.trust_proxy);

// set security HTTP headers
app.use(helmet({ hsts: false }));

// Публичные адреса приложений каталога (487-42): вебхуки внешних служб и
// ленты календаря. Тело передаётся приложению байт в байт — подпись вебхука
// считается по нему, — поэтому на этом префиксе оно не разбирается.
app.use(APP_PUBLIC_PREFIX, express.raw({ type: () => true, limit: '5mb' }));
// Прежние адреса снятых расширений передаются приложениям-наследникам так же.
for (const prefix of Object.keys(LEGACY_PUBLIC_PREFIXES)) {
  app.use(prefix, express.raw({ type: () => true, limit: '5mb' }));
}

// parse json request body
// Лимит покрывает base64-загрузку изображений в GraphQL-мутациях (карточки
// Стола заказов до 8×10 МБ, фото гарантийного возврата до 10×10 МБ): base64
// раздувает бинарь в ~1.37×, поэтому ~160 МБ. nginx (playbooks) держит ту же
// планку client_max_body_size 160M.
app.use(
  express.json({
    limit: '160mb',
    verify: (req, _res, buf) => {
      // Сохраняем исходные байты тела только для маршрутов межузлового протокола
      // Федерации v4.0: IntercoopAuthGuard сверяет sha256(rawBody) по подписи
      // без лишнего копирования 160 МБ GraphQL-загрузок.
      const url = (req as express.Request).originalUrl || req.url || '';
      if (url.startsWith('/intercoop')) {
        (req as express.Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
      }
    },
  })
);

// parse urlencoded request body
app.use(express.urlencoded({ extended: true, limit: '160mb' }));

// Тело запроса ядро не переписывает санитайзерами (04.12.2026). Санитайзер
// Mongo остался от прежней базы: ядро работает с PostgreSQL через Kysely с
// параметрами запроса, а санитайзер вырезал из тела ключи с точкой и ломал
// подпись документов приложений (отпечатки `passport.number` свидетельства
// «Карты кооператора»). xss-clean был выключен давно; текст экранируется при
// выводе.

// gzip compression
app.use(compression());

// enable cors
app.use(cors());
app.options('*', cors());

export default app;
