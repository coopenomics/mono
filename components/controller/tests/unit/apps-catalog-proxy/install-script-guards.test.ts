/**
 * Проверка входа у ручек приложений каталога (09.12.2026).
 *
 * Гостю открыты два чтения: список фронтов и сценарий установки — по ним стол
 * показывает гостевые страницы приложений (каталог «Стола заказов» без входа).
 * Остальные ручки выдают токен приложения, документы и транзакции пайщика и
 * требуют входа. Проверка стоит у каждой ручки: прежде одна проверка на
 * классе закрывала всё, и открыть одно чтение было нельзя, не открыв прочие.
 */
import 'reflect-metadata';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { HttpJwtAuthGuard } from '@coopenomics/extension-kit';
import { AppsCatalogInstallScriptController } from '~/extensions/apps-catalog-proxy/application/controllers/install-script.controller';
import { OptionalHttpJwtAuthGuard } from '~/application/auth/guards/optional-http-jwt-auth.guard';

const GUEST_READS = ['installedFrontends', 'execute'];

function guardsOf(method: string): unknown[] {
  const handler = (AppsCatalogInstallScriptController.prototype as unknown as Record<string, unknown>)[method];
  return (Reflect.getMetadata(GUARDS_METADATA, handler as object) as unknown[] | undefined) ?? [];
}

function routeMethods(): string[] {
  const proto = AppsCatalogInstallScriptController.prototype as unknown as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).filter(
    (name) => name !== 'constructor' && typeof proto[name] === 'function' && Reflect.getMetadata('path', proto[name] as object) !== undefined,
  );
}

describe('ручки приложений каталога: проверка входа', () => {
  it('happy: список фронтов и сценарий установки открыты гостю необязательной проверкой входа', () => {
    for (const method of GUEST_READS) expect(guardsOf(method)).toEqual([OptionalHttpJwtAuthGuard]);
  });

  it('break: остальные ручки требуют входа — у каждой своя проверка', () => {
    const others = routeMethods().filter((method) => !GUEST_READS.includes(method));
    expect(others.length).toBeGreaterThan(0);
    for (const method of others) expect({ method, guards: guardsOf(method) }).toEqual({ method, guards: [HttpJwtAuthGuard] });
  });

  it('side: на классе проверки входа нет — иначе она закрыла бы и гостевые чтения', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AppsCatalogInstallScriptController)).toBeUndefined();
  });
});
