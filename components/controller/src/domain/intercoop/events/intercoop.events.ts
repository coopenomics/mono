import type { IntercoopLinkStatus } from '@coopenomics/intercoop';

/** Внутреннее событие шины контроллера при изменении состава, статуса или приложений ребра. */
export const INTERCOOP_LINK_CHANGED_EVENT = 'intercoop.link.changed' as const;

/** Системное имя приложения в `intercoop_changelog` для распространения `LinkStateAnnouncement`. */
export const INTERCOOP_SYSTEM_APP = 'intercoop' as const;

/** Тип сущности объявления топологии в `intercoop_changelog`. */
export const INTERCOOP_LINK_STATE_ENTITY_TYPE = 'link_state' as const;

/** Версия DTO объявлений топологии `LinkStateAnnouncement` в протоколе v1. */
export const INTERCOOP_LINK_STATE_DTO_VERSION = '1.0' as const;

/** Канал PostgreSQL `LISTEN` / `NOTIFY` для мгновенного пробуждения SSE-потоков репликации. */
export const INTERCOOP_CHANGELOG_NOTIFY_CHANNEL = 'intercoop_changelog' as const;

export interface IntercoopLinkChangedEvent {
  coopname: string;
  edge_key?: string;
  previous_status?: IntercoopLinkStatus;
  status?: IntercoopLinkStatus;
  reason_code?: string;
  enabled_apps?: string[];
  changed_at: string;
}
