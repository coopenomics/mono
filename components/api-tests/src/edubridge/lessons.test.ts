/**
 * Занятия и взносы преподавателя результатами снаружи
 * (test-registry/edubridge.teacher.yaml).
 *
 * Преподаватель отчитывается о занятии материалами. Взнос считает контракт:
 * ставка преподавателя за занятие по каждой подписке с оплаченным
 * доступом на дату занятия. Занятия группы идут по порядку: следующее
 * отчитывается после передачи материалов предыдущего на ответственное
 * хранение. Материалы хранятся гарантийный срок курса, по его истечении
 * заявление уходит совету. Совет принял решение — преподаватель подписывает
 * акт, председатель ставит вторую подпись в запросах одобрений, и результат
 * зачисляется паевым взносом по программе.
 *
 * Два курса идут третий день: у первого гарантийного срока нет — заявление
 * уходит совету сразу; у второго срок идёт — заявление держится.
 */
import crypto from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Who } from '../core'
import { CHAIRMAN, COOP, COUNCIL, amount, caseName, expectCode, freshMember, gqlGateway as gql, gqlGatewayError as gqlError, login, signDocument, tokenOf, waitFor } from '../core'
import { exitReturnPreview } from '../membership/exit-documents.helpers'
import { addSbpMethod } from '../payments/payments.helpers'
import {
  ALL_CONTRIBUTIONS,
  CLOSE_CONTRIBUTION,
  MY_ENROLLMENTS,
  REFUND_PREVIEW,
  REWORK_CONTRIBUTION,
  CLOSE_ASSIGNMENT,
  CREATE_ASSIGNMENT,
  CREATE_COURSE,
  HOLD_CONTRIBUTION,
  MY_CONTRIBUTIONS,
  MY_LESSONS,
  NO_RIGHTS,
  REPORT_LESSON,
  RID_ACT,
  RID_STATEMENT,
  RID_STORAGE_ACT,
  SETTLEMENT,
  SET_COURSE_STATUS,
  SUBMIT_CONTRIBUTION,
  addLearner,
  agendaWith,
  approveAct,
  contributionOf,
  councilDeclinesRid,
  councilGrantsRid,
  courseInput,
  createSection,
  dayFromNow,
  guaranteeFor,
  educationOff,
  educationOn,
  fundShare,
  holdMaterials,
  onboardTeacher,
  pendingActApproval,
  reopenEnrollment,
  reportLesson,
  planLesson,
  groupOfAssignment,
  CANCEL_LESSON,
  MOVE_LESSON,
  signOffer,
  signTransferAct,
  submitStatement,
  subscribe,
} from './edubridge.helpers'

const WITHDRAW_STATEMENT = 'mutation($d:EdubridgeShareWithdrawStatementInput!){ edubridgeShareWithdrawStatement(data:$d){ full_title html hash meta binary } }'
const REQUEST_RETURN = 'mutation($d:EdubridgeRequestShareReturnInput!){ edubridgeRequestShareReturn(data:$d){ accepted_total program_share available last_accepted_at } }'
const RETURN_STATEMENT = 'mutation($d:ReturnByMoneyGenerateDocumentInput!){ generateReturnByMoneyStatementDocument(data:$d){ full_title html hash meta binary } }'

/** Ставка преподавателя: час занятия одного обучающегося стоит столько. */
const RATE = '900.0000 RUB'
/** Взнос преподавателя за часовое занятие: в группе один обучающийся. */
const LESSON_COST = 900
const DAY_MS = 24 * 60 * 60 * 1000

describe('Образование: занятия и взносы преподавателя результатами', () => {
  let chairman = ''
  let section = ''
  let teacher: Who
  let token = ''
  /** Курс без гарантийного срока: заявление уходит совету сразу. */
  let now: any
  let nowAssignment: any
  /** Ученик обоих курсов: по его подписке сверяется, что отказ совета расчёт занятия не меняет. */
  let learnerToken = ''
  /** Курс с идущим гарантийным сроком: заявление держится. */
  let held: any
  let heldInput: Record<string, unknown>
  let heldAssignment: any

  const admit = async (courseId: string, who: Who = teacher) =>
    (await gql<any>(chairman, CREATE_ASSIGNMENT, {
      d: { teacher_username: who.account, course_id: courseId, period_from: dayFromNow(-10), period_to: dayFromNow(120) },
    })).edubridgeCreateAssignment
  const mine = (id: string) => contributionOf(token, id)

  beforeAll(async () => {
    await educationOn()
    chairman = await tokenOf(CHAIRMAN)
    section = await createSection(chairman)

    // Гарантийный срок идёт весь прогон: число дней подобрано под длину суток стенда.
    const running = guaranteeFor(3 * 3600)
    heldInput = courseInput(section, { starts_at: running.starts_at, guarantee_days: running.guarantee_days })
    const created = (await gql<any>(chairman, CREATE_COURSE, { d: heldInput })).edubridgeCreateCourse
    await reopenEnrollment(chairman, created.id)
    held = (await gql<any>(chairman, SET_COURSE_STATUS, { d: { id: created.id, status: 'PUBLISHED' } })).edubridgeSetCourseStatus
    const nowCreated = (await gql<any>(chairman, CREATE_COURSE, { d: courseInput(section, { starts_at: dayFromNow(-3), guarantee_days: 0 }) })).edubridgeCreateCourse
    await reopenEnrollment(chairman, nowCreated.id)
    now = (await gql<any>(chairman, SET_COURSE_STATUS, { d: { id: nowCreated.id, status: 'PUBLISHED' } })).edubridgeSetCourseStatus

    teacher = freshMember({ prefix: 'eduk' })
    token = await login(teacher)
    await onboardTeacher(teacher, token, RATE)
    nowAssignment = await admit(now.id)
    heldAssignment = await admit(held.id)

    // Занятия оплачены учеником до отчётов: расчёт занятия контракт ведёт по
    // подпискам, оплаченным на дату занятия. Месяц — восемь часовых занятий.
    const learner = freshMember({ prefix: 'edun' })
    learnerToken = await login(learner)
    await signOffer(learner, learnerToken, 'PARENT')
    const self = await addLearner(learnerToken, 'Ученик двух курсов', true)
    await fundShare(learner, learnerToken, amount(now.fee_month) * 3)
    await subscribe(learner, learnerToken, self.id, now.id)
    await subscribe(learner, learnerToken, self.id, held.id)
  }, 900_000)

  afterAll(async () => {
    await educationOff()
  })

  describe('курс без гарантийного срока: от отчёта до паевого взноса', () => {
    let first: any
    let second: any

    it(caseName('edu.teach.happy.07', 'отчёт о занятии: взнос равен часам занятия по ставке преподавателя за каждого обучающегося'), async () => {
      const r = await reportLesson(token, nowAssignment.id, 1)
      expect(r.lesson).toMatchObject({ course_id: now.id, course_title: now.title, lesson_number: 1, duration_minutes: 60, topic: 'Тема занятия 1', materials: ['https://example.org/lesson-1'] })
      first = r.contribution
      expect(first).toMatchObject({ teacher_username: teacher.account, assignment_id: nowAssignment.id, status: 'DRAFT', rid_type: 'LESSON_RECORDING', links: ['https://example.org/lesson-1'] })
      // Сумму посчитал контракт: ставка преподавателя за час на одного обучающегося с оплаченным доступом.
      expect(amount(first.amount)).toBe(LESSON_COST)
      expect(((await gql<any>(token, MY_LESSONS)).edubridgeMyLessons as any[]).map(l => l.id)).toContain(r.lesson.id)
    })

    it(caseName('edu.teach.break.04', 'повторный отчёт по занятию, отчёт по отменённому и по неизвестному занятию отклоняются'), async () => {
      const { group } = await groupOfAssignment(token, nowAssignment.id)
      // Календарь заводит занятия группы заранее: отчитанное — то, что проведено.
      const mine = ((await gql<any>(token, MY_LESSONS)).edubridgeMyLessons as any[]).filter(l => l.course_id === now.id && l.status === 'HELD')
      const report = (lessonId: string) => gqlError(token, REPORT_LESSON, { d: { lesson_id: lessonId, materials: ['https://example.org/x'] } })
      expectCode(await report(mine[0].id), 'EDUBRIDGE_LESSON_REPORT_ALREADY_SUBMITTED')
      // Отменённое администратором занятие освобождает номер: отчёта по нему нет.
      const spare = await planLesson(group.id, { assignment_id: nowAssignment.id })
      const cancelled = (await gql<any>(chairman, CANCEL_LESSON, { id: spare.id })).edubridgeCancelLesson
      expect(cancelled.status).toBe('CANCELLED')
      expectCode(await report(spare.id), 'EDUBRIDGE_LESSON_CANCELLED')
      expectCode(await report('00000000-0000-4000-8000-000000000000'), 'EDUBRIDGE_LESSON_NOT_FOUND')
      expect(((await gql<any>(token, MY_LESSONS)).edubridgeMyLessons as any[]).filter(l => l.course_id === now.id && l.status === 'HELD')).toHaveLength(1)
    })

    it(caseName('edu.teach.break.07', 'отчёт до конца занятия отклоняется; проведённое занятие не переносится и не отменяется'), async () => {
      const { group } = await groupOfAssignment(token, nowAssignment.id)
      const ahead = await planLesson(group.id, { assignment_id: nowAssignment.id, held_at: new Date(Date.now() + DAY_MS).toISOString() })
      expect(ahead.status).toBe('PLANNED')
      expectCode(await gqlError(token, REPORT_LESSON, { d: { lesson_id: ahead.id, materials: ['https://example.org/x'] } }), 'EDUBRIDGE_LESSON_REPORT_TOO_EARLY')
      await gql(chairman, CANCEL_LESSON, { id: ahead.id })
      const held = ((await gql<any>(token, MY_LESSONS)).edubridgeMyLessons as any[]).find(l => l.course_id === now.id && l.status === 'HELD')
      expectCode(await gqlError(chairman, MOVE_LESSON, { d: { lesson_id: held.id, held_at: new Date().toISOString() } }), 'EDUBRIDGE_LESSON_NOT_PLANNED')
      expectCode(await gqlError(chairman, CANCEL_LESSON, { id: held.id }), 'EDUBRIDGE_LESSON_NOT_PLANNED')
    })

    it(caseName('edu.teach.happy.09', 'акт передачи материалов на ответственное хранение называет курс, занятие и материалы'), async () => {
      const act = (await gql<any>(token, RID_STORAGE_ACT, { id: first.id })).edubridgeRidStorageAct
      expect(act.html).toContain(now.title)
      expect(act.html).toContain('Тема занятия 1')
      expect(act.html).toContain('https://example.org/lesson-1')
      expect(act.html).not.toMatch(/undefined|\[object Object\]/)
      // Чужой преподаватель и председатель акт за преподавателя не формируют.
      expect(await gqlError(chairman, RID_STORAGE_ACT, { id: first.id })).not.toBeNull()
    })

    it(caseName('edu.teach.break.05', 'заявление по материалам, не принятым на хранение, и повторная передача тех же материалов отклоняются'), async () => {
      const statement = (await gql<any>(token, RID_STATEMENT, { id: first.id })).edubridgeRidStatement
      const document = await signDocument(teacher.wif, statement, teacher.account, 1)
      expectCode(await gqlError(token, SUBMIT_CONTRIBUTION, { d: { contribution_id: first.id, document } }), 'EDUBRIDGE_CONTRIBUTION_NOT_HELD')

      const kept = await holdMaterials(teacher, token, first.id)
      expect(kept.status).toBe('HELD')
      expectCode(await gqlError(token, RID_STORAGE_ACT, { id: first.id }), 'EDUBRIDGE_CONTRIBUTION_ALREADY_HELD')
      const again = await signDocument(teacher.wif, statement, teacher.account, 1)
      expectCode(await gqlError(token, HOLD_CONTRIBUTION, { d: { contribution_id: first.id, document: again } }), 'EDUBRIDGE_CONTRIBUTION_ALREADY_HELD')
    })

    it(caseName('edu.teach.happy.08', 'материалы приняты на ответственное хранение: взнос «на хранении», акт сохранён, срок хранения назван'), async () => {
      const kept = await mine(first.id)
      expect(kept.status).toBe('HELD')
      expect(kept.storage_act_hash, 'акт хранения сохранён').toMatch(/^[0-9a-f]{64}$/)
      expect(kept.hold_until, 'срок хранения назван').toBeTruthy()
      expect(kept.statement_hash).toBeNull()

      // Расчёт первого занятия завершён — открывается следующее. Занятие всегда длиной по курсу.
      const next = await reportLesson(token, nowAssignment.id, 2)
      second = next.contribution
      expect(next.lesson.duration_minutes).toBe(60)
      expect(amount(second.amount)).toBe(LESSON_COST)
    })

    it(caseName('edu.teach.happy.01', 'подача взноса: заявление уходит совету, вопрос появляется в повестке'), async () => {
      const submitted = await submitStatement(teacher, token, first.id)
      expect(submitted.status).toBe('SUBMITTED')
      expect(submitted.statement_hash).toMatch(/^[0-9a-f]{64}$/)
      const agenda = await agendaWith(first.rid_hash)
      expect(agenda.id).toBeGreaterThan(0)
      // Второй раз заявление по тому же взносу не подаётся.
      const statement = (await gql<any>(token, RID_STATEMENT, { id: first.id })).edubridgeRidStatement
      const document = await signDocument(teacher.wif, statement, teacher.account, 1)
      expectCode(await gqlError(token, SUBMIT_CONTRIBUTION, { d: { contribution_id: first.id, document } }), 'EDUBRIDGE_CONTRIBUTION_ALREADY_SUBMITTED')
    })

    it(caseName('edu.teach.side.10', 'курс без гарантийного срока: срок хранения уже истёк, заявление уходит совету сразу'), async () => {
      const kept = await holdMaterials(teacher, token, second.id)
      expect(Date.parse(kept.hold_until), 'срок хранения уже в прошлом').toBeLessThan(Date.now())
      const submitted = await submitStatement(teacher, token, second.id)
      expect(submitted.status).toBe('SUBMITTED')
      expect((await agendaWith(second.rid_hash)).id).toBeGreaterThan(0)
    })

    it(caseName('edu.teach.happy.02', 'совет принял решение — преподаватель подписывает акт; до решения акт недоступен'), async () => {
      expectCode(await gqlError(token, RID_ACT, { id: second.id }), 'EDUBRIDGE_ACT_BEFORE_COUNCIL_DECISION')
      expect(await pendingActApproval(teacher.account), 'до подписи преподавателя председателю одобрять нечего').toBeUndefined()

      await councilGrantsRid(await agendaWith(first.rid_hash), first)
      const approved = await waitFor(async () => {
        const c = await mine(first.id)
        return c?.status === 'COUNCIL_APPROVED' ? c : null
      }, { timeoutMs: 120_000, intervalMs: 1_500, label: 'решение совета по взносу дошло до расширения' })
      expect(approved.council_decision_id, 'номер решения совета').toBeTruthy()
      expect(approved.decided_at).toBeTruthy()
      // Чужое решение взнос не трогает.
      expect((await mine(second.id)).status).toBe('SUBMITTED')

      const signed = await signTransferAct(teacher, token, first.id)
      expect(signed.status).toBe('ACT_SIGNED')
      expect(signed.act_hash).toMatch(/^[0-9a-f]{64}$/)
    }, 480_000)

    it(caseName('edu.teach.side.01', 'акт двухподписный: председатель ставит вторую подпись на том же документе в запросах одобрений — результат принят'), async () => {
      const signedByTeacher = await mine(first.id)
      const approval = await waitFor(() => pendingActApproval(teacher.account),
        { timeoutMs: 120_000, intervalMs: 1_500, label: 'акт преподавателя появился в запросах одобрений председателя' })
      expect(String(approval.document.document.hash).toLowerCase(), 'тот же акт, что подписал преподаватель').toBe(signedByTeacher.act_hash)
      expect(approval.document.document.signatures.map((s: any) => s.signer)).toEqual([teacher.account])

      await approveAct(approval)
      const accepted = await waitFor(async () => {
        const c = await mine(first.id)
        return c?.status === 'ACCEPTED' ? c : null
      }, { timeoutMs: 120_000, intervalMs: 1_500, label: 'результат принят после второй подписи председателя' })
      expect(accepted.decision_hash, 'протокол совета опубликован').toMatch(/^[0-9a-f]{64}$/)
      expect(accepted.act_hash).toBe(signedByTeacher.act_hash)
      expect(await pendingActApproval(teacher.account), 'запрос одобрения закрыт').toBeUndefined()
    }, 480_000)

    it(caseName('edu.teach.happy.04', 'расчёт преподавателя: принятый результат стал паевым взносом по программе'), async () => {
      const s = (await gql<any>(token, SETTLEMENT)).edubridgeMySettlement
      expect(amount(s.accepted_total)).toBe(LESSON_COST)
      expect(amount(s.program_share)).toBe(LESSON_COST)
      expect(s.last_accepted_at).toBeTruthy()
      // У преподавателя без принятых результатов расчёт нулевой.
      const fresh = freshMember({ prefix: 'edum' })
      const freshToken = await login(fresh)
      await onboardTeacher(fresh, freshToken, RATE)
      const empty = (await gql<any>(freshToken, SETTLEMENT)).edubridgeMySettlement
      expect(amount(empty.accepted_total)).toBe(0)
      expect(amount(empty.program_share)).toBe(0)
      expect(empty.last_accepted_at).toBeNull()
    })

    it(caseName('edu.teach.break.wth-01', 'трансляция паевого взноса на неверную сумму отклоняется'), async () => {
      const statement = (a: string) => gqlError(token, WITHDRAW_STATEMENT, { d: { amount: a } })
      expectCode(await statement('901.0000 RUB'), 'EDUBRIDGE_SHARE_WITHDRAW_INSUFFICIENT')
      for (const bad of ['0.0000 RUB', '-5.0000 RUB', 'сто рублей', '10.0000 USD'])
        expectCode(await statement(bad), 'EDUBRIDGE_SHARE_WITHDRAW_AMOUNT_INVALID')
      expect(await statement(''), 'пустая сумма отклонена').not.toBeNull()
      expect(amount((await gql<any>(token, SETTLEMENT)).edubridgeMySettlement.program_share)).toBe(LESSON_COST)
    })

    /** Возврат паевого взноса: заявление о трансляции (3015) и заявление о возврате деньгами (900) подписаны на сумму и поданы разом. */
    const returnRequest = async (transferAmount: string, returnAmount: string, methodId: string) => {
      const payment_hash = crypto.randomBytes(32).toString('hex')
      const transfer = (await gql<any>(token, WITHDRAW_STATEMENT, { d: { amount: transferAmount } })).edubridgeShareWithdrawStatement
      const [quantity, currency] = returnAmount.split(' ')
      const ret = (await gql<any>(token, RETURN_STATEMENT, {
        d: { coopname: COOP, username: teacher.account, method_id: methodId, quantity, currency, payment_hash },
      })).generateReturnByMoneyStatementDocument
      return {
        transfer,
        payment_hash,
        method_id: methodId,
        transfer_statement: await signDocument(teacher.wif, transfer, teacher.account, 1),
        return_statement: await signDocument(teacher.wif, ret, teacher.account, 1),
      }
    }
    let methodId = ''

    it(caseName('edu.teach.break.wth-02', 'заявления о трансляции и о возврате, подписанные на другую сумму, не принимаются'), async () => {
      methodId = String((await addSbpMethod(token, teacher.account)).method_id)
      const send = async (amountAsked: string, transferAmount: string, returnAmount: string) => {
        const { transfer: _transfer, ...d } = await returnRequest(transferAmount, returnAmount, methodId)
        return gqlError(token, REQUEST_RETURN, { d: { amount: amountAsked, ...d } })
      }
      expectCode(await send('200.0000 RUB', '100.0000 RUB', '200.0000 RUB'), 'EDUBRIDGE_SHARE_WITHDRAW_STATEMENT_STALE')
      expectCode(await send('200.0000 RUB', '200.0000 RUB', '100.0000 RUB'), 'EDUBRIDGE_SHARE_RETURN_STATEMENT_STALE')
      expect(amount((await gql<any>(token, SETTLEMENT)).edubridgeMySettlement.program_share)).toBe(LESSON_COST)
    })

    it(caseName('edu.teach.happy.wth-01', 'преподаватель возвращает часть паевого взноса: трансляция в Цифровой Кошелёк и заявка на возврат поданы разом'), async () => {
      const { transfer, ...d } = await returnRequest('400.0000 RUB', '400.0000 RUB', methodId)
      expect(transfer.html).not.toMatch(/undefined|\[object Object\]/)
      expect(transfer.html, 'в заявлении названа сумма').toContain('400')
      const after = (await gql<any>(token, REQUEST_RETURN, { d: { amount: '400.0000 RUB', ...d } })).edubridgeRequestShareReturn
      expect(amount(after.program_share), 'паевой взнос по программе уменьшился на сумму трансляции').toBe(LESSON_COST - 400)
      expect(amount(after.accepted_total), 'принятое остаётся в истории расчёта').toBe(LESSON_COST)
      // Та же пара заявлений второй раз не проходит: трансляция уже состоялась.
      expect(await gqlError(token, REQUEST_RETURN, { d: { amount: '400.0000 RUB', ...d } })).not.toBeNull()
      expect(amount((await gql<any>(token, SETTLEMENT)).edubridgeMySettlement.program_share)).toBe(LESSON_COST - 400)
    })

    // Решение владельца 25.11.2026: расчёт с преподавателем подписки обучающихся не
    // затрагивает. Взнос не принят — он возвращён на доработку и ждёт повторной
    // подачи без срока; без приёма расчёт закрывает только председатель.
    it(caseName('edu.teach.side.11', 'отказ совета возвращает взнос преподавателю на доработку: отдельной операции отказа у председателя нет, расчёт с обучающимися не меняется'), async () => {
      expect((await mine(second.id)).status, 'заявление на рассмотрении совета').toBe('SUBMITTED')
      const subscription = ((await gql<any>(learnerToken, MY_ENROLLMENTS)).edubridgeMyEnrollments as any[]).find(e => e.course_id === now.id)
      const before = (await gql<any>(learnerToken, REFUND_PREVIEW, { id: subscription.id })).edubridgeRefundPreview

      await councilDeclinesRid(await agendaWith(second.rid_hash))
      const returned = await waitFor(async () => {
        const c = await mine(second.id)
        return c?.status === 'RETURNED' ? c : null
      }, { timeoutMs: 120_000, intervalMs: 1_500, label: 'взнос возвращён на доработку' })
      expect(returned).toMatchObject({ status: 'RETURNED', council_outcome: 'DECLINED', council_decision_id: null, decision_hash: null, rid_hash: second.rid_hash })
      expect(returned.decline_reason, 'основание — причина совета').toBeTruthy()
      expect(amount(returned.amount), 'сумма взноса прежняя').toBe(LESSON_COST)

      // Занятие осталось проведённым и оплаченным: возможный возврат обучающемуся прежний.
      const after = (await gql<any>(learnerToken, REFUND_PREVIEW, { id: subscription.id })).edubridgeRefundPreview
      expect(after.minutes_used, 'проведённые минуты подписки не изменились').toBe(before.minutes_used)
      expect(after.refund, 'возможный возврат обучающемуся не вырос').toBe(before.refund)
    }, 480_000)

    it(caseName('edu.teach.side.14', 'взнос на доработке подаётся повторно: тот же взнос, сумма прежняя, новый отчёт по занятию не принимается'), async () => {
      const lesson = ((await gql<any>(token, MY_LESSONS)).edubridgeMyLessons as any[]).find(l => l.course_id === now.id && l.lesson_number === 2 && l.status === 'HELD')
      // Новый отчёт по занятию взноса на доработке не принимается — путь один.
      expectCode(await gqlError(token, REPORT_LESSON, { d: { lesson_id: lesson.id, materials: ['https://example.org/lesson-2-again'] } }), 'EDUBRIDGE_LESSON_REPORT_ALREADY_SUBMITTED')
      // Чужое занятие и пустые материалы.
      const foreign = ((await gql<any>(token, MY_LESSONS)).edubridgeMyLessons as any[]).find(l => l.course_id === now.id && l.lesson_number === 1)
      expectCode(await gqlError(token, REWORK_CONTRIBUTION, { d: { contribution_id: second.id, lessons: [{ lesson_id: foreign.id, materials: ['https://example.org/x'] }] } }), 'EDUBRIDGE_REWORK_FOREIGN_LESSON')
      expectCode(await gqlError(token, REWORK_CONTRIBUTION, { d: { contribution_id: second.id, lessons: [{ lesson_id: lesson.id, materials: ['  '] }] } }), 'EDUBRIDGE_REWORK_MATERIALS_REQUIRED')

      const draft = (await gql<any>(token, REWORK_CONTRIBUTION, { d: { contribution_id: second.id, lessons: [{ lesson_id: lesson.id, materials: ['https://example.org/lesson-2-fixed'], topic: 'Занятие, исправленные материалы' }] } })).edubridgeReworkContribution
      expect(draft).toMatchObject({ id: second.id, rid_hash: second.rid_hash, status: 'DRAFT', links: ['https://example.org/lesson-2-fixed'], decline_reason: null, council_outcome: null })
      expect(amount(draft.amount), 'расчёт с обучающимися не повторяется — сумма прежняя').toBe(LESSON_COST)
      const lessonAfter = ((await gql<any>(token, MY_LESSONS)).edubridgeMyLessons as any[]).find(l => l.id === lesson.id)
      expect(lessonAfter).toMatchObject({ topic: 'Занятие, исправленные материалы', materials: ['https://example.org/lesson-2-fixed'], contribution_id: second.id })
      // Повторно — только взнос на доработке.
      expectCode(await gqlError(token, REWORK_CONTRIBUTION, { d: { contribution_id: second.id, lessons: [{ lesson_id: lesson.id, materials: ['https://example.org/y'] }] } }), 'EDUBRIDGE_CONTRIBUTION_NOT_RETURNED')

      // Дальше — те же шаги, что первая подача: акт хранения, заявление, совет.
      expect((await holdMaterials(teacher, token, second.id)).status).toBe('HELD')
      expect((await submitStatement(teacher, token, second.id)).status).toBe('SUBMITTED')
      expect((await agendaWith(second.rid_hash)).id, 'вопрос снова в повестке совета').toBeTruthy()
    }, 480_000)

    it(caseName('edu.teach.side.19', 'взнос на доработке без приёма закрывает только председатель, с основанием'), async () => {
      const fourth = (await reportLesson(token, nowAssignment.id, 4)).contribution
      await holdMaterials(teacher, token, fourth.id)
      await submitStatement(teacher, token, fourth.id)
      const close = (reason: string) => ({ d: { contribution_id: fourth.id, reason } })
      // Взнос у совета: закрытие без приёма не разрешено.
      expectCode(await gqlError(await tokenOf(CHAIRMAN), CLOSE_CONTRIBUTION, close('Повторной подачи не будет')), 'EDUBRIDGE_CONTRIBUTION_NOT_RETURNED')
      await councilDeclinesRid(await agendaWith(fourth.rid_hash))

      const returned = await waitFor(async () => {
        const c = await mine(fourth.id)
        return c?.status === 'RETURNED' ? c : null
      }, { timeoutMs: 120_000, intervalMs: 1_500, label: 'взнос возвращён на доработку' })
      expect(returned).toMatchObject({ status: 'RETURNED', council_outcome: 'DECLINED', council_decision_id: null, decision_hash: null })
      // Администратор видит взносы всех преподавателей, преподаватель — только свои.
      const all = (await gql<any>(await tokenOf(COUNCIL), ALL_CONTRIBUTIONS)).edubridgeContributions as any[]
      expect(all.map(c => c.id)).toContain(fourth.id)
      expectCode(await gqlError(token, ALL_CONTRIBUTIONS), NO_RIGHTS)

      // Закрыть без приёма — решение председателя: преподаватель и член совета права не имеют.
      expectCode(await gqlError(token, CLOSE_CONTRIBUTION, close('Повторной подачи не будет')), NO_RIGHTS)
      expectCode(await gqlError(await tokenOf(COUNCIL), CLOSE_CONTRIBUTION, close('Повторной подачи не будет')), NO_RIGHTS)
      const closed = (await gql<any>(await tokenOf(CHAIRMAN), CLOSE_CONTRIBUTION, close('Повторной подачи не будет'))).edubridgeCloseContribution
      expect(closed).toMatchObject({ id: fourth.id, status: 'CLOSED', decline_reason: 'Повторной подачи не будет' })
      // Закрытый расчёт повторно не подаётся и второй раз не закрывается.
      const lesson = ((await gql<any>(token, MY_LESSONS)).edubridgeMyLessons as any[]).find(l => l.contribution_id === fourth.id)
      expectCode(await gqlError(token, REWORK_CONTRIBUTION, { d: { contribution_id: fourth.id, lessons: [{ lesson_id: lesson.id, materials: ['https://example.org/z'] }] } }), 'EDUBRIDGE_CONTRIBUTION_NOT_RETURNED')
      expectCode(await gqlError(await tokenOf(CHAIRMAN), CLOSE_CONTRIBUTION, close('Ещё раз')), 'EDUBRIDGE_CONTRIBUTION_NOT_RETURNED')
    }, 480_000)
  })

  describe('курс с идущим гарантийным сроком: отчёты без взноса и документов', () => {
    it(caseName('edu.teach.side.21', 'в гарантийный срок группы отчёт сохраняется без взноса: документов с суммой нет, следующее занятие отчитывается сразу'), async () => {
      const contributionsBefore = ((await gql<any>(token, MY_CONTRIBUTIONS)).edubridgeMyContributions as any[]).length
      const first = (await reportLesson(token, heldAssignment.id, 1, { materials: ['https://example.org/held-1'], topic: 'Первое занятие группы' })).lesson
      expect(first).toMatchObject({ course_id: held.id, lesson_number: 1, duration_minutes: 60, contribution_id: null, materials: ['https://example.org/held-1'], status: 'HELD' })

      // Взноса и документов по занятию нет: сумма станет окончательной после гарантийного срока.
      expect(((await gql<any>(token, MY_CONTRIBUTIONS)).edubridgeMyContributions as any[]).length).toBe(contributionsBefore)
      // Отчёт закрывает занятие: следующее отчитывается сразу, повторный отчёт по тому же — нет.
      const second = (await reportLesson(token, heldAssignment.id, 2, { materials: ['https://example.org/held-2'] })).lesson
      expect(second).toMatchObject({ lesson_number: 2, contribution_id: null })
      expectCode(await gqlError(token, REPORT_LESSON, { d: { lesson_id: first.id, materials: ['https://example.org/x'] } }), 'EDUBRIDGE_LESSON_REPORT_ALREADY_SUBMITTED')
      // Отчитаны два занятия; остальные занятия календаря группы ещё запланированы.
      expect(((await gql<any>(token, MY_LESSONS)).edubridgeMyLessons as any[]).filter(l => l.course_id === held.id && l.status === 'HELD').map(l => l.lesson_number).sort()).toEqual([1, 2])
    })

    it(caseName('edu.teach.side.17', 'материалы на хранении без подписанного заявления держат выход преподавателя'), async () => {
      const blockers = (await exitReturnPreview(token, teacher.account)).blockers as string[]
      // Два курса ведёт, по одному занятию материалы на хранении без заявления.
      expect(blockers.length).toBeGreaterThanOrEqual(3)
      expect(blockers.filter(b => b.includes(held.title) || b.includes(now.title))).toHaveLength(2)
      expect(blockers.some(b => !b.includes(held.title) && !b.includes(now.title)), 'причина про материалы без заявления').toBe(true)
    })
  })

  it(caseName('edu.teach.break.01', 'отчёт о занятии не принимается без действующего договора и при снятом допуске к курсу'), async () => {
    // Договор на подписи у председателя: допуск есть, отчитываться рано.
    const pending = freshMember({ prefix: 'edui' })
    const pendingToken = await login(pending)
    await onboardTeacher(pending, pendingToken, RATE, { approve: false })
    const early = await admit(now.id, pending)
    const { group: nowGroup } = await groupOfAssignment(token, nowAssignment.id)
    const { group: heldGroup } = await groupOfAssignment(token, heldAssignment.id)
    const report = (t: string, lessonId: string) =>
      gqlError(t, REPORT_LESSON, { d: { lesson_id: lessonId, materials: ['https://example.org/x'] } })
    // Занятие закреплено за преподавателем с договором на подписи у председателя.
    const theirs = await planLesson(nowGroup.id, { assignment_id: early.id })
    expectCode(await report(pendingToken, theirs.id), 'EDUBRIDGE_CONTRACT_NOT_APPROVED')

    // Чужое занятие и снятый допуск.
    expectCode(await report(token, theirs.id), 'EDUBRIDGE_LESSON_OTHER_TEACHER')
    const ours = await planLesson(heldGroup.id, { assignment_id: heldAssignment.id })
    await gql(chairman, CLOSE_ASSIGNMENT, { id: early.id })
    await gql(chairman, CLOSE_ASSIGNMENT, { id: heldAssignment.id })
    // Снятый допуск освобождает свои запланированные занятия: они переходят к
    // оставшимся допускам курса (closeAssignment → syncCalendars). Действующего
    // допуска у преподавателя к курсу нет — отчитываться не по чему.
    expectCode(await report(token, ours.id), 'EDUBRIDGE_ASSIGNMENT_NOT_FOUND')
    // Пайщик без оферты преподавателя к отчётам не допущен вовсе.
    const plain = freshMember({ prefix: 'eduj' })
    expectCode(await report(await login(plain), ours.id), NO_RIGHTS)
  })
})
