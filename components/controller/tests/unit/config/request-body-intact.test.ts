import express from 'express';
import request from 'supertest';
import app from '~/app';

/**
 * Тело запроса доходит до обработчика ядра без изменений.
 *
 * Санитайзер Mongo, оставшийся от прежней базы, вырезал из тела ключи с точкой
 * и с `$`: «Карта кооператора» передавала порту `coopCredential.signDocument`
 * свидетельство с отпечатками `passport.number`, ядро подписывало урезанный
 * документ, и подпись в сети не сходилась с ключом заверения кооператива.
 * Санитайзер снят (04.12.2026); его возврат ловит гейт scripts/check-arch-ratchets.mjs.
 */
describe('тело запроса ядра', () => {
  const echo = express();
  echo.use(app);
  echo.post('/v1/internal/ports/:port/:method', (req, res) => {
    res.json(req.body);
  });

  it('[apps.access.port-body.happy.01] документ приложения с ключами через точку доходит до порта ядра целиком', async () => {
    const body = { args: [{ identity: { digests: { 'passport.number': 'aa', phone: 'bb' } } }] };
    const res = await request(echo).post('/v1/internal/ports/coopCredential/signDocument').send(body);
    expect(res.body).toEqual(body);
  });

  it('[apps.access.port-body.side.01] ключ с $ в теле запроса тоже не вырезается — база ядра параметризована', async () => {
    const body = { filter: { $where: 'x', 'a.b': 1 } };
    const res = await request(echo).post('/v1/internal/ports/chain/getSingleRow').send(body);
    expect(res.body).toEqual(body);
  });
});
