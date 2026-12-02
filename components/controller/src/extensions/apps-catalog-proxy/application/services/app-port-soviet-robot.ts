/**
 * Порт «Робота совета» для Стола заказов после выноса робота в приложение
 * каталога (02.12.2026, 487-49).
 *
 * Стол заказов вносит заявление в повестку и держит пайщика у стойки, пока
 * робот не проголосует ключами делегировавших членов совета. Раньше порт
 * отдавало встроенное расширение `soviet-robot`; теперь ядро зовёт
 * приложение-поставщика через посредника портов оркестратора.
 *
 * Приложения нет или оно выключено — робот «выключен»: `isEnabled` отвечает
 * `false`, `requestDecision` — `manual`, и решение принимают люди в повестке.
 * Прочие отказы (поставщик упал, не ответил за предел) передаются вызывающему:
 * Стол заказов сам переводит их в ожидание решения людей.
 */
import { SOVIET_ROBOT_APP_PORT_NAME, type ISovietRobotPort, type InnerRobotDecisionRequest, type InnerRobotDecisionResult } from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

/**
 * Предел ожидания прохода робота: голоса, протокол, утверждение — несколько
 * транзакций с ожиданием событий цепи. Посредник ждёт поставщика 30 с.
 */
export const SOVIET_ROBOT_DECISION_TIMEOUT_MS = 30_000;

export class AppPortSovietRobot implements ISovietRobotPort {
  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async isEnabled(): Promise<boolean> {
    try {
      return (await this.catalog.callAppPort<boolean>(SOVIET_ROBOT_APP_PORT_NAME, 'isEnabled', [])) === true;
    } catch (error) {
      if (error instanceof AppPortNotConnectedError) return false;
      throw error;
    }
  }

  async requestDecision(input: InnerRobotDecisionRequest): Promise<InnerRobotDecisionResult> {
    try {
      const result = await this.catalog.callAppPort<InnerRobotDecisionResult>(
        SOVIET_ROBOT_APP_PORT_NAME,
        'requestDecision',
        [input],
        undefined,
        SOVIET_ROBOT_DECISION_TIMEOUT_MS,
      );
      // Ответ без исхода — ошибка поставщика, не решение совета.
      if (!result || typeof result.outcome !== 'string')
        throw new Error(`приложение «Робот совета» ответило без исхода решения ${input.decision_id}`); // i18n-ignore: текст журнала Стола заказов, пайщику не показывается
      return result;
    } catch (error) {
      if (error instanceof AppPortNotConnectedError) return { outcome: 'manual' };
      throw error;
    }
  }
}
