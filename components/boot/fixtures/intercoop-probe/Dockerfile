# Автономный образ минимального контейнерного приложения @coopenomics/intercoop-probe (99D-11).
# Контекст сборки: .three-coop/probe-build (содержит package.json, tsconfig.json, src/ и vendor/*.tgz
# локальных пакетов @coopenomics/{i18n,innercoop,intercoop,extension-sdk}, собранных из текущей ветки).
# В контейнер не попадает ни один файл контроллера, ни один секрет и ни один ключ узла (NFR11).

FROM node:22-slim

WORKDIR /opt/intercoop-probe

COPY package.json tsconfig.json ./
COPY vendor ./vendor

# Подставляем локальные tarballs workspace-пакетов перед npm install —
# сборка проверяет точный код текущей ветки без обращения к внешнему npm за @coopenomics/*.
RUN node -e ' \
  const fs = require("node:fs"); \
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8")); \
  const files = fs.readdirSync("vendor").filter((f) => f.endsWith(".tgz")); \
  const map = {}; \
  for (const f of files) { \
    if (f.startsWith("coopenomics-i18n-")) map["@coopenomics/i18n"] = "file:./vendor/" + f; \
    if (f.startsWith("coopenomics-innercoop-")) map["@coopenomics/innercoop"] = "file:./vendor/" + f; \
    if (f.startsWith("coopenomics-intercoop-")) map["@coopenomics/intercoop"] = "file:./vendor/" + f; \
    if (f.startsWith("coopenomics-extension-sdk-")) map["@coopenomics/extension-sdk"] = "file:./vendor/" + f; \
  } \
  pkg.dependencies = { ...pkg.dependencies, ...map }; \
  pkg.overrides = { ...(pkg.overrides || {}), ...map }; \
  fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2)); \
' && npm install --no-audit --no-fund --legacy-peer-deps

COPY src ./src
RUN npm run build && node -e "require('./dist/app.module.js')" && rm -rf src tsconfig.json vendor

ENV NODE_ENV=production
EXPOSE 3011

CMD ["node", "/opt/intercoop-probe/dist/main.js"]
