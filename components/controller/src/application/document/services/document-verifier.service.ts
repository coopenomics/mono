import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { t } from '~/i18n';
import {
  PermissionIndexSyncStatus,
  PermissionKeyCheckStatus,
} from '~/domain/document-verifier/enums/permission-history.enum';
import type {
  ICheckPermissionKeyInput,
  ICheckPermissionKeyResult,
  IPermissionIndexStatus,
} from '~/domain/document-verifier/interfaces/permission-history.interface';
import {
  PERMISSION_HISTORY_REPOSITORY,
  type PermissionHistoryRepository,
} from '~/domain/document-verifier/repositories/permission-history.repository';
import {
  type IPermissionIndexSnapshot,
  PermissionIndexStatusService,
} from '~/infrastructure/blockchain/services/permission-index-status.service';
import { canonicalPublicKey } from '~/infrastructure/blockchain/utils/public-key.util';

const DEFAULT_PERMISSION_NAME = 'active';

interface SyncBoundary {
  syncedToBlock: number | null;
  syncedToTime: string | null;
}

function parseUtcTimestamp(raw: string): Date {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new BadRequestException(t('document.verifier.signedAtRequired'));
  }
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(trimmed) ? trimmed : `${trimmed}Z`;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(t('document.verifier.invalidSignedAt', { raw }));
  }
  return date;
}

function isIndexFullyCaughtUp(indexStatus: IPermissionIndexSnapshot): boolean {
  return (
    indexStatus.status === PermissionIndexSyncStatus.SYNCED &&
    (indexStatus.stream_lag === null || indexStatus.stream_lag === 0)
  );
}

function resolveSyncBoundary(indexStatus: IPermissionIndexSnapshot): SyncBoundary {
  if (isIndexFullyCaughtUp(indexStatus)) {
    const block = Math.max(indexStatus.current_block, indexStatus.head_block);
    return {
      syncedToBlock: block || null,
      syncedToTime: indexStatus.head_block_time ?? indexStatus.current_block_time,
    };
  }
  return {
    syncedToBlock: indexStatus.current_block || null,
    syncedToTime: indexStatus.current_block_time,
  };
}

function isBeyondIndex(indexStatus: IPermissionIndexSnapshot, atDate: Date): boolean {
  const boundaryTime = isIndexFullyCaughtUp(indexStatus)
    ? (indexStatus.head_block_time ?? indexStatus.current_block_time)
    : indexStatus.current_block_time;
  if (boundaryTime === null) return true;
  return atDate.getTime() > new Date(boundaryTime).getTime();
}

@Injectable()
export class DocumentVerifierService {
  constructor(
    @Inject(PERMISSION_HISTORY_REPOSITORY) private readonly repository: PermissionHistoryRepository,
    private readonly indexStatusService: PermissionIndexStatusService
  ) {}

  async checkPermissionKey(input: ICheckPermissionKeyInput): Promise<ICheckPermissionKeyResult> {
    const username = input.username.trim();
    const publicKey = input.public_key.trim();
    const permissionName = input.permission_name?.trim() || DEFAULT_PERMISSION_NAME;
    const atDate = parseUtcTimestamp(input.at);
    const atIso = atDate.toISOString();

    const [last, indexStatus] = await Promise.all([
      this.repository.findAtTime(username, permissionName, atDate),
      this.indexStatusService.getStatus({ withCounts: false }),
    ]);

    const boundary = resolveSyncBoundary(indexStatus);
    const base = {
      username,
      public_key: publicKey,
      at: atIso,
      last_known_block: last ? last.block_num : null,
      last_known_block_time: last ? last.block_time.toISOString() : null,
      synced_to_block: boundary.syncedToBlock,
      synced_to_time: boundary.syncedToTime,
    };

    if (!last && !(await this.repository.hasAnyForUsername(username))) {
      return { ...base, status: PermissionKeyCheckStatus.NOT_INDEXED, active: false };
    }

    // Белая зона: локальный индекс отстаёт от потока, а момент подписи позже границы обработки.
    if (isBeyondIndex(indexStatus, atDate)) {
      return {
        ...base,
        status: PermissionKeyCheckStatus.BEYOND_INDEX,
        active: false,
      };
    }

    if (!last) {
      return { ...base, status: PermissionKeyCheckStatus.CHECKED, active: false };
    }

    const target = canonicalPublicKey(publicKey);
    const active = !last.is_deleted && last.keys.some((k) => canonicalPublicKey(k.public_key) === target);

    return { ...base, status: PermissionKeyCheckStatus.CHECKED, active };
  }

  async getPermissionIndexStatus(): Promise<IPermissionIndexStatus> {
    const snapshot = await this.indexStatusService.getStatus();
    return {
      status: snapshot.status,
      head_block: snapshot.head_block,
      current_block: snapshot.current_block,
      current_block_time: snapshot.current_block_time,
      stream_lag: snapshot.stream_lag,
      indexed_accounts_count: snapshot.indexed_accounts_count,
      total_records_count: snapshot.total_records_count,
    };
  }
}
