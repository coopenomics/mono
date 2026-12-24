# 99D-2 — GraphiQL-песочница, объединённая схема и храповик приложений

Цель: дать интерактивную песочницу GraphQL в документации и не потерять приложения каталога при росте составной схемы.

Правила:
- у песочницы две конечные точки: **testnet** и **свой сервер**; production-пресеты не добавляем — у каждого кооператива свой домен и свой набор установленных приложений;
- схема песочницы — динамическая: интроспекция выбранного endpoint, фолбек — общий снимок схемы из документации;
- состав приложений и минимальные пороги операций/покрытия фиксируются в `components/docs/app-schemas/manifest.json`;
- проверка и публикация — через CI (`preview.yml`, `publish-blago-docs.yaml`), локально допустимы только тесты скриптов.

- [x] Добавить `manifest.json` со всеми приложениями каталога: схемы, SDK-карты, папки документации, baseline Query/Mutation/покрытия; включены `marketplace`, `blagorost`, `edubridge`, `ku`, `robot`, `chatcoop`, `cardcoop`, `greetings` (схема есть, документация приложения отмечена как ещё не заведённая) и `dadata` (операции ядра).
- [x] Добавить снимки схем `cardcoop.graphql` и `greetings.graphql`; страница `participant/cardcoop.md` переведена на `app_operation` (5/5).
- [x] `check_docs_refs.py` читает список приложений из манифеста, макрос `app_operation` поддерживает `cardcoop`/`greetings`.
- [x] `build_combined_schema.mjs` сводит свежую схему ядра с приложениями из манифеста в `schema.combined.gql` и фолбек `graphql/{schema.graphql,introspection.json}`; SpectaQL переведён на `schema.combined.gql`.
- [x] `check_schema_ratchet.py`: проверка снимков, префиксов, baseline Query/Mutation/покрытия, страниц документации и неизвестных приложений; `--check-testnet` сверяет префиксы с живой схемой testnet; `--raise-baseline` поднимает пороги только вверх.
- [x] Тесты `components/docs/tests/test_schema_ratchet.py`: падение при уменьшении операций/покрытия, пропавшей схеме, чужом префиксе, неизвестном приложении, подъём baseline; тест объединения схем и наличия ассетов песочницы.
- [x] GraphiQL-песочница `/graphql/sandbox/`: выбор testnet/свой сервер, поле Authorization, загрузка схемы интроспекцией, фолбек на снимок документации, ссылка из `/graphql/` и страницы «Язык API».
- [x] CORS шлюза оркестратора для доменов документации (`GRAPHQL_CORS_ORIGINS`) — без него браузер не прочитает интроспекцию и не выполнит запросы с сайта.
- [x] Шаги `Generate combined GraphQL schema` и `Check schema ratchet` (с unit-тестами и `--check-testnet`) добавлены в `preview.yml` и `publish-blago-docs.yaml`; еженедельный запуск предпросмотра выполняет их автоматически.
- [x] Храповик подключён к базовой проверке mono: `scripts/check.sh` (ярус A «границы» и режим `pnpm check:docs-ratchet`), `package.json`, `check.yaml`; `README.md` и скилл `docs-sync` описывают манифест, добавление приложения, baseline, CI и CORS/релиз.
- [x] Проверить предпросмотр (run 51651354179): `/graphql/` содержит объединённую схему (417 запросов / 485 мутаций, 9 источников, включая `cardcoop` и `greetings`), `/graphql/sandbox/` открывается, фолбек-интроспекция загружается в GraphiQL, храповик зелёный (0 неизвестных testnet, 9 тестов).
- [ ] После выкатки на узел проверить CORS на testnet для `coopenomics.github.io` и `docs.blago.coop` (сейчас на testnet старый оркестратор без CORS, поэтому работает фолбек; после релиза live-интроспекция и запросы к testnet включатся без изменений в песочнице). Логика CORS вынесена в `graphql-cors.ts`, покрыта тестом `graphql-cors.spec.ts` (docs-домены/localhost разрешены, чужой origin — нет).

## Журнал

- 2026-12-24 — манифест, объединённая схема, храповик, тесты, GraphiQL-песочница и CORS подготовлены; запуск предпросмотра.
- 2026-12-24 — предпросмотр run 51651354179 зелёный: combined schema 417/485, SpectaQL содержит приложения (включая greetings/cardcoop), GraphiQL на CodeMirror без ошибок в браузере (локальная проверка тех же ассетов), храповик 0 ошибок и 0 неизвестных операций на testnet; `greetings` пока помечен предупреждением как приложение без написанной документации.
- 2026-12-24 — храповик подключён к базовому `pnpm check` (`scripts/check.sh`, `pnpm check:docs-ratchet`), README и скилл дополнены разделом о манифесте/добавлении приложения/CI/CORS; логика CORS вынесена в `graphql-cors.ts` с тестом; ветка готова к merge и релизу (после merge в dev: `pnpm run cut` → `testnet` → `production`, затем проверить CORS на testnet).
- 2026-12-24 — финальный предпросмотр run 51654093878 на ветке `docs/sdk-operations-accordion` (`5a3d2814d`) зелёный: combined schema 417/485, SpectaQL и GraphiQL собраны, `Check schema ratchet` и 9 тестов пройдены. Ветка готова к merge в `dev` и релизу.
