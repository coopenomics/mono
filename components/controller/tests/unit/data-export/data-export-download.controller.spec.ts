import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { HttpStatus } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import { DataExportDownloadController } from '~/application/data-export/controllers/data-export-download.controller';
import { DataExportArtifactStoreService } from '~/application/data-export/services/data-export-artifact-store.service';

function createMockResponse() {
  const headers: Record<string, string> = {};
  const chunks: Buffer[] = [];
  const res = new EventEmitter() as EventEmitter & {
    statusCode: number;
    headersSent: boolean;
    jsonBody: unknown;
    setHeader: jest.Mock;
    status: jest.Mock;
    json: jest.Mock;
    end: jest.Mock;
    write: jest.Mock;
    headers: Record<string, string>;
    chunks: Buffer[];
  };
  res.headers = headers;
  res.chunks = chunks;
  res.statusCode = 200;
  res.headersSent = false;
  res.setHeader = jest.fn((k: string, v: string) => {
    headers[k] = v;
  });
  res.status = jest.fn((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json = jest.fn((body: unknown) => {
    res.jsonBody = body;
    return res;
  });
  res.write = jest.fn((chunk: Buffer | string) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return true;
  });
  res.end = jest.fn(() => {
    res.emit('finish');
  });
  return res;
}

describe('DataExportDownloadController & DataExportArtifactStoreService', () => {
  it('отдаёт архив потоком со строгими заголовками безопасности', async () => {
    const dataExportService = {
      consumeDownloadToken: jest.fn().mockResolvedValue({
        job: { id: 'job-1' },
        fileRelPath: 'job-1.zip',
        fileName: 'voskhod-export-2026-12-30.zip',
        mimeType: 'application/zip',
        sizeBytes: 10,
      }),
    };
    const artifactStore = {
      createReadStream: jest.fn(() => Readable.from([Buffer.from('0123456789')])),
    };

    const controller = new DataExportDownloadController(dataExportService as never, artifactStore as never);
    const res = createMockResponse();

    await controller.download('a'.repeat(64), { ip: '127.0.0.1' } as never, res as never);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(res.statusCode).toBe(HttpStatus.OK);
    expect(res.headers['Content-Type']).toBe('application/zip');
    expect(res.headers['Content-Disposition']).toContain('attachment; filename="voskhod-export-2026-12-30.zip"');
    expect(res.headers['Cache-Control']).toBe('no-store, no-cache, must-revalidate, private');
    expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(res.headers['X-Accel-Buffering']).toBe('no');
    expect(res.headers['Referrer-Policy']).toBe('no-referrer');
  });

  it('возвращает 410 Gone на недействительный или повторно использованный токен', async () => {
    const dataExportService = {
      consumeDownloadToken: jest.fn().mockRejectedValue(DomainError.badRequest('DATA_EXPORT_DOWNLOAD_TOKEN_INVALID')),
    };
    const artifactStore = { createReadStream: jest.fn() };
    const controller = new DataExportDownloadController(dataExportService as never, artifactStore as never);
    const res = createMockResponse();

    await controller.download('bad', { ip: '127.0.0.1' } as never, res as never);
    expect(res.statusCode).toBe(HttpStatus.GONE);
    expect(res.jsonBody).toEqual({ code: 'DATA_EXPORT_DOWNLOAD_TOKEN_INVALID' });
  });

  it('блокирует path traversal в DataExportArtifactStoreService', () => {
    const store = new DataExportArtifactStoreService();
    expect(() => store.resolveSafePath('../etc/passwd')).toThrow(DomainError);
    expect(() => store.resolveSafePath('/etc/passwd')).toThrow(DomainError);
    expect(store.resolveSafePath('valid-job.zip')).toContain('valid-job.zip');
  });
});
