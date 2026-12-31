import { Controller, Get, Header, UseFilters } from '@nestjs/common';
import {
  IntercoopError,
  IntercoopErrorCode,
  type SignedCompatibilityManifest,
} from '@coopenomics/intercoop';
import { signedCompatibilityManifestSchema } from '@coopenomics/intercoop/schemas';
import { IntercoopExceptionFilter } from '../filters/intercoop-exception.filter';
import { CompatibilityManifestService } from '../services/compatibility-manifest.service';

/**
 * Публичный контроллер раздачи кэшированного манифеста совместимости
 * (замороженный с v1 эндпоинт `GET /intercoop/manifest`, FR11, NFR17).
 *
 * Доступен без подписи запроса: подлинность содержимого проверяется получателем
 * локально по подписи АНО (`sha256(JCS(manifest))`).
 */
@Controller('intercoop')
@UseFilters(IntercoopExceptionFilter)
export class IntercoopPublicController {
  constructor(private readonly manifestService: CompatibilityManifestService) {}

  @Get('manifest')
  @Header('Cache-Control', 'public, max-age=300')
  async getManifest(): Promise<SignedCompatibilityManifest> {
    const manifest = await this.manifestService.getActiveAnoManifest();
    if (!manifest) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
        'Compatibility manifest is not yet loaded',
        { httpStatus: 503, retryable: true },
      );
    }
    return signedCompatibilityManifestSchema.parse(manifest);
  }
}
