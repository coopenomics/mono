import { Inject, Injectable } from '@nestjs/common';
import { AgendaWithDocumentsDTO } from '../dto/agenda-with-documents.dto';
import { AgendaInteractor } from '../interactors/agenda.interactor';
import { UserCertificateDomainPort, USER_CERTIFICATE_DOMAIN_PORT } from '~/domain/user/ports/user-certificate-domain.port';
import type { UserCertificateDomainInterface } from '~/domain/user/interfaces/user-certificate-domain.interface';
import { SOVIET_BLOCKCHAIN_PORT, SovietBlockchainPort } from '~/domain/common/ports/soviet-blockchain.port';
import config from '~/config/config';

@Injectable()
export class AgendaService {
  constructor(
    private readonly agendaInteractor: AgendaInteractor,
    @Inject(USER_CERTIFICATE_DOMAIN_PORT) private readonly userCertificateDomainPort: UserCertificateDomainPort,
    @Inject(SOVIET_BLOCKCHAIN_PORT) private readonly sovietBlockchainPort: SovietBlockchainPort
  ) {}

  public async getAgenda(): Promise<AgendaWithDocumentsDTO[]> {
    // Повестку и состав совета (`soviet`) читаем параллельно: фронту нужен порог консенсуса.
    // Считаем всех членов совета (как контрактный get_members_count = members.size()).
    const [agenda, boards] = await Promise.all([
      this.agendaInteractor.getAgenda(),
      this.sovietBlockchainPort.getBoards(config.coopname),
    ]);
    const councilMembersCount = boards.find((b) => b.type === 'soviet')?.members.length ?? 0;

    // Дедуплицируем загрузку сертификатов в рамках одного запроса и сразу
    // переиспользуем сертификаты заявителей, уже собранные в пакетах документов.
    const certCache = new Map<string, Promise<UserCertificateDomainInterface | null>>();
    for (const item of agenda) {
      const actor = item.documents.statement?.action?.data?.username;
      const cert = item.documents.statement?.action?.actor_certificate;
      if (actor && cert && !certCache.has(actor)) certCache.set(actor, Promise.resolve(cert));
    }
    const getCertificateCached = (username: string): Promise<UserCertificateDomainInterface | null> => {
      let cached = certCache.get(username);
      if (!cached) {
        cached = this.userCertificateDomainPort.getCertificateByUsername(username);
        certCache.set(username, cached);
      }
      return cached;
    };

    const processedAgenda = await Promise.all(
      agenda.map(async (item) => {
        const [usernameCertificate, votesForRaw, votesAgainstRaw] = await Promise.all([
          getCertificateCached(item.table.username),
          Promise.all(item.table.votes_for.map(getCertificateCached)),
          Promise.all(item.table.votes_against.map(getCertificateCached)),
        ]);

        const votesForCertificates = votesForRaw.filter(
          (c): c is UserCertificateDomainInterface => c !== null
        );
        const votesAgainstCertificates = votesAgainstRaw.filter(
          (c): c is UserCertificateDomainInterface => c !== null
        );

        return new AgendaWithDocumentsDTO(
          item,
          usernameCertificate,
          votesForCertificates,
          votesAgainstCertificates,
          councilMembersCount
        );
      })
    );

    return processedAgenda;
  }

  /**
   * Возвращает ОДИН пункт повестки по хэшу документа-заявления (или null, если он
   * ещё не проиндексирован парсером). Используется сразу после публикации
   * свободного решения, чтобы фронт показал созданный вопрос немедленно.
   */
  public async getAgendaItemByHash(hash: string): Promise<AgendaWithDocumentsDTO | null> {
    const item = await this.agendaInteractor.getAgendaItemByHash(config.coopname, hash);
    if (!item) return null;

    const boards = await this.sovietBlockchainPort.getBoards(config.coopname);
    const councilMembersCount = boards.find((b) => b.type === 'soviet')?.members.length ?? 0;

    const usernameCertificate = await this.userCertificateDomainPort.getCertificateByUsername(item.table.username);

    // Только что созданный вопрос ещё без голосов — сертификаты голосовавших пусты.
    return new AgendaWithDocumentsDTO(item, usernameCertificate, [], [], councilMembersCount);
  }
}
