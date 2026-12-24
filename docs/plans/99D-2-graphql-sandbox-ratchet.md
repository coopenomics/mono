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
- [ ] Проверить предпросмотр: `/graphql/` содержит объединённую схему (core + приложения), `/graphql/sandbox/` открывается, интроспекция testnet/фолбек работают, храповик зелёный.
- [ ] После выкатки на узел проверить CORS на testnet для `coopenomics.github.io` и `docs.blago.coop`.

## Журнал

- 2026-12-24 — манифест, объединённая схема, храповик, тесты, GraphiQL-песочница и CORS подготовлены; запуск предпросмотра.
