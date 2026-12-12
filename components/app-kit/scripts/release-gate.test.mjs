import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  checkReleaseGate,
  findReleaseRun,
  parseGiteaRemote,
  resolveGiteaToken,
} from './release-gate.mjs';

test('parseGiteaRemote разбирает SSH и HTTPS адреса', () => {
  assert.deepEqual(parseGiteaRemote('ssh://git.coopenomics.world:222/C9S/app-edubridge.git'), {
    baseUrl: 'https://git.coopenomics.world',
    owner: 'C9S',
    repo: 'app-edubridge',
  });
  assert.deepEqual(parseGiteaRemote('git@git.coopenomics.world:C9S/app-edubridge.git'), {
    baseUrl: 'https://git.coopenomics.world',
    owner: 'C9S',
    repo: 'app-edubridge',
  });
  assert.deepEqual(parseGiteaRemote('https://git.coopenomics.world/C9S/app-edubridge'), {
    baseUrl: 'https://git.coopenomics.world',
    owner: 'C9S',
    repo: 'app-edubridge',
  });
});

test('resolveGiteaToken читает env и tea config.yml по хосту', () => {
  assert.equal(resolveGiteaToken('https://git.coopenomics.world', { GITEA_TOKEN: 'env-tok' }, ''), 'env-tok');
  const dir = mkdtempSync(join(tmpdir(), 'tea-'));
  try {
    const cfg = join(dir, 'config.yml');
    writeFileSync(
      cfg,
      'logins:\n  - name: other\n    url: https://other.example\n    token: tok-other\n  - name: coop\n    url: https://git.coopenomics.world\n    token: tok-coop\n',
    );
    assert.equal(resolveGiteaToken('https://git.coopenomics.world', {}, cfg), 'tok-coop');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('findReleaseRun игнорирует tests.yml и предпочитает зелёный release.yml', () => {
  const sha = 'd22c23211b5a4aadfae6aad99f6c1cdbc7b55e4e';
  const runs = [
    { id: 10, path: 'tests.yml@refs/heads/testnet', head_branch: 'testnet', head_sha: sha, status: 'completed', conclusion: 'success' },
    { id: 9, path: 'release.yml@refs/heads/testnet', head_branch: 'testnet', head_sha: sha, status: 'completed', conclusion: 'failure' },
    { id: 8, path: 'release.yml@refs/heads/testnet', head_branch: 'testnet', head_sha: sha, status: 'completed', conclusion: 'success' },
  ];
  assert.equal(findReleaseRun(runs, 'testnet', sha)?.id, 8);
});

test('checkReleaseGate пропускает зелёный testnet, блокирует красный и обходится флагом APP_RELEASE_GATE=off', () => {
  const sha = 'd22c23211b5a4aadfae6aad99f6c1cdbc7b55e4e';
  const remoteUrl = 'ssh://git.coopenomics.world:222/C9S/app-edubridge.git';

  const ok = checkReleaseGate({
    remoteUrl,
    branch: 'testnet',
    sha,
    env: { GITEA_TOKEN: 'tok' },
    fetchRuns: () => [
      { id: 4065, path: 'release.yml@refs/heads/testnet', head_branch: 'testnet', head_sha: sha, status: 'completed', conclusion: 'success', html_url: 'https://git.coopenomics.world/C9S/app-edubridge/actions/runs/4065' },
    ],
  });
  assert.equal(ok.ok, true);

  const blocked = checkReleaseGate({
    remoteUrl,
    branch: 'testnet',
    sha,
    env: { GITEA_TOKEN: 'tok' },
    fetchRuns: () => [
      { id: 4063, path: 'release.yml@refs/heads/testnet', head_branch: 'testnet', head_sha: sha, status: 'completed', conclusion: 'failure', html_url: 'https://git.coopenomics.world/C9S/app-edubridge/actions/runs/4063' },
    ],
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /failure/);

  const bypassed = checkReleaseGate({
    remoteUrl,
    branch: 'testnet',
    sha,
    env: { APP_RELEASE_GATE: 'off' },
    fetchRuns: () => { throw new Error('must not be called'); },
  });
  assert.equal(bypassed.ok, true);
  assert.equal(bypassed.bypassed, true);
});
