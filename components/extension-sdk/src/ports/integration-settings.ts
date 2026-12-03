import type { CorePortsClient } from './core-ports.client';

/**
 * Ключи и адреса внешних служб контура для приложения каталога
 * (02.12.2026, 487-42).
 *
 * Настройки служб (Matrix, LiveKit, распознавание речи) задаются при
 * развёртывании контура и хранятся в ядре. Приложение получает их портом
 * `integration.<служба>`: порт заявлен в манифесте, председатель согласился,
 * а ядро разрешило службу этому пакету. В остальных случаях — `null`, как
 * при ненастроенной службе: приложение обязано работать без неё.
 *
 * ```ts
 * const matrix = await integrationSettings<MatrixSettings>(client, 'matrix');
 * ```
 */
export type IntegrationService = 'matrix' | 'livekit' | 'openai' | 'cardcoop_client' | 'geocoder';

export async function integrationSettings<T = Record<string, unknown>>(client: CorePortsClient, service: IntegrationService): Promise<T | null> {
  return (await client.call<T | null>(`integration.${service}`, 'get', [])) ?? null;
}
