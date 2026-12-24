#!/usr/bin/env node
/**
 * Сюита документации входа, вступления в пайщики и восстановления доступа.
 *
 *   node bin/run-auth-all.mjs [--only=auth/signin,...]
 */
import { runSuite } from '../lib/suite.mjs';

const GROUPS = [
  {
    name: 'Вход, регистрация и восстановление доступа',
    scenarios: [
      'auth/signin',
      'auth/signup',
      'auth/recover',
    ],
  },
];

process.exit(await runSuite({ app: 'auth', groups: GROUPS, args: process.argv.slice(2) }));
