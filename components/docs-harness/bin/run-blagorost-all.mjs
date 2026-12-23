#!/usr/bin/env node
/**
 * Сюита документации «Благороста» для стенда CI (`ui-docs.yaml`).
 *
 * Благорост меняет состояние компонента необратимо, а глобальные prepare-фазы
 * разных сценариев конфликтуют между собой, поэтому сюита разделена на две
 * части и в CI идёт двумя чистыми прогонами:
 *   --group=pre      — адаптация, мастерская, задачи и приёмка коммитов;
 *   --group=voting   — голосование, внесение результата и получение доли.
 *
 * Каждый сценарий получает свои prepare-фазы по `meta.prepare` прямо перед
 * запуском (`perScenarioPrepare` в `lib/suite.mjs`), как это делал shoot.mjs.
 * Стенд в CI одноразовый и поднимается чистым — reboot между частями не нужен.
 *
 *   node bin/run-blagorost-all.mjs --group=pre
 *   node bin/run-blagorost-all.mjs --group=voting
 */
import { runSuite } from '../lib/suite.mjs';

const GROUPS = {
  pre: [
    {
      name: 'Адаптация, мастерская и коммиты',
      scenarios: [
        'blagorost/adaptation-chairman',
        'blagorost/adaptation',
        'blagorost/profile',
        'blagorost/projects-list',
        'blagorost/project-create',
        'blagorost/master-and-plan',
        'blagorost/clearance',
        'blagorost/artifacts',
        'blagorost/investments',
        'blagorost/tasks',
        'blagorost/commits',
        'blagorost/commits-master',
      ],
    },
  ],
  voting: [
    {
      name: 'Голосование, результат и доля',
      scenarios: [
        'blagorost/voting',
        'blagorost/result-submit',
        'blagorost/results',
      ],
    },
  ],
};

const args = process.argv.slice(2);
const groupArg = (args.find((a) => a.startsWith('--group=')) ?? '').slice('--group='.length);
const groups = GROUPS[groupArg];
if (!groups) {
  console.error('Usage: node bin/run-blagorost-all.mjs --group=pre|voting [--only=… --from=…]');
  process.exit(2);
}

const passArgs = args.filter((a) => !a.startsWith('--group='));
process.exit(await runSuite({
  app: 'blagorost',
  groups,
  args: passArgs,
  partial: true,
  perScenarioPrepare: true,
}));
