import { Controller, Get, HttpStatus, Logger, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { DomainError } from '@coopenomics/extension-kit';
import { DataExportService } from '../services/data-export.service';
import { DataExportArtifactStoreService } from '../services/data-export-artifact-store.service';

/**
 * REST-контроллер потокового скачивания готового архива выгрузки по одноразовому токену.
 *
 * Токен атомарно гасится при первом обращении (`consumeSingleUse`), чтобы ссылка
 * из истории браузера или прокси-логов не могла использоваться повторно.
 */
@Controller('v1/data-export')
export class DataExportDownloadController {
  private readonly logger = new Logger(DataExportDownloadController.name);

  constructor(
    private readonly dataExportService: DataExportService,
    private readonly artifactStore: DataExportArtifactStoreService,
  ) {}

  @Get('download/:token')
  async download(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    let resolved;
    let stream;
    try {
      resolved = await this.dataExportService.consumeDownloadToken(token, req.ip ?? null);
      stream = this.artifactStore.createReadStream(resolved.fileRelPath);
    } catch (e) {
      const code = e instanceof DomainError ? e.code : 'DATA_EXPORT_DOWNLOAD_TOKEN_INVALID';
      // enum-literal: код ошибки DomainError для выбора HTTP-статуса
      const status = code === 'DATA_EXPORT_ARTIFACT_MISSING' ? HttpStatus.NOT_FOUND : HttpStatus.GONE;
      res.status(status).json({ code });
      return;
    }

    const asciiFileName = resolved.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
    const encodedFileName = encodeURIComponent(resolved.fileName);

    res.setHeader('Content-Type', resolved.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFileName}"; filename*=UTF-8''${encodedFileName}`,
    );
    res.setHeader('Content-Length', String(resolved.sizeBytes));
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.status(HttpStatus.OK);

    stream.on('error', (err) => {
      this.logger.warn(`Ошибка потоковой отдачи архива ${resolved.job.id}: ${err.message}`);
      if (!res.headersSent) {
        res.status(HttpStatus.INTERNAL_SERVER_ERROR).end();
      } else {
        res.end();
      }
    });
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.pipe(res);
  }
}
