// Тестовые пайщики: реестр профилей и создание на свежей цепи.
//
// Вынесено из bin/shoot.mjs, потому что фикстуры нужны двум входам: и
// одиночному прогону (shoot.mjs), и сюите (bin/run-marketplace-all.mjs).
// После `reboot:extra` прежние WIF невалидны — state/participants/*.json
// удаляются, и оба входа должны уметь пересоздать пайщиков сами, иначе
// «зелёная сюита» будет означать лишь «мы не дошли до логина».
//
// Имена только человеческие: они попадают в скриншоты документации
// (см. doc-shoot/SKILL.md, «Фиксированные конвенции»).

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { seedCommand } from './prepare.mjs';

const HARNESS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(HARNESS_ROOT, '../..');

export const KNOWN_FIXTURES = {
  ivanpetrov: { email: 'ivan.petrov@example.com', firstName: 'Иван', lastName: 'Петров', middleName: 'Сергеевич' },
  ekaterina: { email: 'ekaterina.smirnova@example.com', firstName: 'Екатерина', lastName: 'Смирнова', middleName: 'Александровна' },
  // newadapter — пайщик БЕЗ Capital-регистрации (его не трогает фаза
  // 05-additional-contributors). Используется в сценарии adaptation.
  newadapter: { email: 'andrey.sidorov@example.com', firstName: 'Андрей', lastName: 'Сидоров', middleName: 'Михайлович' },

  // === Marketplace MVP «Стол заказов» ===
  // Председатели КУ — обычные пайщики, на которых председатель кооператива
  // повесил branch.trustee через branch::createbranch.
  chairkrg: { email: 'chairkrg@voskhod.coop', firstName: 'Пётр', lastName: 'Иванов', middleName: 'Сергеевич' },
  chairodn: { email: 'chairodn@voskhod.coop', firstName: 'Сергей', lastName: 'Орлов', middleName: 'Васильевич' },
  chairmyt: { email: 'chairmyt@voskhod.coop', firstName: 'Алексей', lastName: 'Мытищенко', middleName: 'Григорьевич' },
  trustedkrg: { email: 'trustedkrg@voskhod.coop', firstName: 'Михаил', lastName: 'Петров', middleName: 'Андреевич' },
  opkrg: { email: 'opkrg@voskhod.coop', firstName: 'Александр', lastName: 'Кузнецов', middleName: 'Владимирович' },
  sidorov: { email: 'sidorov@voskhod.coop', firstName: 'Дмитрий', lastName: 'Сидоров', middleName: 'Николаевич' },
  petrova: { email: 'petrova@voskhod.coop', firstName: 'Екатерина', lastName: 'Петрова', middleName: 'Александровна' },

  // Заказчик, который ничего не заказывал: нужен для пустых состояний стола
  // (список заказов, готовые к получению). Рабочая фикстура `ekaterina` для
  // этого не годится — через неё проходит вся цепочка заказа, и к моменту
  // проверки пустого экрана у неё уже есть заказы. Оферту ЦПП и участок
  // получения ему проставляет фаза `marketplace:05-sign-offer`, иначе стол
  // отдаёт «Недостаточно прав доступа» вместо пустого списка.
  orderer2: { email: 'orderer2@voskhod.coop', firstName: 'Анна', lastName: 'Зайцева', middleName: 'Павловна' },

  // Пул для сценария первого входа на Стол заказов. Подпись оферты ЦПП —
  // ончейн-действие, отменить его нельзя, поэтому пайщик «расходуется» за один
  // прогон. Чтобы сценарий воспроизводился без reboot, берём следующего
  // неподключённого из пула (см. freshGateFixture).
  kozlova: { email: 'kozlova@voskhod.coop', firstName: 'Мария', lastName: 'Козлова', middleName: 'Ивановна' },
  novikov: { email: 'novikov@voskhod.coop', firstName: 'Сергей', lastName: 'Новиков', middleName: 'Петрович' },
  fedorova: { email: 'fedorova@voskhod.coop', firstName: 'Ольга', lastName: 'Фёдорова', middleName: 'Дмитриевна' },
  morozov: { email: 'morozov@voskhod.coop', firstName: 'Артём', lastName: 'Морозов', middleName: 'Сергеевич' },

  // === Приложение «Образование» ===
  // Преподаватель с договором и назначением на курс — рабочая фикстура столов
  // преподавателя и администратора.
  orlova: { email: 'orlova@voskhod.coop', firstName: 'Мария', lastName: 'Орлова', middleName: 'Викторовна' },
  // Ученик (пайщик-родитель) с обучающимся и подпиской — рабочая фикстура стола ученика.
  gromova: { email: 'gromova@voskhod.coop', firstName: 'Наталья', lastName: 'Громова', middleName: 'Петровна' },
  // Пулы для сценариев подключения к столам: подпись оферты не отменяется,
  // пайщик расходуется за прогон (см. freshEduFixture).
  lebedev: { email: 'lebedev@voskhod.coop', firstName: 'Павел', lastName: 'Лебедев', middleName: 'Андреевич' },
  volkova: { email: 'volkova@voskhod.coop', firstName: 'Ирина', lastName: 'Волкова', middleName: 'Сергеевна' },
  kuznetsova: { email: 'kuznetsova@voskhod.coop', firstName: 'Елена', lastName: 'Кузнецова', middleName: 'Олеговна' },
  belov: { email: 'belov@voskhod.coop', firstName: 'Георгий', lastName: 'Белов', middleName: 'Ильич' },

  // === Приложение «Кооперативный участок» ===
  // Учредитель созывает собрание об учреждении участка и избирается его
  // председателем; двое участников присоединяются и голосуют; заявитель
  // подаёт заявку в доверенные лица нового участка.
  sokolov: { email: 'sokolov@voskhod.coop', firstName: 'Николай', lastName: 'Соколов', middleName: 'Андреевич' },
  popova: { email: 'popova@voskhod.coop', firstName: 'Анастасия', lastName: 'Попова', middleName: 'Игоревна' },
  egorov: { email: 'egorov@voskhod.coop', firstName: 'Виктор', lastName: 'Егоров', middleName: 'Павлович' },
  zakharova: { email: 'zakharova@voskhod.coop', firstName: 'Дарья', lastName: 'Захарова', middleName: 'Олеговна' },
};

/** Пулы подключения к столам «Образования»: ученик и преподаватель. */
export const EDU_GATE_POOLS = {
  parent: ['lebedev', 'volkova'],
  teacher: ['kuznetsova', 'belov'],
};

/**
 * Пайщик, ещё не подключённый к столу «Образования» (ученика либо
 * преподавателя). Расход — файл state/edu-gate-used.json, как у Стола заказов.
 */
export function freshEduFixture(kind, { log = () => {} } = {}) {
  const pool = EDU_GATE_POOLS[kind];
  if (!pool) throw new Error(`нет пула подключения «${kind}» (parent | teacher)`);
  const usedFile = path.join(HARNESS_ROOT, 'state/edu-gate-used.json');
  const used = fs.existsSync(usedFile) ? JSON.parse(fs.readFileSync(usedFile, 'utf8')) : {};
  const taken = used[kind] ?? [];
  const next = pool.find((name) => !taken.includes(name));
  if (!next) {
    throw new Error(`пул подключения «${kind}» исчерпан (${pool.join(', ')}): оферта не отменяется, нужен чистый стенд либо новые профили`);
  }
  ensureFixture(next, { log });
  fs.mkdirSync(path.dirname(usedFile), { recursive: true });
  fs.writeFileSync(usedFile, JSON.stringify({ ...used, [kind]: [...taken, next] }, null, 2));
  return next;
}

// Кандидаты для сценария гейта, по порядку расходования.
export const GATE_POOL = ['petrova', 'kozlova', 'novikov', 'fedorova', 'morozov'];

/**
 * Возвращает имя пайщика, ещё не подключённого к Столу заказов, создавая его
 * при необходимости. Признак расходования — файл state/gate-used.json: он
 * локальный, как и сами фикстуры, и переживает прогоны в пределах стенда.
 * После reboot стенда его чистят вместе с фикстурами.
 */
export function freshGateFixture({ log = () => {} } = {}) {
  const usedFile = path.join(HARNESS_ROOT, 'state/gate-used.json');
  const used = fs.existsSync(usedFile) ? JSON.parse(fs.readFileSync(usedFile, 'utf8')) : [];
  const next = GATE_POOL.find((name) => !used.includes(name));
  if (!next) {
    throw new Error(
      `пул пайщиков для гейта исчерпан (${GATE_POOL.join(', ')}): подпись оферты не отменяется, ` +
      'нужен reboot:extra либо новые профили в KNOWN_FIXTURES',
    );
  }
  ensureFixture(next, { log });
  fs.mkdirSync(path.dirname(usedFile), { recursive: true });
  fs.writeFileSync(usedFile, JSON.stringify([...used, next], null, 2));
  return next;
}

function readEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function harnessPorts() {
  const e = readEnvFile(path.join(REPO_ROOT, '.env'));
  return {
    chain: e.NODE_HTTP_PORT || '8888',
    controller: e.COOPBACK_HOST_PORT || '2998',
    desktop: e.DESKTOP_HOST_PORT || '2999',
    postgres: e.PG_HOST_PORT || '5532',
  };
}

export function fixturePath(name) {
  return path.join(HARNESS_ROOT, 'state/participants', `${name}.json`);
}

/**
 * Создаёт пайщика, если его файла ещё нет. Возвращает 'exists' | 'created'.
 * Бросает, если имя не описано в KNOWN_FIXTURES: молча выдумывать e-mail и
 * ФИО нельзя — они попадут в скриншоты документации.
 */
export function ensureFixture(name, { log = () => {} } = {}) {
  const target = fixturePath(name);
  if (fs.existsSync(target)) return 'exists';

  const profile = KNOWN_FIXTURES[name];
  if (!profile) {
    throw new Error(
      `фикстура «${name}» не описана в KNOWN_FIXTURES (lib/fixtures.mjs) — добавь профиль (e-mail и ФИО) или создай файл вручную`
    );
  }

  log(`создаю пайщика ${name} (${profile.lastName} ${profile.firstName})`);
  const ports = harnessPorts();
  const pg = readEnvFile(path.join(REPO_ROOT, 'components/controller/.env'));
  const env = {
    ...process.env,
    POSTGRES_HOST: '127.0.0.1',
    POSTGRES_PORT: ports.postgres,
    POSTGRES_USERNAME: pg.POSTGRES_USERNAME || 'postgres',
    POSTGRES_PASSWORD: pg.POSTGRES_PASSWORD || 'postgres!23!23',
    POSTGRES_DATABASE: pg.POSTGRES_DATABASE || 'voskhod',
    CHAIN_URL: `http://127.0.0.1:${ports.chain}`,
    CONTROLLER_GRAPHQL_URL: `http://127.0.0.1:${ports.controller}/v1/graphql`,
  };

  const r = spawnSync(
    'pnpm',
    [
      '--filter', '@coopenomics/boot', 'exec', 'esno',
      'src/scripts/add-plain-participant.ts',
      name, profile.email, profile.firstName, profile.lastName, profile.middleName,
    ],
    { cwd: REPO_ROOT, env, encoding: 'utf8' }
  );
  if (r.status !== 0) {
    throw new Error(`add-plain-participant для ${name} упал:\n${r.stderr || r.stdout}`);
  }
  const lastLine = (r.stdout || '').split('\n').filter((l) => l.trim()).pop();
  if (!lastLine || !lastLine.startsWith('{')) {
    throw new Error(`не нашёл JSON в выводе add-plain-participant для ${name}:\n${r.stdout}`);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, lastLine + '\n');
  return 'created';
}

/**
 * Имена фикстур, нужных сценарию: из meta.fixtures и из прямых обращений
 * к state/participants/<name>.json в тексте сценария.
 */
export function fixturesOfScenario(scenario, meta = {}) {
  const names = new Set(Array.isArray(meta.fixtures) ? meta.fixtures : []);
  const file = path.join(HARNESS_ROOT, 'scenarios', `${scenario}.mjs`);
  if (fs.existsSync(file)) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/state\/participants\/([\w-]+)\.json/g)) names.add(m[1]);
    // Путь к state-файлу почти везде строится через переменную
    // (`.../participants/${username}.json`), поэтому поиск литералов выше
    // ничего не находит, а состав объявлен в `meta.fixtures`. Читаем его из
    // исходника: до создания пайщиков сценарий импортировать нельзя — он
    // тянет Playwright и лезет в state, которого ещё нет.
    const declared = src.match(/^\s*fixtures:\s*\[([^\]]*)\]/m);
    if (declared) {
      for (const m of declared[1].matchAll(/['"]([\w-]+)['"]/g)) names.add(m[1]);
    }
    // Сценарии, собранные помощниками (participantMeta, memberPage, reportPage),
    // держат fixtures внутри помощника, а не литералом в файле.
    if (/(?:participantMeta|memberPage|reportPage)\s*\(/.test(src)) names.add('ivanpetrov');
  }
  return [...names];
}


/**
 * Запускает seed-фазу boot из сценария. Для фаз, которые нельзя выполнять в
 * глобальном prepare: фаза 06b одобряет витрину, а до сценария модерации
 * витрина обязана оставаться PENDING (catalog-empty, offer-moderation).
 */
export function runSeedPhase(phase, { log = () => {}, echo = false, group = 'marketplace' } = {}) {
  const ports = harnessPorts();
  const pg = readEnvFile(path.join(REPO_ROOT, 'components/controller/.env'));
  const rootEnv = readEnvFile(path.join(REPO_ROOT, '.env'));
  const gatewayUrl =
    process.env.GATEWAY_URL
    || (rootEnv.ORCHESTRATOR_HOST_PORT ? `http://127.0.0.1:${rootEnv.ORCHESTRATOR_HOST_PORT}/v1/graphql` : null);
  const env = {
    ...process.env,
    POSTGRES_HOST: '127.0.0.1',
    POSTGRES_PORT: ports.postgres,
    POSTGRES_USERNAME: pg.POSTGRES_USERNAME || 'postgres',
    POSTGRES_PASSWORD: pg.POSTGRES_PASSWORD || 'postgres!23!23',
    POSTGRES_DATABASE: pg.POSTGRES_DATABASE || 'voskhod',
    CHAIN_URL: `http://127.0.0.1:${ports.chain}`,
    API_URL: process.env.API_URL || `http://127.0.0.1:${ports.controller}/v1/graphql`,
    ...(gatewayUrl ? { GATEWAY_URL: gatewayUrl } : {}),
    // Операции приложений каталога (Стол заказов, Образование) отдаёт шлюз узла (GATEWAY_URL).
    CONTROLLER_GRAPHQL_URL: gatewayUrl || `http://127.0.0.1:${ports.controller}/v1/graphql`,
  };
  log(`seed-фаза ${phase}...`);
  const r = spawnSync('pnpm', seedCommand(group, phase), { cwd: REPO_ROOT, env, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`seed-фаза ${phase} упала:
${(r.stderr || r.stdout || '').slice(-2000)}`);
  }
  // Фазы пишут ход в stderr. По умолчанию он скрыт, но прогону без браузера
  // (scripts/blackbox) он нужен целиком: без него не понять, что засев сделал.
  if (echo) process.stderr.write(r.stderr || '');
}
