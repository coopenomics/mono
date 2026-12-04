import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AppDevController, AppDevUpgradeProxy, parseDevFrontend, parseDevSource } from './app-dev.controller';
import type { HttpAdapterHost } from '@nestjs/core';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { devFrontendCommand, devFrontendMounts, type InstallOrchestratorService } from '../orchestrator/install-orchestrator.service';
import type { SupergraphRefreshService } from '../gateway/supergraph-refresh.service';
import type { AppsContractEventStreamPort } from './ports';

const backend = { sourceDir: '/srv/apps/marketplace/backend', command: ['sh', '-c', 'npm run start:dev'], image: 'node:22-slim', user: '1000:1000' };

describe('Режим разработки — запрос на запуск из исходников', () => {
  it('[apps.dev-mode.request.happy.01] полный запрос разобран, хвостовая косая черта папки снята', () => {
    expect(parseDevSource({ backend: { ...backend, sourceDir: '/srv/apps/marketplace/backend/' } })).toEqual(backend);
  });

  it('[apps.dev-mode.request.break.01] папка не абсолютная, с запятой, вне разрешённой; пустая команда; чужой пользователь — отказ', () => {
    expect(() => parseDevSource({ backend: { ...backend, sourceDir: 'app/backend' } })).toThrow(/абсолютный/);
    expect(() => parseDevSource({ backend: { ...backend, sourceDir: '/srv/a,readonly' } })).toThrow(/запят/);
    expect(() => parseDevSource({ backend: { ...backend, sourceDir: '/etc' } }, { APPS_DEV_SOURCE_ROOT: '/srv' })).toThrow(/APPS_DEV_SOURCE_ROOT/);
    expect(() => parseDevSource({ backend: { ...backend, command: [] } })).toThrow(/команда/);
    expect(() => parseDevSource({ backend: { ...backend, command: ['sh', 1] } })).toThrow(/команда/);
    expect(() => parseDevSource({ backend: { ...backend, image: 'node 22; rm' } })).toThrow(/образ/);
    expect(() => parseDevSource({ backend: { ...backend, user: 'root' } })).toThrow(/uid/);
    expect(() => parseDevSource(undefined)).toThrow();
  });

  it('[apps.dev-mode.request.break.02] узел без APPS_DEV_MODE — маршруты режима отвечают 404, установка не вызывается', async () => {
    const previous = process.env.APPS_DEV_MODE;
    delete process.env.APPS_DEV_MODE;
    const install = jest.fn();
    const controller = new AppDevController(
      { install, devStop: jest.fn(), devReload: jest.fn() } as unknown as InstallOrchestratorService,
      { trigger: jest.fn() } as unknown as SupergraphRefreshService,
      {} as AppsContractEventStreamPort,
    );
    try {
      await expect(controller.start('voskhod', 'marketplace', { backend })).rejects.toBeInstanceOf(NotFoundException);
      await expect(controller.stop('voskhod', 'marketplace')).rejects.toBeInstanceOf(NotFoundException);
      expect(install).not.toHaveBeenCalled();
    } finally {
      if (previous !== undefined) process.env.APPS_DEV_MODE = previous;
    }
  });

  it('[apps.dev-mode.request.break.04] запрос без бэкенда и без фронта — отказ, контейнеров нет', async () => {
    const previous = process.env.APPS_DEV_MODE;
    process.env.APPS_DEV_MODE = 'true';
    const install = jest.fn();
    const startDevFrontend = jest.fn();
    const controller = new AppDevController(
      { install, startDevFrontend } as unknown as InstallOrchestratorService,
      { trigger: jest.fn() } as unknown as SupergraphRefreshService,
      {} as AppsContractEventStreamPort,
    );
    try {
      await expect(controller.start('voskhod', 'marketplace', { coopenomics: {} })).rejects.toBeInstanceOf(BadRequestException);
      expect(install).not.toHaveBeenCalled();
      expect(startDevFrontend).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.APPS_DEV_MODE;
      else process.env.APPS_DEV_MODE = previous;
    }
  });

  it('[apps.dev-mode.request.happy.02] выключение режима — наблюдатель забывает установку, выпуск устанавливает ближайший опрос', async () => {
    const previous = process.env.APPS_DEV_MODE;
    process.env.APPS_DEV_MODE = 'true';
    const forget = jest.fn();
    const trigger = jest.fn();
    const controller = new AppDevController(
      { devStop: jest.fn().mockResolvedValue(true) } as unknown as InstallOrchestratorService,
      { trigger } as unknown as SupergraphRefreshService,
      { forget } as unknown as AppsContractEventStreamPort,
    );
    try {
      expect(await controller.stop('voskhod', 'marketplace')).toEqual({ ok: true, stopped: true });
      expect(forget).toHaveBeenCalledWith('@voskhod/marketplace');
      expect(trigger).toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.APPS_DEV_MODE;
      else process.env.APPS_DEV_MODE = previous;
    }
  });
});

describe('Режим разработки — dev-сервер фронта', () => {
  const frontend = {
    sourceDir: '/srv/apps/marketplace/frontend',
    image: 'node:22-slim',
    user: '1000:1000',
    base: '/backend/v1/apps-frontend/voskhod/marketplace/dev/',
  };

  it('[apps.dev-mode.request.happy.03] фронт из исходников — путь рамки этого пакета под путём ядра', () => {
    expect(parseDevFrontend('@voskhod/marketplace', { frontend })).toEqual(frontend);
    expect(parseDevFrontend('@voskhod/marketplace', { frontend: { ...frontend, base: '/v1/apps-frontend/voskhod/marketplace/dev/' } }).base).toBe(
      '/v1/apps-frontend/voskhod/marketplace/dev/',
    );
  });

  it('[apps.dev-mode.request.break.03] путь рамки чужого пакета или без dev — отказ', () => {
    expect(() => parseDevFrontend('@voskhod/marketplace', { frontend: { ...frontend, base: '/backend/v1/apps-frontend/voskhod/other/dev/' } })).toThrow(/путь рамки/);
    expect(() => parseDevFrontend('@voskhod/marketplace', { frontend: { ...frontend, base: '/backend/v1/apps-frontend/voskhod/marketplace/0.2.11/' } })).toThrow(/путь рамки/);
    expect(() => parseDevFrontend('@voskhod/marketplace', { frontend: { ...frontend, sourceDir: 'frontend' } })).toThrow(/абсолютный/);
  });

  it('[apps.dev-mode.link.happy.02] связка исходников пакета mono — монтирование поверх src пакета и конфиг режима связки', () => {
    const link = { source: '/srv/mono/components/ui-kit/src', target: `${frontend.sourceDir}/node_modules/.pnpm/ui-kit@1/node_modules/@coopenomics/ui-kit/src` };
    const parsed = parseDevFrontend('@voskhod/marketplace', { frontend: { ...frontend, links: [link], config: 'node_modules/.app-kit/vite.dev.config.mjs' } });
    expect(parsed.links).toEqual([link]);
    expect(devFrontendMounts(parsed).mounts).toEqual([{ source: frontend.sourceDir, target: frontend.sourceDir }, link]);
    expect(devFrontendCommand(parsed).slice(0, 4)).toEqual(['node', 'node_modules/vite/bin/vite.js', '--config', 'node_modules/.app-kit/vite.dev.config.mjs']);
    // Без связки — команда и монтирование как прежде.
    expect(devFrontendCommand(frontend)).not.toContain('--config');
    expect(devFrontendMounts(frontend).mounts).toHaveLength(1);
  });

  it('[apps.dev-mode.link.break.02] связка вне node_modules фронта, вне разрешённой папки либо без конфига — отказ', () => {
    const config = 'node_modules/.app-kit/vite.dev.config.mjs';
    const target = `${frontend.sourceDir}/node_modules/.pnpm/ui-kit@1/node_modules/@coopenomics/ui-kit/src`;
    const env = { APPS_DEV_SOURCE_ROOT: '/srv' };
    const parse = (links: unknown, cfg: unknown = config) => () => parseDevFrontend('@voskhod/marketplace', { frontend: { ...frontend, links, config: cfg } }, env);
    expect(parse([{ source: '/srv/mono/components/ui-kit/src', target: '/etc/passwd' }])).toThrow(/место связки/);
    expect(parse([{ source: '/srv/mono/components/ui-kit/src', target: `${frontend.sourceDir}/src` }])).toThrow(/место связки/);
    expect(parse([{ source: '/root/ui-kit/src', target }])).toThrow(/APPS_DEV_SOURCE_ROOT/);
    expect(parse([{ source: '/srv/mono/components/ui-kit/src', target }], undefined)).toThrow(/конфига Vite/);
    expect(parse([], '../../etc/vite.mjs')).toThrow(/конфиг Vite режима связки/);
  });

  it('[apps.dev-mode.hmr.break.01] вебсокет фронта без секрета узла либо без режима фронта — соединение закрыто', () => {
    const previous = process.env.SERVER_SECRET;
    process.env.SERVER_SECRET = 'SECRET';
    const devFrontend = jest.fn().mockReturnValue({ origin: 'http://ext-voskhod-marketplace-front:5173', base: frontend.base });
    const proxy = new AppDevUpgradeProxy({} as HttpAdapterHost, { devFrontend } as unknown as InstallOrchestratorService);
    const socket = { destroy: jest.fn() } as unknown as Duplex & { destroy: jest.Mock };
    const url = '/v1/internal/extensions/dev/voskhod/marketplace/frontend/?token=abc';
    try {
      proxy.handle({ url, headers: { 'server-secret': 'WRONG' } } as unknown as IncomingMessage, socket, Buffer.alloc(0));
      expect(socket.destroy).toHaveBeenCalledTimes(1);
      devFrontend.mockReturnValue(null);
      proxy.handle({ url, headers: { 'server-secret': 'SECRET' } } as unknown as IncomingMessage, socket, Buffer.alloc(0));
      expect(socket.destroy).toHaveBeenCalledTimes(2);
      // Чужой адрес смены протокола обработчик не трогает.
      proxy.handle({ url: '/v1/graphql', headers: {} } as unknown as IncomingMessage, socket, Buffer.alloc(0));
      expect(socket.destroy).toHaveBeenCalledTimes(2);
    } finally {
      if (previous === undefined) delete process.env.SERVER_SECRET;
      else process.env.SERVER_SECRET = previous;
    }
  });
});
