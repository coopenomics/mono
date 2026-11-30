/**
 * Видимость столов приложений каталога по роли пайщика (487-39): права стол
 * выдаёт сам — своих таблиц прав в ядре у приложения нет. Это видимость в
 * меню, не защита: чужие запросы отклоняет бэкенд приложения.
 */
import { describe, expect, it } from 'vitest';
import { FRAME_ACCESS_GRANT, frameGrantsFor } from 'src/widgets/IsolatedAppFrame/model/access';
import { FrameAccess } from 'src/widgets/IsolatedAppFrame/model/descriptor';

describe('права столов приложений по роли', () => {
  it('happy: председатель видит столы всех уровней, член совета — пайщиков и совета, пайщик — только своих', () => {
    expect(frameGrantsFor({ chairman: true, council: false })).toEqual(['App:use', 'App:council', 'App:chairman']);
    expect(frameGrantsFor({ chairman: false, council: true })).toEqual(['App:use', 'App:council']);
    expect(frameGrantsFor({ chairman: false, council: false })).toEqual(['App:use']);
  });

  it('side: каждому уровню доступа описателя — своё право', () => {
    expect(FRAME_ACCESS_GRANT).toEqual({
      [FrameAccess.MEMBERS]: 'App:use',
      [FrameAccess.COUNCIL]: 'App:council',
      [FrameAccess.CHAIRMAN]: 'App:chairman',
    });
  });
});
