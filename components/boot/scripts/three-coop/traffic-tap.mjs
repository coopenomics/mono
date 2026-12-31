#!/usr/bin/env node
/**
 * Прозрачный HTTP/SSE-прокси перехвата межузлового трафика, зеркало подписанного
 * `compatibility-manifest.json` и контроллер обрывов связи для стенда three-coop (99D-11).
 *
 * Порты:
 *   9101 → coopa-coopback:2998
 *   9102 → coopc-coopback:2998
 *   9103 → coopb-coopback:2998
 *   9110 → зеркало манифеста совместимости (`GET/PUT /manifest.json`)
 *   9199 → API аудита и управления (`GET /health`, `GET /audit`, `POST /audit/reset`, `POST /fault`)
 *
 * Не изменяет URL/путь запросов, чтобы криптографическая подпись `IntercoopAuthGuard`
 * (`METHOD\nPATH_WITH_QUERY\nsha256(rawBody)\nX-Timestamp`) проверялась без искажений.
 */
import http from 'node:http';

const ROUTES = [
  { port: 9101, targetName: 'coopa', targetHost: 'coopa-coopback', targetPort: 2998 },
  { port: 9102, targetName: 'coopc', targetHost: 'coopc-coopback', targetPort: 2998 },
  { port: 9103, targetName: 'coopb', targetHost: 'coopb-coopback', targetPort: 2998 },
];

const MAX_AUDIT_ENTRIES = 5000;
const auditLog = [];
const faults = new Map(); // targetName -> { mode: 'none'|'drop'|'503', sourceCoop?: string }
const activeStreams = new Map(); // targetName -> Set<() => void>
let currentManifestJson = null;

function registerStreamCloser(targetName, closer) {
  let set = activeStreams.get(targetName);
  if (!set) {
    set = new Set();
    activeStreams.set(targetName, set);
  }
  set.add(closer);
  return () => set.delete(closer);
}

function disconnectTargetStreams(targetName) {
  const set = activeStreams.get(targetName);
  if (!set) return;
  for (const close of [...set]) {
    try {
      close();
    } catch {
      // ignore socket close errors
    }
  }
  set.clear();
}

function recordAudit(entry) {
  if (auditLog.length >= MAX_AUDIT_ENTRIES) {
    auditLog.shift();
  }
  auditLog.push(entry);
}

function readStream(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

function safeParseJson(buf) {
  if (!buf || buf.length === 0) return null;
  const text = buf.toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 4096);
  }
}

function checkFault(targetName, req) {
  const fault = faults.get(targetName);
  if (!fault || fault.mode === 'none') return null;
  if (fault.sourceCoop) {
    const src = String(req.headers['x-coop'] ?? '').toLowerCase();
    if (src && src !== fault.sourceCoop.toLowerCase()) return null;
  }
  return fault.mode;
}

function startProxy(route) {
  const server = http.createServer(async (req, res) => {
    const faultMode = checkFault(route.targetName, req);
    if (faultMode === 'drop') {
      req.socket.destroy();
      return;
    }
    if (faultMode === '503') {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 'INTERCOOP_PEER_UNREACHABLE', message: 'Injected fault 503', retryable: true }));
      return;
    }

    const reqBody = await readStream(req);
    const isSse =
      String(req.headers.accept ?? '').includes('text/event-stream') ||
      String(req.url ?? '').includes('/changes/stream');

    const headers = { ...req.headers };
    headers.host = `${route.targetHost}:${route.targetPort}`;

    const upstream = http.request(
      {
        hostname: route.targetHost,
        port: route.targetPort,
        path: req.url,
        method: req.method,
        headers,
      },
      (upRes) => {
        const resHeaders = { ...upRes.headers };
        res.writeHead(upRes.statusCode ?? 502, resHeaders);

        if (isSse) {
          res.flushHeaders();
          const sseChunks = [];
          const auditEntry = {
            timestamp: new Date().toISOString(),
            target: route.targetName,
            method: req.method,
            url: req.url,
            status: upRes.statusCode,
            sse: true,
            request_headers: {
              'x-coop': req.headers['x-coop'] ?? null,
              'x-chain': req.headers['x-chain'] ?? null,
              'x-timestamp': req.headers['x-timestamp'] ?? null,
              has_signature: Boolean(req.headers['x-signature']),
            },
            request_body: safeParseJson(reqBody),
            response_body: '',
          };
          // Долгоживущий SSE-поток должен попадать в аудит сразу при открытии,
          // а не только при штатном завершении — иначе активные соединения выпадают из проверки NFR10.
          recordAudit(auditEntry);
          const unregister = registerStreamCloser(route.targetName, () => {
            upstream.destroy();
            res.destroy();
          });
          upRes.on('data', (chunk) => {
            if (sseChunks.length < 32) {
              sseChunks.push(chunk.toString('utf8'));
              auditEntry.response_body = sseChunks.join('').slice(0, 8192);
            }
            res.write(chunk);
          });
          upRes.on('end', () => {
            unregister();
            auditEntry.status = upRes.statusCode;
            res.end();
          });
          req.on('close', () => {
            unregister();
            upstream.destroy();
          });
          return;
        }

        const chunks = [];
        upRes.on('data', (chunk) => {
          chunks.push(chunk);
          res.write(chunk);
        });
        upRes.on('end', () => {
          const resBody = Buffer.concat(chunks);
          recordAudit({
            timestamp: new Date().toISOString(),
            target: route.targetName,
            method: req.method,
            url: req.url,
            status: upRes.statusCode,
            sse: false,
            request_headers: {
              'x-coop': req.headers['x-coop'] ?? null,
              'x-chain': req.headers['x-chain'] ?? null,
              'x-timestamp': req.headers['x-timestamp'] ?? null,
              has_signature: Boolean(req.headers['x-signature']),
            },
            request_body: safeParseJson(reqBody),
            response_body: safeParseJson(resBody),
          });
          res.end();
        });
      },
    );

    upstream.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 'INTERCOOP_PEER_UNREACHABLE', message: err.message, retryable: true }));
      } else {
        res.end();
      }
    });

    if (reqBody.length > 0) upstream.write(reqBody);
    upstream.end();
  });

  server.listen(route.port, '0.0.0.0', () => {
    console.log(`[traffic-tap] proxy :${route.port} -> ${route.targetHost}:${route.targetPort}`);
  });
}

function startManifestMirror() {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/manifest.json') {
      if (!currentManifestJson) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'manifest not uploaded yet' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(currentManifestJson);
      return;
    }

    if (req.method === 'PUT' && req.url === '/manifest.json') {
      const body = await readStream(req);
      currentManifestJson = body.toString('utf8');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, bytes: body.length }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  server.listen(9110, '0.0.0.0', () => {
    console.log('[traffic-tap] manifest mirror listening on :9110');
  });
}

function startControlApi() {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, audit_count: auditLog.length, has_manifest: Boolean(currentManifestJson) }));
      return;
    }

    if (req.method === 'GET' && req.url === '/audit') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ count: auditLog.length, entries: auditLog }));
      return;
    }

    if (req.method === 'POST' && req.url === '/audit/reset') {
      auditLog.length = 0;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method === 'POST' && req.url === '/fault') {
      const body = await readStream(req);
      const parsed = JSON.parse(body.toString('utf8') || '{}');
      const target = String(parsed.target ?? parsed.coop ?? '');
      const rawMode = String(parsed.mode ?? 'none');
      const mode = rawMode === 'block' ? '503' : rawMode;
      if (mode === 'none') {
        faults.delete(target);
      } else {
        faults.set(target, { mode, sourceCoop: parsed.sourceCoop });
        disconnectTargetStreams(target);
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, target, mode }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  server.listen(9199, '0.0.0.0', () => {
    console.log('[traffic-tap] control API listening on :9199');
  });
}

for (const route of ROUTES) startProxy(route);
startManifestMirror();
startControlApi();
