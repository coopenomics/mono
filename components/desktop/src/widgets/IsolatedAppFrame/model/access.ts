import { FrameAccess } from './descriptor';

/**
 * Право страниц рабочего стола по уровню доступа описателя. Права выдаёт
 * стол по роли пайщика (`frameGrantsFor`): своих таблиц прав в ядре у
 * приложения каталога нет.
 */
export const FRAME_ACCESS_GRANT: Record<FrameAccess, string> = {
  [FrameAccess.MEMBERS]: 'App:use',
  [FrameAccess.COUNCIL]: 'App:council',
  [FrameAccess.CHAIRMAN]: 'App:chairman',
};

/** Права пайщика на столы приложений каталога по его роли в кооперативе. */
export function frameGrantsFor(role: { chairman: boolean; council: boolean }): string[] {
  const grants = [FRAME_ACCESS_GRANT[FrameAccess.MEMBERS]];
  if (role.chairman || role.council) grants.push(FRAME_ACCESS_GRANT[FrameAccess.COUNCIL]);
  if (role.chairman) grants.push(FRAME_ACCESS_GRANT[FrameAccess.CHAIRMAN]);
  return grants;
}

