/**
 * Метрики установок приложений (07.12.2026, находка О10 аудита каталога):
 * адрес `GET /metrics` в текстовом виде Prometheus.
 *
 * Наружу оркестратор порта не открывает. Таймер узла
 * (playbooks: prometheus/files/docker-health-textfile.sh) раз в минуту читает
 * адрес изнутри контейнера и кладёт метрики в node_exporter; тревога
 * `AppInstallFailing` — версия не устанавливается дольше 30 минут.
 *
 * Секрета узла адрес не требует, как и `GET /health`: он виден из сети
 * приложений, но отдаёт только счётчики — имена пакетов, версии и коды причин,
 * без текстов отказов.
 */
import { Controller, Get, Header } from '@nestjs/common';
import { loadAppConfig } from '../config/app-config';
import { InstallProgressService } from './install-progress';

@Controller('metrics')
export class MetricsController {
  constructor(private readonly progress: InstallProgressService) {}

  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  metrics(): string {
    return this.progress.metrics(loadAppConfig().coopname);
  }
}
