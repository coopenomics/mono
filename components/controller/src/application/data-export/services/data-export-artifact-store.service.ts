import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, stat, statfs, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import config from '~/config/config';

/** Минимальный запас свободного места на диске перед началом сборки архива (512 МБ). */
const MIN_FREE_DISK_BYTES = 512 * 1024 * 1024;

/**
 * Управляет локальным временным каталогом хранения готовых ZIP-архивов выгрузки.
 *
 * Гарантирует защиту от path traversal, потоковый расчёт SHA-256 без загрузки
 * файла в память, проверку свободного места перед сборкой и очистку недописанных
 * `.part`-файлов при перезапуске контроллера.
 */
@Injectable()
export class DataExportArtifactStoreService {
  private readonly logger = new Logger(DataExportArtifactStoreService.name);

  get storageDir(): string {
    return path.resolve(config.data_export.storage_dir);
  }

  async ensureStorageDir(): Promise<string> {
    const dir = this.storageDir;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return dir;
  }

  /** Безопасно резолвит относительный путь внутри каталога хранения (защита от path traversal). */
  resolveSafePath(relPath: string): string {
    if (!relPath || path.isAbsolute(relPath) || relPath.includes('\0')) {
      throw DomainError.badRequest('DATA_EXPORT_ARTIFACT_MISSING');
    }
    const base = this.storageDir;
    const resolved = path.resolve(base, relPath);
    if (resolved !== base && !resolved.startsWith(base + path.sep)) {
      throw DomainError.badRequest('DATA_EXPORT_ARTIFACT_MISSING');
    }
    return resolved;
  }

  /** Проверяет наличие минимального запаса свободного места на диске. */
  async assertFreeDiskSpace(): Promise<void> {
    const dir = await this.ensureStorageDir();
    try {
      const info = await statfs(dir);
      const freeBytes = Number(info.bavail) * Number(info.bsize);
      if (Number.isFinite(freeBytes) && freeBytes < MIN_FREE_DISK_BYTES) {
        this.logger.warn(`Недостаточно места на диске для выгрузки: свободно ${freeBytes} байт`);
        throw DomainError.badRequest('DATA_EXPORT_INSUFFICIENT_DISK_SPACE');
      }
    } catch (e) {
      if (e instanceof DomainError) throw e;
      this.logger.warn(`Не удалось проверить свободное место на диске: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** Формирует относительные пути временного (.part) и финального файла для задания. */
  buildJobPaths(jobId: string): { partRelPath: string; finalRelPath: string; partAbsPath: string; finalAbsPath: string } {
    const safeId = jobId.replace(/[^a-zA-Z0-9-]/g, '');
    if (!safeId) {
      throw DomainError.badRequest('DATA_EXPORT_ARTIFACT_MISSING');
    }
    const finalRelPath = `${safeId}.zip`;
    const partRelPath = `${safeId}.zip.part`;
    return {
      partRelPath,
      finalRelPath,
      partAbsPath: this.resolveSafePath(partRelPath),
      finalAbsPath: this.resolveSafePath(finalRelPath),
    };
  }

  /** Атомарно переводит .part-файл в готовый файл и считает размер и SHA-256 потоком. */
  async finalizePartFile(partRelPath: string, finalRelPath: string): Promise<{ sizeBytes: number; sha256: string }> {
    const partAbs = this.resolveSafePath(partRelPath);
    const finalAbs = this.resolveSafePath(finalRelPath);
    await rename(partAbs, finalAbs);

    const fileStat = await stat(finalAbs);
    const sha256 = await this.computeSha256(finalAbs);
    return { sizeBytes: fileStat.size, sha256 };
  }

  async exists(relPath: string | null | undefined): Promise<boolean> {
    if (!relPath) return false;
    try {
      const abs = this.resolveSafePath(relPath);
      const st = await stat(abs);
      return st.isFile();
    } catch {
      return false;
    }
  }

  async fileSize(relPath: string): Promise<number> {
    const abs = this.resolveSafePath(relPath);
    const st = await stat(abs);
    return st.size;
  }

  createReadStream(relPath: string) {
    const abs = this.resolveSafePath(relPath);
    return createReadStream(abs);
  }

  /** Идемпотентно удаляет файл (отсутствующий файл не считается ошибкой). */
  async deleteIfExists(relPath: string | null | undefined): Promise<void> {
    if (!relPath) return;
    try {
      const abs = this.resolveSafePath(relPath);
      await unlink(abs);
    } catch (e: unknown) {
      // enum-literal: системный код POSIX errno из Node.js fs
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        this.logger.warn(`Не удалось удалить файл выгрузки ${relPath}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }

  /** Удаляет незавершённые .part-файлы и временные рабочие файлы при старте контроллера. */
  async cleanupOrphanedPartFiles(): Promise<number> {
    const dir = await this.ensureStorageDir();
    let removed = 0;
    try {
      const entries = await readdir(dir);
      for (const name of entries) {
        if (name.endsWith('.part') || name.startsWith('tmp-sheet-')) {
          await unlink(path.join(dir, name)).catch(() => undefined);
          removed += 1;
        }
      }
    } catch (e) {
      this.logger.warn(`Ошибка очистки временных файлов выгрузки: ${e instanceof Error ? e.message : e}`);
    }
    return removed;
  }

  private computeSha256(absPath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = createHash('sha256');
      const stream = createReadStream(absPath);
      stream.on('data', (chunk) => hash.update(chunk));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', reject);
    });
  }
}
