#!/usr/bin/env node
/**
 * Сюита документации встроенного приложения «Федерация» (компонент #81):
 * запускается в CI ui-docs.yaml (app=federation или ветка ci/ui-docs-federation).
 *
 *   node bin/run-federation-all.mjs
 */
import { runSuite } from '../lib/suite.mjs';

const GROUPS = [
  {
    name: 'Федерация',
    scenarios: [
      'federation/connect-peer',
      'federation/graph-and-links',
      'federation/clearing',
    ],
  },
];

process.exit(await runSuite({ app: 'federation', groups: GROUPS, args: process.argv.slice(2) }));
