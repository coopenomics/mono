import test from 'node:test';
import assert from 'node:assert/strict';
import { checkLegalVersionGate, normalizeRemoteToHttpUrl } from './legal-version-gate.mjs';

test('normalizeRemoteToHttpUrl normalizes SSH and HTTPS remotes', () => {
  assert.equal(
    normalizeRemoteToHttpUrl('ssh://git@git.coopenomics.world:2222/C9S/app-capital.git'),
    'https://git.coopenomics.world/C9S/app-capital',
  );
  assert.equal(
    normalizeRemoteToHttpUrl('git@github.com:coopenomics/kandev-plugin-blago.git'),
    'https://github.com/coopenomics/kandev-plugin-blago',
  );
  assert.equal(
    normalizeRemoteToHttpUrl('https://git.coopenomics.world/C9S/app-capital.git'),
    'https://git.coopenomics.world/C9S/app-capital',
  );
});

test('checkLegalVersionGate bypasses when BLAGO_VERSION_GATE=off', async () => {
  const res = await checkLegalVersionGate({
    remoteUrl: 'https://git.coopenomics.world/C9S/app-capital',
    releaseVersion: '0.1.35',
    env: { BLAGO_VERSION_GATE: 'off' },
  });
  assert.equal(res.ok, true);
  assert.equal(res.bypassed, true);
});

test('checkLegalVersionGate fails with exitCode 3 on VERSION_MISMATCH', async () => {
  const res = await checkLegalVersionGate({
    remoteUrl: 'git@git.coopenomics.world:C9S/app-capital.git',
    releaseVersion: '0.1.36',
    env: { BLAGO_API_URL: 'https://blago.example', BLAGO_GATE_TOKEN: 'tok' },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        data: {
          capitalVerifyRepositoryReleaseVersion: {
            ok: false,
            code: 'VERSION_MISMATCH',
            message: 'Ожидается 1.0.x',
          },
        },
      }),
    }),
  });
  assert.equal(res.ok, false);
  assert.equal(res.exitCode, 3);
  assert.match(res.message, /VERSION_MISMATCH/);
});

test('checkLegalVersionGate passes when verdict.ok is true', async () => {
  const res = await checkLegalVersionGate({
    remoteUrl: 'https://git.coopenomics.world/C9S/app-capital',
    releaseVersion: '1.2.4',
    env: { BLAGO_API_URL: 'https://blago.example', BLAGO_GATE_TOKEN: 'tok' },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        data: {
          capitalVerifyRepositoryReleaseVersion: {
            ok: true,
            code: 'OK',
            message: 'Совпадает с v1.2',
          },
        },
      }),
    }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.verdict.code, 'OK');
});
