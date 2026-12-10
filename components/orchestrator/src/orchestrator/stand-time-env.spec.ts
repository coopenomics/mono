import { standTimeEnv } from './stand-time-env';

describe('standTimeEnv — шкала времени стенда для контейнеров приложений', () => {
  it('[apps.stand-time.env.happy.01] сжатое время стенда передаётся приложению теми же переменными', () => {
    expect(
      standTimeEnv({
        STAND_DAY_SECONDS: '60',
        STAND_MONTH_SECONDS: '600',
        STAND_WORKER_PACE_SECONDS: '31536000',
        EDUBRIDGE_GUARANTEE_DAY_SECONDS: '30',
        EDUBRIDGE_MONTH_SECONDS: '0',
        EDUBRIDGE_WORKER_PACE_SECONDS: '60',
      }),
    ).toEqual({
      STAND_DAY_SECONDS: '60',
      STAND_MONTH_SECONDS: '600',
      STAND_WORKER_PACE_SECONDS: '31536000',
      EDUBRIDGE_GUARANTEE_DAY_SECONDS: '30',
      EDUBRIDGE_MONTH_SECONDS: '0',
      EDUBRIDGE_WORKER_PACE_SECONDS: '60',
    });
  });

  it('[apps.stand-time.env.side.01] пустые значения не передаются — приложение живёт в настоящем времени', () => {
    expect(standTimeEnv({ STAND_DAY_SECONDS: '', STAND_MONTH_SECONDS: ' ' })).toEqual({});
  });

  it('[apps.stand-time.env.break.01] узел с NODE_ENV=production шкалу не передаёт', () => {
    expect(standTimeEnv({ NODE_ENV: 'production', STAND_DAY_SECONDS: '60', STAND_MONTH_SECONDS: '600' })).toEqual({});
  });
});
