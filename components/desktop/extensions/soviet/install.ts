import './i18n';
import { markRaw } from 'vue';
import { SovietContract } from 'cooptypes';
import { refreshMenuBadges, registerMenuBadge } from 'src/shared/lib/menuBadges';
import { liveTable, registerLiveReload } from 'src/shared/lib/realtime';
import { useSystemStore } from 'src/entities/System/model';
import { useSessionStore } from 'src/entities/Session';
import { api as agendaApi } from 'src/entities/Agenda';
import { ListOfAgendaQuestions } from 'src/pages/Cooperative/ListOfAgenda';
import { AgendaQuestionPage } from 'src/pages/Cooperative/AgendaQuestion';
import { AGENDA_QUESTION_ROUTE } from 'src/widgets/Questions';
import { ListOfParticipantsPage } from 'src/pages/Cooperative/ListOfParticipants';
import { ParticipantDetailsPage } from 'src/pages/Cooperative/ParticipantDetails';
// Страница «Персонал» (назначение ролей, Story 6.11) временно снята со стола
// совета: управление наборами возможностей не доведено до конца, а
// полурабочий экран раздачи прав опаснее его отсутствия. Возвращается
// вместе с доделанной фичей — снять комментарии здесь и у маршрута ниже.
// import { PersonnelPage } from 'src/pages/Cooperative/Personnel';
import { ListOfDocumentsPage } from 'src/pages/Cooperative/ListOfDocuments';
import { DocumentDetailsPage } from 'src/pages/Cooperative/DocumentDetails';
import { DocumentTemplatesPage } from 'src/pages/Cooperative/DocumentTemplates';
import { DocumentVerifierPage } from 'src/pages/Cooperative/DocumentVerifier';
import { PowersOfAttorneyPage } from 'src/pages/Cooperative/PowersOfAttorney';
import { ListOfMeetsPage } from 'src/pages/Cooperative/ListOfMeets';
import { MeetDetailsPage } from 'src/pages/Cooperative/MeetDetails';
import { UnionPageListOfCooperatives } from 'src/pages/Union/ListOfCooperatives';
import { ExpenseCounterpartiesPage, ExpensesRegistryPage } from 'app/extensions/expenses/pages';
import { UnionPageCooperativeDetail } from 'src/pages/Union/CooperativeDetail';
import type { IWorkspaceConfig } from 'src/shared/lib/types/workspace';
import { t, t as i18nT } from './i18n';

export default async function (): Promise<IWorkspaceConfig[]> {
  // Число на пункте «Повестка»: вопросы, по которым член совета ещё не голосовал.
  // Меняется по таблице решений — голос, принятие, снятие вопроса.
  registerMenuBadge('agenda', async () => {
    try {
      const { info } = useSystemStore();
      const me = useSessionStore().username;
      const agenda = await agendaApi.loadAgenda({ coopname: info.coopname });
      return agenda.filter((a) => !a.table.votes_for.includes(me) && !a.table.votes_against.includes(me)).length;
    } catch {
      // Повестку читает совет — остальным число не показывается.
      return 0;
    }
  });
  registerLiveReload([liveTable(SovietContract, SovietContract.Tables.Decisions)], () => refreshMenuBadges(['agenda']));

  return [{
    workspace: 'soviet',
    extension_name: 'soviet',
    title: t('soviet.install.title'),
    icon: 'fa-solid fa-gavel',
    defaultRoute: 'agenda', // Маршрут по умолчанию для рабочего стола совета
    routes: [
      {
        meta: {
          title: t('soviet.install.title'),
          icon: 'fa-regular fa-circle',
          requires: 'Agenda:read',
        },
        path: '/:coopname/soviet',
        name: 'soviet',
        children: [
          {
            path: 'agenda',
            name: 'agenda',
            component: markRaw(ListOfAgendaQuestions),
            meta: {
              title: t('soviet.install.agendaTitle'),
              icon: 'fa-solid fa-check-to-slot',
              requires: 'Agenda:read',
              // С вопроса повестки пайщик возвращается к тому же месту списка.
              keepAlive: true,
            },
          },
          {
            // Страница вопроса повестки: сюда ведут «Открыть страницу» из панели
            // вопроса и оповещение членам совета. Подсветку раздела в меню держит menuKey.
            path: 'agenda/:id',
            name: AGENDA_QUESTION_ROUTE,
            component: markRaw(AgendaQuestionPage),
            meta: {
              title: t('soviet.install.agendaQuestionTitle'),
              requires: 'Agenda:read',
              hidden: true,
              menuKey: 'agenda',
            },
          },
          {
            path: 'participants',
            name: 'participants',
            component: markRaw(ListOfParticipantsPage),
            meta: {
              title: t('soviet.install.participantsRegistryTitle'),
              icon: 'fa-solid fa-users',
              requires: 'Participant:read:all',
              // Со страницы пайщика — к той же странице реестра и отбору.
              keepAlive: true,
            },
          },
          {
            // Страница пайщика: сюда ведут «Открыть страницу» из правой панели
            // реестра и находка из единого поиска. Живёт рядом с реестром, а не
            // внутри него, — подсветку раздела в меню держит menuKey.
            path: 'participants/:username',
            name: 'participant-details',
            component: markRaw(ParticipantDetailsPage),
            meta: {
              title: t('soviet.install.participantTitle'),
              requires: 'Participant:read:all',
              hidden: true,
              menuKey: 'participants',
            },
          },
          // Временно скрыто — см. комментарий у импорта PersonnelPage.
          // {
          //   path: 'personnel',
          //   name: 'personnel',
          //   component: markRaw(PersonnelPage),
          //   meta: {
          //     title: 'Персонал',
          //     icon: 'fa-solid fa-user-shield',
          //     requires: 'Personnel:read',
          //   },
          // },
          {
            path: 'documents',
            name: 'documents',
            component: markRaw(ListOfDocumentsPage),
            meta: {
              title: t('soviet.install.documentsRegistryTitle'),
              icon: 'fa-solid fa-file-invoice',
              requires: 'Document:read:all',
            },
            children: [
              {
                // Вкладка реестра: доверенности кооператива — номер, срок, состояние
                // (решение владельца 18.11.2026). Учёт ведёт расширение участков.
                path: 'powers-of-attorney',
                name: 'document-powers-of-attorney',
                component: markRaw(PowersOfAttorneyPage),
                meta: {
                  title: t('soviet.install.powersOfAttorneyTitle'),
                  requires: 'PowerOfAttorney:read:all',
                  hidden: true,
                },
              },
              {
                // Вкладка реестра: шаблоны документов кооператива, их редакции и
                // утверждение советом (фабрика утверждений документов). Стоит
                // раньше `:hash`, иначе слово «templates» примется за хэш.
                path: 'templates',
                name: 'document-templates',
                component: markRaw(DocumentTemplatesPage),
                meta: {
                  title: t('soviet.install.documentTemplatesTitle'),
                  requires: 'DocumentTemplate:read',
                  hidden: true,
                },
              },
              {
                // Вкладка реестра: локальный верификатор документов кооператива (35E-1).
                // Стоит раньше `:hash`, иначе слово «verifier» примется за хэш документа.
                path: 'verifier',
                name: 'document-verifier',
                component: markRaw(DocumentVerifierPage),
                meta: {
                  title: t('soviet.install.documentVerifierTitle'),
                  requires: 'Document:verify',
                  hidden: true,
                },
              },
              {
                // Отдельная страница документа (deep-link из поиска и реестра).
                path: ':hash',
                name: 'document-details',
                component: markRaw(DocumentDetailsPage),
                meta: {
                  title: t('soviet.install.documentTitle'),
                  requires: 'Document:read:all',
                  hidden: true,
                },
              },
            ],
          },
          // Реестр платежей перенесён на стол кассира (`cashier-payments`), совет
          // читает его там; на столе совета страницы нет (решение владельца 01.11.2026).
          {
            // Реестр расходов кооператива: единая таблица всех расходов по всем
            // пулам-кошелькам (без фильтра по кошельку — колонка «Кошелёк (пул)»
            // показывает источник списания). Совет наблюдает; клик по строке
            // открывает деталь расхода (generic `expenses-detail`). Фильтр по
            // конкретному пулу — на странице расходов программы (capital).
            path: 'expenses',
            name: 'soviet-expenses-registry',
            component: markRaw(ExpensesRegistryPage),
            meta: {
              title: t('soviet.install.expensesRegistryTitle'),
              icon: 'receipt_long',
              requires: 'Expense:read:all',
            },
          },
          {
            // Реестр контрагентов (99D-35): организации и ИП, которым кооператив
            // платит по реквизитам. Совет ведёт всех, участки видят и выбирают их
            // в плановых расходах. Право страницы — то же, что у реестра расходов.
            path: 'counterparties',
            name: 'soviet-expense-counterparties',
            component: markRaw(ExpenseCounterpartiesPage),
            meta: {
              title: t('soviet.install.counterpartiesTitle'),
              icon: 'business',
              requires: 'Expense:read:all',
            },
          },
          {
            path: 'meets',
            name: 'meets',
            component: markRaw(ListOfMeetsPage),
            meta: {
              title: t('soviet.install.meetsRegistryTitle'),
              icon: 'fa-solid fa-users-between-lines',
              requires: 'Meet:create',
            },
            children: [
              {
                path: ':hash',
                name: 'meet-details',
                component: markRaw(MeetDetailsPage),
              },
            ],
          },
          {
            path: 'union/cooperatives',
            name: 'union-cooperatives',
            component: markRaw(UnionPageListOfCooperatives),
            meta: {
              title: t('soviet.install.cooperativesRegistryTitle'),
              icon: 'fa-solid fa-handshake',
              requires: 'Union:read',
              conditions: 'isOperator === true',
              requiresAuth: true,
            },
          },
          {
            // Карточка кооператива: сюда ведёт строка реестра. В меню её нет,
            // подсветку раздела «Реестр кооперативов» держит menuKey.
            path: 'union/cooperatives/:detailCoopname',
            name: 'union-cooperative-detail',
            component: markRaw(UnionPageCooperativeDetail),
            meta: {
              title: i18nT('soviet.install.cooperativeDetailTitle'),
              requires: 'Union:read',
              conditions: 'isOperator === true',
              requiresAuth: true,
              hidden: true,
              menuKey: 'union-cooperatives',
            },
          },
        ],
      },
    ],
  }];
}
