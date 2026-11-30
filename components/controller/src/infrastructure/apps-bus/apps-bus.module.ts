import { Global, Module } from '@nestjs/common';
import { AppsBusOutboxService } from './apps-bus-outbox.service';
import { AppsBusPublisherService } from './apps-bus-publisher.service';
import { AppsBusCoreEventsService } from './apps-bus-core-events.service';

/**
 * Шина событий узла для приложений каталога (487-42): таблица исходящих
 * событий, издатель в потоки Redis и события ядра.
 */
@Global()
@Module({
  providers: [AppsBusOutboxService, AppsBusPublisherService, AppsBusCoreEventsService],
  exports: [AppsBusOutboxService],
})
export class AppsBusModule {}
