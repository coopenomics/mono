// ========== ./extensions.registry.ts ==========

import { PowerupExtensionModule, PowerupExtension, Schema as PowerupSchema } from './powerup/powerup-extension.module';
import { GreetingsExtensionModule, GreetingsExtension, Schema as GreetingsSchema } from './greetings/greetings-extension.module';
import { greetingsDatabaseMigrations } from './greetings/greetings.database-migrations';
import { greetingsPorts } from './greetings/greetings.ports';
import { ChatCoopExtensionModule, ChatCoopExtension, Schema as ChatCoopSchema } from './chatcoop/chatcoop-extension.module';
import fs from 'node:fs/promises';
import { YookassaExtensionModule, YookassaExtension, buildSchema as buildYookassaSchema, IPN_PATH as YOOKASSA_IPN_PATH } from './yookassa/yookassa-extension.module';
import { SberpollExtensionModule, SberpollExtension, Schema as SberpollSchema } from './sberpoll/sberpoll-extension.module';
import { QrPayExtensionModule, QrPayExtension, Schema as QRPaySchema } from './qrpay/qrpay-extension.module';
import { DadataExtensionModule, DadataExtension, Schema as DadataSchema } from './dadata/dadata-extension.module';
import path from 'path';
import appConfig from '~/config/config';
import { BuiltinExtensionModule, BuiltinExtension, Schema as BuiltinSchema } from './builtin/builtin-extension.module';
import { ChairmanExtensionModule, ChairmanExtension, Schema as ChairmanSchema } from './chairman/chairman-extension.module';
import { ParticipantExtensionModule } from './participant/participant-extension.module';
import { Schema as ParticipantSchema } from './participant/types';
import { CapitalExtensionModule, CapitalExtension, Schema as CapitalSchema } from './capital/capital-extension.module';
import { ReportsExtensionModule } from './reports/reports-extension.module';
import { MarketplaceExtensionModule, MarketplaceExtension } from './marketplace/marketplace-extension.module';
import { Schema as MarketplaceSchema } from './marketplace/types';
import { KuExtensionModule, KuExtension, Schema as KuSchema } from './ku/ku-extension.module';
import { CardcoopExtensionModule, CardcoopExtension, Schema as CardcoopSchema } from './cardcoop/cardcoop-extension.module';
import { SovietRobotExtensionModule, SovietRobotExtension, Schema as SovietRobotSchema } from './soviet-robot/soviet-robot-extension.module';

import { capitalDatabaseMigrations } from './capital/capital.database-migrations';
import { cardcoopDatabaseMigrations } from './cardcoop/cardcoop.database-migrations';
import { chairmanDatabaseMigrations } from './chairman/chairman.database-migrations';
import { chatcoopDatabaseMigrations } from './chatcoop/chatcoop.database-migrations';
import { expensesDatabaseMigrations } from './expenses/expenses.database-migrations';
import { kuDatabaseMigrations } from './ku/ku.database-migrations';
import { marketplaceDatabaseMigrations } from './marketplace/marketplace.database-migrations';
import { sovietRobotDatabaseMigrations } from './soviet-robot/soviet-robot.database-migrations';
import { reportsDatabaseMigrations } from './reports/reports.database-migrations';
import { AppsCatalogProxyModule } from './apps-catalog-proxy/apps-catalog-proxy.module';
import { DeveloperExtension, Schema as DeveloperSchema } from './apps-catalog-proxy/developer-extension';
import { appsCatalogProxyDatabaseMigrations } from './apps-catalog-proxy/apps-catalog-proxy.database-migrations';
import { appsCatalogProxyPorts } from './apps-catalog-proxy/apps-catalog-proxy.ports';
import { AppsExtensionModule } from './apps-catalog-proxy/apps-extension.module';
import { AppsExtension, Schema as AppsSchema, defaultConfig as appsDefaultConfig } from './apps-catalog-proxy/apps-extension';
import { appsPorts } from './apps-catalog-proxy/apps.ports';

import { chatcoopMigrations } from './chatcoop/chatcoop.migrations';
import { marketplaceMigrations } from './marketplace/marketplace.migrations';
import { powerupMigrations } from './powerup/powerup.migrations';

import { builtinPorts } from './builtin/builtin.ports';
import { capitalPorts } from './capital/capital.ports';
import { cardcoopPorts } from './cardcoop/cardcoop.ports';
import { chairmanPorts } from './chairman/chairman.ports';
import { chatcoopPorts } from './chatcoop/chatcoop.ports';
import { kuPorts } from './ku/ku.ports';
import { marketplacePorts } from './marketplace/marketplace.ports';
import { EdubridgeExtensionModule, EdubridgeExtension } from './edubridge/edubridge-extension.module';
import { Schema as EdubridgeSchema } from './edubridge/types';
import { edubridgeDatabaseMigrations } from './edubridge/edubridge.database-migrations';
import { edubridgePorts } from './edubridge/edubridge.ports';
import { sovietRobotPorts } from './soviet-robot/soviet-robot.ports';
import { participantPorts } from './participant/participant.ports';
import { powerupPorts } from './powerup/powerup.ports';
import { qrpayPorts } from './qrpay/qrpay.ports';
import { dadataPorts } from './dadata/dadata.ports';
import { reportsPorts } from './reports/reports.ports';
import { sberpollPorts } from './sberpoll/sberpoll.ports';
import { yookassaPorts } from './yookassa/yookassa.ports';

import { defaultConfig as builtinDefaultConfig } from './builtin/builtin-extension.module';
import { defaultConfig as cardcoopDefaultConfig } from './cardcoop/cardcoop-extension.module';
import { defaultConfig as chairmanDefaultConfig } from './chairman/chairman-extension.module';
import { defaultConfig as powerupDefaultConfig } from './powerup/powerup-extension.module';
import { defaultConfig as qrpayDefaultConfig } from './qrpay/qrpay-extension.module';
import { defaultConfig as sberpollDefaultConfig } from './sberpoll/sberpoll-extension.module';
import { defaultConfig as yookassaDefaultConfig } from './yookassa/yookassa-extension.module';

import {
  ExtensionAvailability,
  ExtensionConfigSuppliedBy,
  isExtensionAvailable,
  registerExtensionDatabaseMigrations,
  type IRegistryExtension,
} from '@coopenomics/extension-kit';
import { t, t as i18nT } from '~/i18n';

// Форма записи реестра, enum доступности и её вычисление живут в @coopenomics/extension-kit —
// расширению нужен этот контракт, чтобы типизировать свою запись. Здесь остаётся сам реестр:
// перечисление конкретных расширений, то есть composition root.

interface INamedExtension {
  [key: string]: IRegistryExtension;
}

// Асинхронные функции для чтения Markdown
/**
 * Текст страницы расширения в каталоге — для председателя и совета.
 * `CATALOG.md` главнее `README.md`: у расширения, где README — документация
 * для разработчиков (Стол заказов), текст каталога лежит отдельно.
 */
function getReadmeContent(dirPath: string): Promise<string> {
  const dir = path.join(__dirname, dirPath);
  return fs
    .readFile(path.join(dir, 'CATALOG.md'), 'utf-8')
    .catch(() => fs.readFile(path.join(dir, 'README.md'), 'utf-8'))
    .catch(() => '');
}
function getInstructionsContent(dirPath: string): Promise<string> {
  return fs.readFile(path.join(__dirname, dirPath, 'INSTALL.md'), 'utf-8').catch(() => '');
}

/**
 * Глобальный объект, хранящий все доступные расширения.
 * Ключ — это name расширения, значение — объект IRegistryExtension.
 */
export const AppRegistry: INamedExtension = {
  robot: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'robot',
        title: t('app.extensionsRegistry.robot.windowTitle'),
        icon: 'smart_toy',
      },
    ],
    title: t('app.extensionsRegistry.robot.title'),
    description:
      t('app.extensionsRegistry.robot.description'),
    image: 'https://i.ibb.co/Q3NmVvzN/Chat-GPT-Image-10-2025-20-40-44.png',
    class: SovietRobotExtensionModule,
    extensionClass: SovietRobotExtension,
    databaseMigrations: sovietRobotDatabaseMigrations,
    ports: sovietRobotPorts,
    schema: SovietRobotSchema,
    // `defaults` намеренно нет: расширение ставит председатель из каталога, как
    // любое приложение. Запись `defaults` означала бы установку в каждом новом
    // кооперативе — с `enabled: false` это выглядело как «установлен, но
    // выключен» и требовало объяснений вместо честного «не установлен».
    tags: [t('app.extensionsRegistry.robot.tagDesk'), t('app.extensionsRegistry.robot.tagCouncil'), t('app.extensionsRegistry.robot.tagAutomation')],
    readme: getReadmeContent('./soviet-robot'),
    instructions: getInstructionsContent('./soviet-robot'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  soviet: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'soviet',
        title: t('app.extensionsRegistry.soviet.windowTitle'),
        icon: 'fa-solid fa-gavel',
      },
    ],
    title: t('app.extensionsRegistry.soviet.title'),
    description: t('app.extensionsRegistry.soviet.description'),
    image: 'https://i.ibb.co/Q3NmVvzN/Chat-GPT-Image-10-2025-20-40-44.png',
    class: BuiltinExtensionModule,
    extensionClass: BuiltinExtension,
    defaults: { enabled: true, config: builtinDefaultConfig },
    schema: BuiltinSchema,
    ports: builtinPorts,
    tags: [t('app.extensionsRegistry.soviet.tagDesk'), t('app.extensionsRegistry.soviet.tagManagement')],
    readme: getReadmeContent('./builtin/soviet'),
    instructions: getInstructionsContent('./builtin/soviet'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  // Стол кассира — встроенный стол без своей логики на сервере: страницы
  // открываются по правам ядра (реестр платежей) и расходов (касса), роль
  // «Кассир» числится за ним. `defaults` ставит его каждому кооперативу, в том
  // числе действующему: недостающие встроенные приложения узел доустанавливает
  // при запуске (`installDefaultApps`).
  cashier: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'cashier',
        title: t('app.extensionsRegistry.cashier.windowTitle'),
        icon: 'point_of_sale',
      },
    ],
    title: t('app.extensionsRegistry.cashier.title'),
    description: t('app.extensionsRegistry.cashier.description'),
    image: 'https://i.ibb.co/6C5F3kD/Chat-GPT-Image-10-2025-20-42-42.png',
    class: BuiltinExtensionModule,
    extensionClass: BuiltinExtension,
    defaults: { enabled: true, config: builtinDefaultConfig },
    schema: BuiltinSchema,
    ports: builtinPorts,
    tags: [t('app.extensionsRegistry.cashier.tagDesk'), t('app.extensionsRegistry.cashier.tagPayments')],
    readme: getReadmeContent('./cashier'),
    instructions: getInstructionsContent('./cashier'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  capital: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'capital',
        title: t('app.extensionsRegistry.capital.windowTitle'),
        icon: 'fa-solid fa-seedling',
      },
    ],
    title: t('app.extensionsRegistry.capital.title'),
    description: t('app.extensionsRegistry.capital.description'),
    image: 'https://i.ibb.co/HRW1nFY/Chat-GPT-Image-10-2025-20-40-57.png',
    class: CapitalExtensionModule,
    extensionClass: CapitalExtension,
    databaseMigrations: capitalDatabaseMigrations,
    ports: capitalPorts,
    schema: CapitalSchema,
    tags: [t('app.extensionsRegistry.capital.tagDesk'), t('app.extensionsRegistry.capital.tagManagement')],
    readme: getReadmeContent('./capital'),
    instructions: getInstructionsContent('./capital'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  apps: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'apps',
        title: t('app.extensionsRegistry.apps.windowTitle'),
        icon: 'apps',
      },
    ],
    title: t('app.extensionsRegistry.apps.title'),
    description: t('app.extensionsRegistry.apps.description'),
    image: 'https://i.ibb.co/HRW1nFY/Chat-GPT-Image-10-2025-20-40-57.png',
    class: AppsExtensionModule,
    extensionClass: AppsExtension,
    // Стол «Приложения» нужен каждому кооперативу: в нём живут каталог
    // встроенных расширений и подключение у оператора (26.10.2026).
    defaults: { enabled: true, config: appsDefaultConfig },
    databaseMigrations: appsCatalogProxyDatabaseMigrations,
    ports: appsPorts,
    schema: AppsSchema,
    tags: [t('app.extensionsRegistry.apps.tagDesk'), t('app.extensionsRegistry.apps.tagManagement')],
    readme: getReadmeContent('./apps-catalog-proxy'),
    instructions: getInstructionsContent('./apps-catalog-proxy'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  developer: {
    is_internal: true,
    // Стол разработчика доступен в любой сети: кому он работает, решает белый
    // список издателей каталога (решение владельца 29.11.2026, пока voskhod).
    // Без допуска каталога роли столов не выдаются, и стол пуст. Прежде, с
    // 23.10.2026, стол жил только на локальных стендах (DEVELOPMENT_ONLY), и на
    // testnet его не было даже в каталоге приложений.
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'developer',
        title: t('app.extensionsRegistry.developer.windowTitle'),
        icon: 'code',
      },
      {
        // Стол администратора каталога: модерация, все пакеты, цены и издатели.
        name: 'appsadmin',
        title: t('app.extensionsRegistry.developer.adminWindowTitle'),
        icon: 'admin_panel_settings',
      },
    ],
    title: t('app.extensionsRegistry.developer.title'),
    description: t('app.extensionsRegistry.developer.description'),
    image: 'https://i.ibb.co/HRW1nFY/Chat-GPT-Image-10-2025-20-40-57.png',
    class: AppsCatalogProxyModule,
    extensionClass: DeveloperExtension,
    // Без defaults: на стенде разработки стол ставят из витрины вручную.
    databaseMigrations: appsCatalogProxyDatabaseMigrations,
    ports: appsCatalogProxyPorts,
    schema: DeveloperSchema,
    tags: [t('app.extensionsRegistry.developer.tagDesk'), t('app.extensionsRegistry.developer.tagDevelopment')],
    readme: getReadmeContent('./apps-catalog-proxy'),
    instructions: getInstructionsContent('./apps-catalog-proxy'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  chairman: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'chairman',
        title: t('app.extensionsRegistry.chairman.windowTitle'),
        icon: 'fa-solid fa-user-tie',
      },
    ],
    title: t('app.extensionsRegistry.chairman.title'),
    description: t('app.extensionsRegistry.chairman.description'),
    image: 'https://i.ibb.co/6C5F3kD/Chat-GPT-Image-10-2025-20-42-42.png',
    class: ChairmanExtensionModule,
    extensionClass: ChairmanExtension,
    databaseMigrations: chairmanDatabaseMigrations,
    defaults: { enabled: true, config: chairmanDefaultConfig },
    ports: chairmanPorts,
    schema: ChairmanSchema,
    tags: [t('app.extensionsRegistry.chairman.tagDesk'), t('app.extensionsRegistry.chairman.tagManagement')],
    readme: getReadmeContent('./chairman'),
    instructions: getInstructionsContent('./chairman'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  trustee: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'trustee',
        title: t('app.extensionsRegistry.trustee.windowTitle'),
        icon: 'fa-solid fa-users-cog',
      },
    ],
    title: t('app.extensionsRegistry.trustee.title'),
    description: t('app.extensionsRegistry.trustee.description'),
    image: 'https://i.ibb.co/MxbHCqqf/Chat-GPT-Image-11-2025-18-26-44.png',
    class: KuExtensionModule,
    extensionClass: KuExtension,
    databaseMigrations: kuDatabaseMigrations,
    ports: kuPorts,
    schema: KuSchema,
    tags: [t('app.extensionsRegistry.trustee.tagDesk'), t('app.extensionsRegistry.trustee.tagManagement')],
    readme: getReadmeContent('./ku'),
    instructions: getInstructionsContent('./ku'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  participant: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'participant',
        title: t('app.extensionsRegistry.participant.windowTitle'),
        icon: 'fa-solid fa-user',
      },
    ],
    title: t('app.extensionsRegistry.participant.title'),
    description: t('app.extensionsRegistry.participant.description'),
    image: 'https://i.ibb.co/gFHMX4s9/Chat-GPT-Image-11-2025-18-17-27.png',
    class: ParticipantExtensionModule,
    extensionClass: BuiltinExtension, // Participant использует тот же BuiltinExtension
    defaults: { enabled: true, config: builtinDefaultConfig },
    schema: ParticipantSchema,
    ports: participantPorts,
    tags: [t('app.extensionsRegistry.participant.tagDesk'), t('app.extensionsRegistry.participant.tagManagement'), t('app.extensionsRegistry.participant.tagNotifications')],
    readme: getReadmeContent('./participant'),
    instructions: getInstructionsContent('./participant'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  powerup: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'powerup',
        title: t('app.extensionsRegistry.powerup.windowTitle'),
        icon: 'fa-solid fa-server',
      },
    ],
    title: t('app.extensionsRegistry.powerup.title'),
    description: t('app.extensionsRegistry.powerup.description'),
    image: 'https://i.ibb.co/7np8Bpm/DALL-E-Futuristic-Robot-Art-Nouveau.webp',
    class: PowerupExtensionModule,
    extensionClass: PowerupExtension,
    migrations: powerupMigrations,
    defaults: { enabled: true, config: powerupDefaultConfig },
    ports: powerupPorts,
    schema: PowerupSchema,
    tags: [t('app.extensionsRegistry.powerup.tagUtilities'), t('app.extensionsRegistry.powerup.tagResources')],
    readme: getReadmeContent('./powerup'),
    instructions: getInstructionsContent('./powerup'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  greetings: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'greetings',
        title: t('app.extensionsRegistry.greetings.windowTitle'),
        icon: 'campaign',
      },
    ],
    title: t('app.extensionsRegistry.greetings.title'),
    description: t('app.extensionsRegistry.greetings.description'),
    image: '',
    class: GreetingsExtensionModule,
    extensionClass: GreetingsExtension,
    databaseMigrations: greetingsDatabaseMigrations,
    // Без defaults: приложение само не ставится, председатель выбирает его в каталоге.
    ports: greetingsPorts,
    schema: GreetingsSchema,
    tags: [t('app.extensionsRegistry.greetings.tagDesk'), t('app.extensionsRegistry.greetings.tagNotifications')],
    readme: getReadmeContent('./greetings'),
    instructions: getInstructionsContent('./greetings'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  yookassa: {
    is_internal: true,
    // Проверка на тестовом магазине ЮKassa (24.11.2026): открыто вне основной
    // сети; в основную сеть — отдельным решением после проверки.
    availability: ExtensionAvailability.NON_MAINNET_ONLY,
    desktops: undefined, // Это не desktop расширение
    title: t('app.extensionsRegistry.yookassa.title'),
    description: t('app.extensionsRegistry.yookassa.description'),
    image: 'https://i.ibb.co/Hq6CJFj/Yookassa-Image.png',
    class: YookassaExtensionModule,
    extensionClass: YookassaExtension,
    defaults: { enabled: false, config: yookassaDefaultConfig },
    ports: yookassaPorts,
    // Реестр строит схему при каждом обращении: поле адреса уведомлений берёт
    // адрес сервера и признак основной сети из конфига контура.
    get schema() {
      return buildYookassaSchema({
        url: `${appConfig.backend_url}${YOOKASSA_IPN_PATH}`,
        readonly: appConfig.blockchain.is_mainnet,
      });
    },
    // Реквизиты магазина ЮKassa принадлежат кооперативу, но значением наружу не
    // уходят: `getExtensions` отдаёт «задано»/«не задано». До этого секретный
    // ключ кассы возвращался председателю в открытом виде.
    configPolicy: {
      client: { secret: true, suppliedBy: ExtensionConfigSuppliedBy.COOPERATIVE },
      secret: { secret: true, suppliedBy: ExtensionConfigSuppliedBy.COOPERATIVE },
    },
    tags: [t('app.extensionsRegistry.yookassa.tagPayments')],
    readme: getReadmeContent('./yookassa'),
    instructions: getInstructionsContent('./yookassa'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  cardcoop: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: undefined, // Это не desktop расширение
    title: t('app.extensionsRegistry.cardcoop.title'),
    description:
      t('app.extensionsRegistry.cardcoop.description'),
    image: 'https://i.ibb.co/Y7pByhp/QR-Code-3.png',
    class: CardcoopExtensionModule,
    extensionClass: CardcoopExtension,
    // Кооператив получает его сразу и включённым, как стол совета: карта кооператора — часть
    // членства, а не дополнение к нему. Сеть карт открыта для основной сети 08.09.2026
    // (решение владельца): боевой узел работает на id.card.coop, обкатка прошла на тестовом
    // контуре. До этого доступность держала `NON_MAINNET_ONLY`, и кооперативы основной сети
    // расширения не получали вовсе — раздел в кабинете был, а записи установки не было.
    defaults: { enabled: true, config: cardcoopDefaultConfig },
    databaseMigrations: cardcoopDatabaseMigrations,
    ports: cardcoopPorts,
    schema: CardcoopSchema,
    tags: [t('app.extensionsRegistry.cardcoop.tagMembership')],
    readme: getReadmeContent('./cardcoop'),
    instructions: getInstructionsContent('./cardcoop'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  sberpoll: {
    is_internal: true,
    availability: ExtensionAvailability.NOWHERE,
    desktops: undefined, // Это не desktop расширение
    title: t('app.extensionsRegistry.sberpoll.title'),
    description: t('app.extensionsRegistry.sberpoll.description'),
    image: 'https://i.ibb.co/5rQTPLN/sber.png',
    class: SberpollExtensionModule,
    extensionClass: SberpollExtension,
    defaults: { enabled: false, config: sberpollDefaultConfig },
    ports: sberpollPorts,
    schema: SberpollSchema,
    tags: [t('app.extensionsRegistry.sberpoll.tagPayments')],
    readme: getReadmeContent('./sberpoll'),
    instructions: getInstructionsContent('./sberpoll'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  qrpay: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: undefined, // Это не desktop расширение
    title: t('app.extensionsRegistry.qrpay.title'),
    description: t('app.extensionsRegistry.qrpay.description'),
    image: 'https://i.ibb.co/Y7pByhp/QR-Code-3.png',
    class: QrPayExtensionModule,
    extensionClass: QrPayExtension,
    defaults: { enabled: true, config: qrpayDefaultConfig },
    ports: qrpayPorts,
    schema: QRPaySchema,
    tags: [t('app.extensionsRegistry.qrpay.tagPayments')],
    readme: getReadmeContent('./qrpay'),
    instructions: getInstructionsContent('./qrpay'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  dadata: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: undefined, // Это не desktop расширение
    title: t('app.extensionsRegistry.dadata.title'),
    description: t('app.extensionsRegistry.dadata.description'),
    image: 'https://dadata.ru/favicon.ico',
    class: DadataExtensionModule,
    extensionClass: DadataExtension,
    // Без ключа расширению нечего делать, поэтому `defaults` нет: председатель
    // ставит его из каталога, вписав ключ. С `defaults` оно приезжало в каждый
    // кооператив установленным и выключенным (тестнет, 20.10.2026).
    ports: dadataPorts,
    schema: DadataSchema,
    // Ключи DaData — платный доступ кооператива; наружу уходит только «задано».
    configPolicy: {
      api_key: { secret: true, suppliedBy: ExtensionConfigSuppliedBy.COOPERATIVE },
      secret_key: { secret: true, suppliedBy: ExtensionConfigSuppliedBy.COOPERATIVE },
    },
    tags: [t('app.extensionsRegistry.dadata.tagRegistration')],
    readme: getReadmeContent('./dadata'),
    instructions: getInstructionsContent('./dadata'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  chatcoop: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'chatcoop',
        title: t('app.extensionsRegistry.chatcoop.windowTitle'),
        icon: 'fa-solid fa-comments',
      },
    ],
    title: t('app.extensionsRegistry.chatcoop.title'),
    description: t('app.extensionsRegistry.chatcoop.description'),
    image: 'https://i.ibb.co/3yWV8Wdp/Chat-GPT-Image-8-2025-22-45-36.png',
    class: ChatCoopExtensionModule,
    extensionClass: ChatCoopExtension,
    databaseMigrations: chatcoopDatabaseMigrations,
    migrations: chatcoopMigrations,
    ports: chatcoopPorts,
    schema: ChatCoopSchema,
    tags: [t('app.extensionsRegistry.chatcoop.tagDesk'), t('app.extensionsRegistry.chatcoop.tagCommunication')],
    readme: getReadmeContent('./chatcoop'),
    instructions: getInstructionsContent('./chatcoop'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  reports: {
    is_internal: true,
    availability: ExtensionAvailability.EVERYWHERE,
    desktops: [
      {
        name: 'reports',
        title: t('app.extensionsRegistry.reports.windowTitle'),
        icon: 'fa-solid fa-file-invoice',
      },
    ],
    title: t('app.extensionsRegistry.reports.title'),
    description: t('app.extensionsRegistry.reports.description'),
    image: 'https://i.ibb.co/6C5F3kD/Chat-GPT-Image-10-2025-20-42-42.png',
    class: ReportsExtensionModule,
    extensionClass: BuiltinExtension,
    databaseMigrations: reportsDatabaseMigrations,
    ports: reportsPorts,
    defaults: { enabled: true, config: builtinDefaultConfig },
    schema: BuiltinSchema,
    tags: [t('app.extensionsRegistry.reports.tagAccounting'), t('app.extensionsRegistry.reports.tagReporting'), t('app.extensionsRegistry.reports.tagFns')],
    readme: getReadmeContent('./reports'),
    instructions: getInstructionsContent('./reports'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  market: {
    is_internal: true,
    // Стол заказов открыт в основной сети (решение владельца 22.11.2026):
    // ограничение тестовым контуром снято, приложение ставится и в проде.
    availability: ExtensionAvailability.EVERYWHERE,
    // Расширение «Стол заказов» предоставляет ЧЕТЫРЕ рабочих стола, разнесённых
    // по ролям пайщика. Каждый `name` ОБЯЗАН совпадать с workspace из desktop
    // `extensions/market/install.ts`: фронт привязывает маршруты только к тем
    // workspace'ам, что объявлены здесь (desktop.interactor → DesktopStore.setRoutes).
    // Если стол не объявлен в этом списке — его маршруты молча теряются.
    // Видимость столов/страниц — канон авторизации (grants): backend
    // (описание прав стола, `MarketplaceRightsService`) выдаёт права текущему пользователю,
    // фронт сверяет с ними `meta.requires` маршрутов. До принятия ЦПП советом
    // у председателя только Extension:configure (страница подключения), у
    // остальных — пусто; после принятия — полный набор по ролям.
    desktops: [
      {
        name: 'market',
        title: t('app.extensionsRegistry.market.windowTitleCustomer'),
        icon: 'fa-solid fa-cart-shopping',
      },
      {
        name: 'market-supplier',
        title: t('app.extensionsRegistry.market.windowTitleSupplier'),
        icon: 'fa-solid fa-store',
      },
      {
        name: 'market-pvz',
        title: t('app.extensionsRegistry.market.windowTitlePvz'),
        icon: 'fa-solid fa-map-location-dot',
      },
      {
        name: 'market-admin',
        title: t('app.extensionsRegistry.market.windowTitleAdmin'),
        icon: 'fa-solid fa-shield-halved',
      },
    ],
    title: t('app.extensionsRegistry.market.title'),
    description: t('app.extensionsRegistry.market.description'),
    image: 'https://i.ibb.co/84SRvtR3/Chat-GPT-Image-15-2025-11-33-17.png',
    class: MarketplaceExtensionModule,
    extensionClass: MarketplaceExtension,
    databaseMigrations: marketplaceDatabaseMigrations,
    migrations: marketplaceMigrations,
    ports: marketplacePorts,
    schema: MarketplaceSchema,
    tags: [t('app.extensionsRegistry.market.tagDesk'), t('app.extensionsRegistry.market.tagManagement')],
    readme: getReadmeContent('./marketplace'),
    instructions: getInstructionsContent('./marketplace'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
  edubridge: {
    is_internal: true,
    // Открыто и в основной сети: образовательная платформа выпущена в продакшн
    // (решение владельца 15.10.2026). Стол заказов остаётся только на тестовом контуре.
    availability: ExtensionAvailability.EVERYWHERE,
    // Три стола по PRD: администратора (владелец и администратор в одном рабочем
    // месте), ученика (каталог — витрина гостю, обучающиеся и доступ),
    // преподавателя. Заголовки в меню стола берутся ОТСЮДА, install.ts десктопа
    // их не переопределяет. Каждый `name` ОБЯЗАН совпадать с workspace из
    // desktop `extensions/edubridge/install.ts`. Видимость — канон грантов
    // (EdubridgeDesktopGrantsProvider): гость видит каталог, до принятия ЦПП
    // советом у председателя только Extension:configure.
    desktops: [
      { name: 'edubridge', title: i18nT('app.extensionsRegistry.edubridge.windowTitleAdmin'), icon: 'admin_panel_settings' },
      { name: 'edubridge-member', title: i18nT('app.extensionsRegistry.edubridge.windowTitleMember'), icon: 'local_library' },
      { name: 'edubridge-teacher', title: i18nT('app.extensionsRegistry.edubridge.windowTitleTeacher'), icon: 'co_present' },
    ],
    title: i18nT('app.extensionsRegistry.edubridge.title'),
    description: i18nT('app.extensionsRegistry.edubridge.description'),
    image: 'https://i.ibb.co/84SRvtR3/Chat-GPT-Image-15-2025-11-33-17.png',
    class: EdubridgeExtensionModule,
    extensionClass: EdubridgeExtension,
    databaseMigrations: edubridgeDatabaseMigrations,
    ports: edubridgePorts,
    schema: EdubridgeSchema,
    configPolicy: {
      'connectors.skillspace_api_key': { secret: true, suppliedBy: ExtensionConfigSuppliedBy.COOPERATIVE },
      'connectors.getcourse_api_key': { secret: true, suppliedBy: ExtensionConfigSuppliedBy.COOPERATIVE },
    },
    tags: [i18nT('app.extensionsRegistry.edubridge.tagDesk'), i18nT('app.extensionsRegistry.edubridge.tagEducation')],
    readme: getReadmeContent('./edubridge'),
    instructions: getInstructionsContent('./edubridge'),
    get is_desktop() {
      return !!this.desktops && this.desktops.length > 0;
    },
  },
};

/**
 * Миграции таблиц установленных расширений — той же лентой, что и сущности:
 * по записям реестра плюс шасси расходов, у которого записи нет.
 */
registerExtensionDatabaseMigrations([
  ...new Set([
    ...Object.values(AppRegistry).flatMap((extension) => extension.databaseMigrations ?? []),
    ...expensesDatabaseMigrations,
  ]),
]);
