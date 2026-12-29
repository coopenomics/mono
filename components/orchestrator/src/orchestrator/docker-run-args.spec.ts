import { dockerRunArgs, isNoSuchContainer } from './docker-runner.impl';

describe('dockerRunArgs — аргументы docker run контейнера приложения', () => {
  it('[apps.dev-mode.docker.happy.01] режим разработки — исходники примонтированы, команда после образа, ограничения прав прежние', () => {
    const args = dockerRunArgs({
      imageRef: 'node:22-slim',
      name: 'ext-voskhod-marketplace',
      network: 'mono-ai-5_apps',
      env: { SUBGRAPH_PORT: '3015' },
      mounts: [{ source: '/home/admin/app-marketplace/backend', target: '/app' }],
      command: ['sh', '-c', 'npm run start:dev'],
      user: '1000:1000',
      workdir: '/app',
    });
    expect(args).toContain('no-new-privileges');
    expect(args.slice(args.indexOf('--cap-drop'), args.indexOf('--cap-drop') + 2)).toEqual(['--cap-drop', 'ALL']);
    expect(args.slice(args.indexOf('--mount'), args.indexOf('--mount') + 2)).toEqual([
      '--mount',
      'type=bind,source=/home/admin/app-marketplace/backend,target=/app',
    ]);
    expect(args.slice(args.indexOf('--user'), args.indexOf('--user') + 2)).toEqual(['--user', '1000:1000']);
    expect(args.slice(-4)).toEqual(['node:22-slim', 'sh', '-c', 'npm run start:dev']);
  });

  it('[apps.dev-mode.docker.side.01] выпущенная версия — без папок машины, без своей команды и пользователя', () => {
    const args = dockerRunArgs({ imageRef: 'catalog/voskhod/marketplace:0.2.11', name: 'ext-voskhod-marketplace' });
    expect(args).not.toContain('--mount');
    expect(args).not.toContain('--user');
    expect(args).not.toContain('--workdir');
    expect(args[args.length - 1]).toBe('catalog/voskhod/marketplace:0.2.11');
  });
});

// 487-56, находка О7: снятие отличает «контейнера нет» от сбоя docker.
describe('isNoSuchContainer', () => {
  it('break: [apps.lifecycle.break.07] «контейнера нет» — снятие считается выполненным; прочий отказ docker — сбой', () => {
    expect(isNoSuchContainer(new Error('docker rm failed: Command failed: docker rm -f ext-a\nError response from daemon: No such container: ext-a'))).toBe(true);
    expect(isNoSuchContainer(new Error('docker inspect failed: Error response from daemon: No such object: ext-a'))).toBe(true);
    expect(isNoSuchContainer(new Error('docker rm failed: Cannot connect to the Docker daemon at unix:///var/run/docker.sock'))).toBe(false);
    expect(isNoSuchContainer(new Error('docker rm failed: container is restarting, wait until it is running'))).toBe(false);
  });
});
