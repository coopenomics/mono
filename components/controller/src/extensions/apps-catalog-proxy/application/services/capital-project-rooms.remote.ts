import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DomainError } from '@coopenomics/extension-kit';
import {
  CAPITAL_PROJECT_MATRIX_ROOM_ASSIGNED_EVENT,
  CHATCOOP_MATRIX_USER_LINKED_FOR_CAPITAL_PROJECT_ROOMS_EVENT,
  PROJECT_CAPITAL_CLEARANCE_PORT,
  type ICapitalProjectMatrixRoomAssignedPayload,
  type IChatCoopMatrixUserLinkedForCapitalProjectRoomsPayload,
  type IProjectCapitalClearancePort,
} from '@coopenomics/innercoop';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { AppPortCapitalProjectClearance } from './app-port-capital-project-clearance';

/** Имя порта ядра в манифесте приложения. */
export const CAPITAL_PROJECT_ROOMS_PORT = 'capitalProjectRooms';
export const CAPITAL_PROJECT_ROOMS_METHODS = ['listUsernamesWithConfirmedProjectClearance', 'canReadProjectCommunication', 'roomAssigned', 'memberLinked'] as const;

const PROJECT_HASH = /^[0-9a-f]{64}$/;
const USERNAME = /^[a-z1-5.]{1,12}$/;
/** Идентификатор комнаты Matrix: `!локальная:сервер`. */
const MATRIX_ROOM_ID = /^![^\s:]{1,128}:[^\s]{1,126}$/;
const ROLE = /^[a-z]{1,32}$/;
/**
 * Пакеты, которым порт отвечает (07.12.2026, находка Я7 аудита каталога):
 * комнату проекта Благороста ведёт «Стол связи». Без списка любое приложение,
 * получившее порт, переназначало бы комнату проекта и читало допуск к нему.
 */
const ROOM_KEEPERS: readonly string[] = ['@voskhod/chatcoop'];

/**
 * Комнаты проектов Благороста для «Стола связи» в приложении каталога
 * (02.12.2026, 487-42).
 *
 * Благорост остаётся в ядре, «Стол связи» — приложение в своём контейнере.
 * События Благороста («проект создан», «добавить пайщика в комнату») ядро
 * публикует в шину узла. Обратное направление — этот порт: приложение
 * читает допуск к проекту и сообщает Благоросту адрес комнаты проекта и
 * привязку пайщика к Matrix. Сигналы ядро передаёт Благоросту теми же
 * событиями, что передавало встроенное расширение, — Благорост не меняется.
 *
 * Благороста в кооперативе нет — чтения отвечают «никого», сигналы некому
 * принять, и они ничего не делают.
 */
@Injectable()
export class CapitalProjectRoomsRemote {
  private readonly remoteClearance?: IProjectCapitalClearancePort;

  constructor(
    private readonly events: EventEmitter2,
    @Optional() @Inject(PROJECT_CAPITAL_CLEARANCE_PORT) private readonly clearance?: IProjectCapitalClearancePort,
    @Optional() catalog?: AppsCatalogHttpService,
  ) {
    this.remoteClearance = catalog ? new AppPortCapitalProjectClearance(catalog) : undefined;
  }

  private get effectiveClearance(): IProjectCapitalClearancePort | undefined {
    return this.clearance ?? this.remoteClearance;
  }

  /**
   * @throws DomainError `APPS_CATALOG_PROXY_CAPITAL_ROOMS_NOT_KEEPER` — пакет не ведёт комнаты проектов.
   * @throws DomainError `APPS_CATALOG_PROXY_CAPITAL_ROOMS_INVALID` — аргументы составлены неверно.
   */
  async call(packageId: string, method: string, args: unknown[]): Promise<unknown> {
    if (!ROOM_KEEPERS.includes(packageId)) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_CAPITAL_ROOMS_NOT_KEEPER', { package_id: packageId });
    }
    if (method === 'listUsernamesWithConfirmedProjectClearance') {
      const projectHash = this.projectHash(packageId, args[0]);
      return this.effectiveClearance ? this.effectiveClearance.listUsernamesWithConfirmedProjectClearance(projectHash) : [];
    }
    if (method === 'canReadProjectCommunication') return this.canRead(packageId, args[0]);
    if (method === 'roomAssigned') return this.roomAssigned(packageId, args[0]);
    return this.memberLinked(packageId, args[0]);
  }

  private async canRead(packageId: string, input: unknown): Promise<boolean> {
    const { username, role, projectHash } = (input ?? {}) as Record<string, unknown>;
    if (typeof username !== 'string' || !USERNAME.test(username) || (role !== undefined && (typeof role !== 'string' || !ROLE.test(role)))) {
      throw invalid(packageId, 'canReadProjectCommunication');
    }
    const hash = this.projectHash(packageId, projectHash);
    if (!this.effectiveClearance) return false;
    return this.effectiveClearance.canReadProjectCommunication({ username, role: role as string | undefined, projectHash: hash });
  }

  private roomAssigned(packageId: string, input: unknown): null {
    const { project_hash, matrix_room_id } = (input ?? {}) as Record<string, unknown>;
    const payload: ICapitalProjectMatrixRoomAssignedPayload = {
      project_hash: this.projectHash(packageId, project_hash),
      matrix_room_id: typeof matrix_room_id === 'string' && MATRIX_ROOM_ID.test(matrix_room_id) ? matrix_room_id : fail(packageId, 'roomAssigned'),
    };
    this.events.emit(CAPITAL_PROJECT_MATRIX_ROOM_ASSIGNED_EVENT, payload);
    return null;
  }

  private memberLinked(packageId: string, input: unknown): null {
    const { username } = (input ?? {}) as Record<string, unknown>;
    if (typeof username !== 'string' || !USERNAME.test(username)) throw invalid(packageId, 'memberLinked');
    const payload: IChatCoopMatrixUserLinkedForCapitalProjectRoomsPayload = { username };
    this.events.emit(CHATCOOP_MATRIX_USER_LINKED_FOR_CAPITAL_PROJECT_ROOMS_EVENT, payload);
    return null;
  }

  private projectHash(packageId: string, value: unknown): string {
    if (typeof value !== 'string' || !PROJECT_HASH.test(value.toLowerCase())) throw invalid(packageId, 'projectHash');
    return value.toLowerCase();
  }
}

function invalid(packageId: string, method: string): DomainError {
  return DomainError.badRequest('APPS_CATALOG_PROXY_CAPITAL_ROOMS_INVALID', { package_id: packageId, method });
}

function fail(packageId: string, method: string): never {
  throw invalid(packageId, method);
}
