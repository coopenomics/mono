import mongoSanitize from 'express-mongo-sanitize';
import { skipMongoSanitize } from '~/config/mongo-sanitize-skip';

/**
 * Свидетельство членства «Карты кооператора» несёт отпечатки реквизитов с
 * точкой в имени (`passport.number`). Санитайзер Mongo вырезал их из тела
 * запроса к порту ядра `coopCredential.signDocument`: ядро подписывало
 * урезанный документ, и подпись в сети не сходилась с ключом кооператива.
 */
describe('вход портов приложений без санитайзера Mongo', () => {
  it('[apps.access.port-body.happy.01] вход портов ядра пропускается, остальные адреса — нет', () => {
    expect(skipMongoSanitize('/v1/internal/ports/coopCredential/signDocument')).toBe(true);
    expect(skipMongoSanitize('/v1/graphql')).toBe(false);
    expect(skipMongoSanitize('/v1/internal/portsX')).toBe(false);
    expect(skipMongoSanitize('/v1/extensions/cardcoop/webhooks')).toBe(false);
  });

  it('[apps.access.port-body.side.01] санитайзер вырезает ключи с точкой — поэтому вход портов исключён', () => {
    const body = { args: [{ identity: { digests: { 'passport.number': 'aa', phone: 'bb' } } }] };
    mongoSanitize.sanitize(body);
    expect(body.args[0].identity.digests).toEqual({ phone: 'bb' });
  });
});
