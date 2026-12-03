import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import xss from 'xss-clean';
import mongoSanitize from 'express-mongo-sanitize';
import compression from 'compression';
import cors from 'cors';
import config from './config/config';
import morgan from './config/morgan';
import { graphqlHttpBodyShouldSkipXss } from './config/graphql-xss-skip';
import { skipMongoSanitize } from './config/mongo-sanitize-skip';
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
  })
);

// parse urlencoded request body
app.use(express.urlencoded({ extended: true, limit: '160mb' }));

// sanitize request data; для части GraphQL-мутаций см. GRAPHQL_ROOT_FIELDS_SKIP_XSS
// const xssMiddleware = xss();
// app.use((req: Request, res: Response, next: NextFunction) => {
//   if (graphqlHttpBodyShouldSkipXss(req)) {
//     return next();
//   }
//   return xssMiddleware(req, res, next);
// });
// Вход портов приложений — без санитайзера: см. config/mongo-sanitize-skip.ts.
const mongoSanitizeMiddleware = mongoSanitize();
app.use((req: Request, res: Response, next: NextFunction) => {
  if (skipMongoSanitize(req.path)) {
    return next();
  }
  return mongoSanitizeMiddleware(req, res, next);
});

// gzip compression
app.use(compression());

// enable cors
app.use(cors());
app.options('*', cors());

export default app;
