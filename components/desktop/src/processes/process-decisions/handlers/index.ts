import { Registry, decisionTypesRegistry } from '@coopenomics/docs-templates';
import { Mutations } from '@coopenomics/sdk';
import { client } from 'src/shared/api/client';
import { decisionFactory, type IGenerateDecisionData } from 'src/shared/lib/decision-factory';
import { DigitalDocument, type IGeneratedDocument } from 'src/shared/lib/document';
import { useSystemStore } from 'src/entities/System/model';
import { useSessionStore } from 'src/entities/Session';
import { proposalHeaderOf } from 'src/shared/lib/expenses';
import { ExpenseProposalDecisionInfo } from 'src/shared/ui/domain/ExpenseProposalDecisionInfo';
import { useGenerateFreeDecision } from 'src/features/FreeDecision/GenerateDecision';
import {
  ParticipantIntakeInfo,
  useGenerateParticipantApplicationDecision,
} from 'src/features/Decision/ParticipantApplication';
import { useGenerateSovietDecisionOnAnnualMeet } from 'src/features/Meet/GenerateSovietDecision/model';
import { useGenerateReturnByMoneyDecision } from 'src/features/Wallet/GenerateReturnByMoneyDecision';
import { useGenerateEstablishmentDecision } from 'src/features/Branch/GenerateEstablishmentDecision';
import { useGenerateMembershipExitDecision } from 'src/features/Membership/GenerateMembershipExitDecision';
import { t } from 'src/shared/i18n';
import { InvestPropertyDecisionInfo } from 'src/widgets/Marketplace/InvestPropertyDecisionInfo';
import { BranchAidDecisionInfo } from 'src/widgets/Marketplace/BranchAidDecisionInfo';
import { RidDecisionInfo } from 'src/widgets/Edubridge/RidDecisionInfo';
import { ProcessDecisionInfo } from 'src/widgets/Questions/ui/ProcessDecisionInfo';

/** Поля метаданных заявления, которые фабрика документов проставляет сама. */
const META_SERVICE_KEYS = new Set([
  'title', 'registry_id', 'lang', 'generator', 'version', 'coopname', 'username', 'created_at', 'block_num', 'timezone', 'links',
  // Версия сборщика принадлежит виду документа: заявление 1120 собрано
  // сборщиком 1.1, а у протокола 1121 есть только 1.0. Перенесённая в данные
  // протокола, она заставляла фабрику искать сборщик 1.1 у протокола
  // (UnknownBuilderVersionError), и протокол не собирался — так робот совета
  // застревал на Blackbox 13.11.2026, список полей у него тот же. Версию
  // протокола выбирает фабрика сама.
  'builder',
]);

/**
 * Протокол решения из реестра типов решений, собранный из заявления: номер
 * шаблона протокола — из реестра, прикладные поля — из метаданных
 * подписанного заявления, автор и номер — из самого решения. Тот же способ,
 * которым протокол собирает робот совета (`RobotDecisionService.protocolData`):
 * ручное утверждение и робот обязаны давать один и тот же документ.
 *
 * Работает для любого решения реестра, чьи поля протокола выводятся из
 * заявления, — так утверждаются выдача имущества пайщику (`mktissue`) и отмена
 * сделки по гарантийному возврату (`mktretrn`). Тип вне реестра не его забота.
 */
async function generateProtocolFromStatement(
  decisionType: string,
  { decision_id, username, row }: IGenerateDecisionData,
): Promise<IGeneratedDocument | null> {
  const typeInfo = decisionTypesRegistry[decisionType];
  if (!typeInfo) return null;

  const rawMeta = row.table?.statement?.meta;
  if (!rawMeta) {
    throw new Error(t('processDecisions.error.statementMetaMissing'));
  }
  const statementMeta = (typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta) as Record<string, unknown>;
  const business = Object.fromEntries(
    Object.entries(statementMeta).filter(([key]) => !META_SERVICE_KEYS.has(key)),
  );

  const { info } = useSystemStore();
  const hash = row.table?.hash ? String(row.table.hash) : '';
  const data: Record<string, unknown> = {
    ...business,
    registry_id: typeInfo.protocol_registry_id,
    coopname: info.coopname,
    username,
    lang: 'ru',
    decision_id,
    decision_hash: hash,
  };
  // Поля протокола, которых в заявлении нет буквально, но они выводятся из него
  // или из самого решения.
  if (Array.isArray(business.items) && data.items_count === undefined) data.items_count = business.items.length;
  if (data.receiver === undefined) data.receiver = username;
  if (data.meet_hash === undefined && hash) data.meet_hash = hash;

  return await new DigitalDocument().generate(data as never, { lang: 'ru' });
}

/**
 * Регистрация обработчиков базовых решений
 * Этот файл содержит регистрацию всех встроенных обработчиков решений
 */
export function registerBaseDecisionHandlers() {
  // Решение из реестра без собственного обработчика утверждается по заявлению.
  decisionFactory.registerFallback(generateProtocolFromStatement);

  // Обработчик для FreeDecision (свободное решение)
  decisionFactory.registerHandler('freedecision', {
    generateHandler: async ({ decision_id, username, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.freedecisionMetaMissing'));
      }

      const parsedDocumentMeta = JSON.parse(
        row.table.statement.meta,
      ) as Registry.FreeDecision.Action;

      if (!parsedDocumentMeta.project_id) {
        throw new Error(t('processDecisions.error.projectIdMissing'));
      }

      const { generateFreeDecision } = useGenerateFreeDecision();
      return await generateFreeDecision({
        username,
        decision_id,
        project_id: parsedDocumentMeta.project_id,
      });
    },
  });

  // Обработчик для BranchEstablishmentDecision (решение об учреждении кооперативного участка)
  decisionFactory.registerHandler('branchdec', {
    generateHandler: async ({ decision_id, username, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.branchdecMetaMissing'));
      }

      // в мете заявления (петиции 324) — реквизиты учреждаемого участка
      const parsedDocumentMeta = JSON.parse(
        row.table.statement.meta,
      ) as Registry.BranchEstablishmentPetition.Action;

      const { generateEstablishmentDecision } = useGenerateEstablishmentDecision();
      return await generateEstablishmentDecision({
        username,
        decision_id,
        branch_name: parsedDocumentMeta.branch_name ?? '',
        address: parsedDocumentMeta.address ?? '',
        // username избранного председателя участка из меты петиции (324); ФИО резолвит фабрика
        chairman: parsedDocumentMeta.chairman ?? '',
      });
    },
  });

  // Обработчик для DecisionOfParticipantApplication (решение о приеме участника)
  decisionFactory.registerHandler('joincoop', {
    generateHandler: async ({ decision_id, username }) => {
      const { generateParticipantApplicationDecision } =
        useGenerateParticipantApplicationDecision();
      return await generateParticipantApplicationDecision({
        username,
        decision_id,
      });
    },
    // Рядом с заявлением совет видит, что заявитель рассказал о себе в анкетах
    // вступления (сопроводительное письмо и т.п.).
    infoComponent: ParticipantIntakeInfo,
  });

  // Обработчик для AnnualGeneralMeetingSovietDecision (решение совета о годовом собрании)
  decisionFactory.registerHandler('creategm', {
    generateHandler: async ({ decision_id, username, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.creategmMetaMissing'));
      }

      if (!row.table?.hash) {
        throw new Error(t('processDecisions.error.creategmHashMissing'));
      }

      const { generateSovietDecisionOnAnnualMeet } =
        useGenerateSovietDecisionOnAnnualMeet();
      const parsedDocumentMeta = JSON.parse(
        row.table.statement.meta,
      ) as Registry.AnnualGeneralMeetingAgenda.Action;
      const is_repeated = parsedDocumentMeta.is_repeated || false;

      return await generateSovietDecisionOnAnnualMeet({
        username,
        decision_id,
        meet_hash: row.table.hash,
        is_repeated,
      });
    },
  });

  // Обработчик для ReturnByMoneyDecision (решение о возврате денег)
  decisionFactory.registerHandler('createwthd', {
    generateHandler: async ({ decision_id, username, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.createwthdMetaMissing'));
      }

      const { generateReturnByMoneyDecision } =
        useGenerateReturnByMoneyDecision();

      const parsedDocumentMeta = JSON.parse(
        row.table.statement.meta,
      ) as Registry.ReturnByMoney.Action;

      if (!parsedDocumentMeta.payment_hash || !parsedDocumentMeta.quantity || !parsedDocumentMeta.currency) {
        throw new Error(t('processDecisions.error.createwthdMetaInvalid'));
      }

      return await generateReturnByMoneyDecision({
        username,
        decision_id,
        payment_hash: parsedDocumentMeta.payment_hash,
        quantity: parsedDocumentMeta.quantity,
        currency: parsedDocumentMeta.currency,
      });
    },
  });

  // Обработчик для MarketplaceWriteoffProtocol (протокол совета о списании
  // скоропорта со складов кооперативных участков, ЦПП «Стол заказов»).
  // Документ-Решение совета (registry 1107) генерируется из метаданных
  // подписанного Заявления о списании (1108) + decision_id текущего решения.
  // Фабрика сама резолвит состав совета, голоса и реквизиты кооператива по
  // decision_id — клиенту достаточно проброса итоговых полей проекта.
  decisionFactory.registerHandler('mktwroff', {
    generateHandler: async ({ decision_id, username, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.mktwroffMetaMissing'));
      }

      const statementMeta = JSON.parse(
        row.table.statement.meta,
      ) as Registry.MarketplaceWriteoffStatement.Action;

      if (!statementMeta.proposal_hash || !Array.isArray(statementMeta.items)) {
        throw new Error(t('processDecisions.error.mktwroffMetaInvalid'));
      }

      const { info } = useSystemStore();

      const protocolAction: Registry.MarketplaceWriteoffProtocol.Action =
        {
          registry_id:
            Registry.MarketplaceWriteoffProtocol.registry_id,
          coopname: info.coopname,
          username,
          lang: 'ru',
          decision_id,
          proposal_hash: statementMeta.proposal_hash,
          cycle_started_at: statementMeta.cycle_started_at,
          total_amount: statementMeta.total_amount,
          items_count: statementMeta.items.length,
        };

      return await new DigitalDocument().generate(protocolAction, {
        lang: 'ru',
      });
    },
  });

  // Обработчик для MarketplaceInvestPropertyDecision (протокол совета о приёме
  // имущества паевым взносом в кооперативный участок, 1121). Протокол
  // собирается из заявления 1120, которое одобрил председатель участка, плюс
  // decision_id — так же, как его собирает робот совета. Карточка вопроса
  // показывает имущество, участок и одобрившего председателя без открытия
  // документа (слово владельца 08.11.2026).
  decisionFactory.registerHandler('mktiprop', {
    generateHandler: async ({ decision_id, username, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.mktipropMetaMissing'));
      }

      const statementMeta = JSON.parse(
        row.table.statement.meta,
      ) as Registry.MarketplaceInvestPropertyStatement.Action;

      if (!statementMeta.property_hash || !statementMeta.braname || !statementMeta.property_amount) {
        throw new Error(t('processDecisions.error.mktipropMetaInvalid'));
      }

      const { info } = useSystemStore();

      const protocolAction: Registry.MarketplaceInvestPropertyDecision.Action = {
        registry_id: Registry.MarketplaceInvestPropertyDecision.registry_id,
        coopname: info.coopname,
        username,
        lang: 'ru',
        decision_id,
        braname: statementMeta.braname,
        branch_name: statementMeta.branch_name,
        agreement_number: statementMeta.agreement_number,
        agreement_created_at: statementMeta.agreement_created_at,
        property_form: statementMeta.property_form,
        property_hash: statementMeta.property_hash,
        property_name: statementMeta.property_name,
        property_description: statementMeta.property_description,
        property_quantity: statementMeta.property_quantity,
        property_unit: statementMeta.property_unit,
        property_amount: statementMeta.property_amount,
      };

      return await new DigitalDocument().generate(protocolAction, {
        lang: 'ru',
      });
    },
    infoComponent: InvestPropertyDecisionInfo,
  });

  // Обработчик для BranchFinancialAidProtocol (протокол совета о выплате
  // материальной помощи доверенному кооперативного участка).
  // Документ-Решение совета (registry 1112) генерируется из метаданных
  // подписанного Заявления на выплату (1109) + decision_id текущего решения.
  // Получатель берётся из заявления: подписант заявления и есть тот, кому
  // выплачивают. Фабрика сама резолвит его ФИО, состав совета и голоса.
  decisionFactory.registerHandler('brnaid', {
    generateHandler: async ({ decision_id, username, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.brnaidMetaMissing'));
      }

      const statementMeta = JSON.parse(
        row.table.statement.meta,
      ) as Registry.BranchFinancialAidStatement.Action;

      if (
        !statementMeta.aid_hash ||
        !statementMeta.braname ||
        !statementMeta.amount ||
        !statementMeta.username
      ) {
        throw new Error(t('processDecisions.error.brnaidMetaInvalid'));
      }

      const { info } = useSystemStore();

      const protocolAction: Registry.BranchFinancialAidProtocol.Action =
        {
          registry_id:
            Registry.BranchFinancialAidProtocol.registry_id,
          coopname: info.coopname,
          username,
          lang: 'ru',
          decision_id,
          aid_hash: statementMeta.aid_hash,
          receiver: statementMeta.username,
          braname: statementMeta.braname,
          amount: statementMeta.amount,
        };

      return await new DigitalDocument().generate(protocolAction, {
        lang: 'ru',
      });
    },
    // Основание, участок, получатель и сумма — в карточке вопроса (слово владельца 08.11.2026).
    infoComponent: BranchAidDecisionInfo,
  });

  // Обработчики решений совета по заявлениям ЦПП «Образование» (487-44).
  decisionFactory.registerHandler('eduacptrid', {
    generateHandler: async ({ decision_id, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.eduacptridMetaMissing'));
      }
      const statementMeta = JSON.parse(
        row.table.statement.meta,
      ) as Registry.EducationRidStatement.Action;
      if (!statementMeta.rid_hash || !statementMeta.amount) {
        throw new Error(t('processDecisions.error.eduacptridMetaInvalid'));
      }
      const { info } = useSystemStore();
      const protocolAction: Registry.EducationRidDecision.Action = {
        registry_id: Registry.EducationRidDecision.registry_id,
        coopname: info.coopname,
        username: String(row.table.username),
        lang: 'ru',
        decision_id,
        rid_hash: statementMeta.rid_hash,
        amount: statementMeta.amount,
        rid_type: statementMeta.rid_type,
      };
      return await new DigitalDocument().generate(protocolAction, {
        lang: 'ru',
      });
    },
    infoComponent: RidDecisionInfo,
  });

  decisionFactory.registerHandler('eduguarantee', {
    generateHandler: async ({ decision_id, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.eduguaranteeMetaMissing'));
      }
      const statementMeta = JSON.parse(
        row.table.statement.meta,
      ) as Registry.EducationGuaranteeStatement.Action;
      if (!statementMeta.claim_hash || !statementMeta.amount) {
        throw new Error(t('processDecisions.error.eduguaranteeMetaInvalid'));
      }
      const { info } = useSystemStore();
      const protocolAction: Registry.EducationGuaranteeDecision.Action = {
        registry_id: Registry.EducationGuaranteeDecision.registry_id,
        coopname: info.coopname,
        username: String(row.table.username),
        lang: 'ru',
        decision_id,
        claim_hash: statementMeta.claim_hash,
        course_title: statementMeta.course_title,
        amount: statementMeta.amount,
      };
      return await new DigitalDocument().generate(protocolAction, {
        lang: 'ru',
      });
    },
  });

  // Обработчики решений совета по заявлениям ЦПП «Благорост» и шасси расходов (487-45).
  decisionFactory.registerHandler('createpgprp', {
    generateHandler: async ({ decision_id, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.createpgprpMetaMissing'));
      }
      const meta = JSON.parse(row.table.statement.meta) as Registry.CapitalizationPropertyInvestStatement.Action;
      const protocolAction: Registry.CapitalizationPropertyInvestDecision.Action = {
        registry_id: Registry.CapitalizationPropertyInvestDecision.registry_id,
        coopname: meta.coopname,
        username: meta.username,
        lang: 'ru',
        decision_id,
        property_hash: meta.property_hash,
        property_form: meta.property_form,
        property_name: meta.property_name,
        property_description: meta.property_description,
        property_quantity: meta.property_quantity,
        property_unit: meta.property_unit,
        property_amount: meta.property_amount,
      };
      return await new DigitalDocument().generate(protocolAction, { lang: 'ru' });
    },
    infoComponent: ProcessDecisionInfo,
    titleDetail: (agenda) => {
      try {
        const meta = JSON.parse(agenda.table?.statement?.meta || '{}') as Partial<Registry.CapitalizationPropertyInvestStatement.Action>;
        return meta.property_name || null;
      } catch {
        return null;
      }
    },
  });

  decisionFactory.registerHandler('createresult', {
    generateHandler: async ({ decision_id, username, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.createresultMetaMissing'));
      }
      const meta = JSON.parse(row.table.statement.meta) as Partial<Registry.ResultContributionStatement.Action> & {
        result_hash: string;
      };
      const { info } = useSystemStore();
      const protocolAction: Registry.ResultContributionDecision.Action = {
        registry_id: Registry.ResultContributionDecision.registry_id,
        coopname: info.coopname,
        username,
        lang: 'ru',
        decision_id,
        result_hash: meta.result_hash,
        project_name: meta.project_name ?? '',
        component_name: meta.component_name ?? '',
        percent_of_result: meta.percent_of_result ?? '',
        total_amount: meta.total_amount ?? '',
      };
      return await new DigitalDocument().generate(protocolAction, { lang: 'ru' });
    },
    infoComponent: ProcessDecisionInfo,
    titleDetail: (agenda) => {
      try {
        const meta = JSON.parse(agenda.table?.statement?.meta || '{}') as Partial<Registry.ResultContributionStatement.Action>;
        return [meta.project_name, meta.component_name].filter(Boolean).join(' · ') || null;
      } catch {
        return null;
      }
    },
  });

  decisionFactory.registerHandler('createexp', {
    generateHandler: async ({ decision_id, row }) => {
      if (!row.table?.statement?.meta) {
        throw new Error(t('processDecisions.error.createexpMetaMissing'));
      }
      const parsedDocumentMeta = JSON.parse(
        row.table.statement.meta,
      ) as Registry.ExpenseProposalStatement.Action;
      if (!parsedDocumentMeta.proposal_hash || !parsedDocumentMeta.items?.length) {
        throw new Error(t('processDecisions.error.createexpMetaInvalid'));
      }
      const { info } = useSystemStore();
      const session = useSessionStore();
      const generated = await client.Mutation(
        Mutations.Expense.GenerateExpenseProposalDecisionDocument.mutation,
        {
          variables: {
            data: {
              coopname: info.coopname,
              username: session.username,
              proposal_hash: parsedDocumentMeta.proposal_hash,
              decision_id,
              proposal: parsedDocumentMeta.proposal,
              items: parsedDocumentMeta.items,
              resolution: { kind: 'approve' },
            } as any,
          },
        },
      );
      return (generated as any).generateExpenseProposalDecisionDocument;
    },
    infoComponent: ExpenseProposalDecisionInfo,
    titleDetail: (agenda) => proposalHeaderOf(agenda.table?.statement?.meta)?.description,
  });

  // Обработчик для DecisionOfParticipantExit (решение о выходе пайщика)
  decisionFactory.registerHandler('leavecoop', {
    generateHandler: async ({ decision_id, username }) => {
      const { generateMembershipExitDecision } =
        useGenerateMembershipExitDecision();
      return await generateMembershipExitDecision({
        username,
        decision_id,
      });
    },
  });
}
