// domain/account/services/account-role-event.service.ts

import { Injectable, Inject } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { SovietContract } from 'cooptypes';
import config from '~/config/config';
import type { IAction } from '~/types';
import { USER_REPOSITORY, UserRepository } from '~/domain/user/repositories/user.repository';

interface BoardMember {
  username: string;
  position: string;
}

/**
 * Перестановка ролей узла по новому составу совета: только роли, которые
 * отличаются. Выбывший член совета получает `user`; оставшийся роль не теряет
 * даже на время записи.
 */
export function boardRoleChanges(
  current: ReadonlyArray<{ username: string; role: string }>,
  members: ReadonlyArray<BoardMember>
): Array<[string, string]> {
  const target = new Map(members.map((m) => [m.username, m.position === 'chairman' ? 'chairman' : 'member']));
  const had = new Map(current.map((u) => [u.username, String(u.role)]));
  const out: Array<[string, string]> = [];
  for (const username of had.keys()) if (!target.has(username)) out.push([username, 'user']);
  for (const [username, role] of target) if (had.get(username) !== role) out.push([username, role]);
  return out;
}

/**
 * Сервис обработки событий ролей аккаунтов
 * Подписывается на события updateboard и createboard для обновления ролей пользователей
 */
@Injectable()
export class AccountRoleEventService {
  constructor(
    private readonly logger: WinstonLoggerService,
    @Inject(USER_REPOSITORY) private readonly userRepository: UserRepository
  ) {
    this.logger.setContext(AccountRoleEventService.name);
  }

  /**
   * Обработчик события обновления совета
   */
  @OnEvent(`action::${SovietContract.contractName.production}::updateboard`)
  async handleUpdateBoard(event: IAction): Promise<void> {
    await this.handleBoardUpdate(event);
  }

  /**
   * Обработчик события создания совета
   */
  @OnEvent(`action::${SovietContract.contractName.production}::createboard`)
  async handleCreateBoard(event: IAction): Promise<void> {
    await this.handleBoardUpdate(event);
  }

  /**
   * Общий обработчик обновления ролей пользователей
   */
  private async handleBoardUpdate(event: IAction): Promise<void> {
    try {
      const action = event.data as any; // TODO: Правильная типизация будет добавлена позже

      // Проверяем что действие относится к нашему кооперативу
      if (action.coopname !== config.coopname) {
        return;
      }

      this.logger.info(`Processing board update for coopname: ${action.coopname}`);

      // Роль узла следует за составом совета. Меняется только роль, которая
      // действительно другая: прежде узел сбрасывал всем `user` и назначал роли заново,
      // и запрос председателя, пришедший в этот промежуток, получал отказ в
      // правах председателя (04.12.2026, матрица прав «Робота совета» на
      // втором кооперативе: совет пополнили — председатель получил отказ).
      const members: BoardMember[] = action.members ?? [];
      if (!members.some((member) => member.position === 'chairman')) this.logger.warn('Председатель не найден среди членов совета');
      const current = await this.userRepository.findByRoles(['member', 'chairman']);
      const changes = boardRoleChanges(current, members);

      for (const [username, role] of changes) {
        try {
          await this.userRepository.updateByUsername(username, { role });
          this.logger.debug(`Role ${role} set for user: ${username}`);
        } catch (error: any) {
          this.logger.error(`Не удалось установить роль ${role} пользователю ${username}: ${error.message}`);
        }
      }

      this.logger.info(`Board roles updated: ${changes.length} changes for ${members.length} members`);
    } catch (error: any) {
      this.logger.error(`Ошибка обработки обновления совета: ${error.message}`, error.stack);
    }
  }
}
