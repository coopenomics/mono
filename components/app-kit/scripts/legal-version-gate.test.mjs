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

test('checkLegalVersionGate works without token and fails with exitCode 3 on VERSION_MISMATCH', async () => {
  let seenHeaders = null;
  const res = await checkLegalVersionGate({
    remoteUrl: 'git@git.coopenomics.world:C9S/app-capital.git',
    releaseVersion: '0.1.36',
    env: { BLAGO_API_URL: 'https://blago.example' },
    fetchImpl: async (_url, opts) => {
      seenHeaders = opts.headers;
      return {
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
      };
    },
  });
  assert.equal(res.ok, false);
  assert.equal(res.exitCode, 3);
  assert.equal(seenHeaders.Authorization, undefined);
  assert.match(res.message, /VERSION_MISMATCH/);
});

test('checkLegalVersionGate passes silently when remote app has VERSIONING_DISABLED', async () => {
  const res = await checkLegalVersionGate({
    remoteUrl: 'https://git.coopenomics.world/C9S/app-capital',
    releaseVersion: '0.1.35',
    env: { BLAGO_API_URL: 'https://blago.example' },
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        data: {
          capitalVerifyRepositoryReleaseVersion: {
            ok: false,
            code: 'VERSIONING_DISABLED',
            message: 'Режим release_sync выключен',
          },
        },
      }),
    }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.bypassed, true);
});

test('checkLegalVersionGate passes when verdict.ok is true', async () => {
  const res = await checkLegalVersionGate({
    remoteUrl: 'https://git.coopenomics.world/C9S/app-capital',
    releaseVersion: '1.2.4',
    env: { BLAGO_API_URL: 'https://blago.example' },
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

test('checkLegalVersionGate bypasses local bare repo origin and unconfigured machines', async () => {
  const localOrigin = await checkLegalVersionGate({
    remoteUrl: '/tmp/app-kit-cut-123/server.git',
    releaseVersion: '0.1.1',
    env: { BLAGO_API_URL: 'https://blago.example' },
  });
  assert.equal(localOrigin.ok, true);
  assert.equal(localOrigin.bypassed, true);

  const noConfig = await checkLegalVersionGate({
    remoteUrl: 'https://git.coopenomics.world/C9S/app-capital',
    releaseVersion: '0.1.1',
    env: {},
    homeDir: '/nonexistent-home-fd9',
  });
  assert.equal(noConfig.ok, true);
  assert.equal(noConfig.bypassed, true);
});

test('checkLegalVersionGate bypasses when remote node lacks versioning schema (HTTP 400 Apollo)', async () => {
  const res = await checkLegalVersionGate({
    remoteUrl: 'https://git.coopenomics.world/C9S/app-capital',
    releaseVersion: '0.1.36',
    env: { BLAGO_API_URL: 'https://blago.example' },
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        errors: [{ message: 'Cannot query field "capitalVerifyRepositoryReleaseVersion" on type "Query".' }],
      }),
    }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.bypassed, true);
});
