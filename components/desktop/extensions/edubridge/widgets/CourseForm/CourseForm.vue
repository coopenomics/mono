<template lang="pug">
BaseForm.edu-course-form(ref="formEl" :loading="loading" :error="error" @submit="submit")
  //- Форма идёт разделами сверху вниз, поля — в одну колонку. Пояснение к полю —
  //- значок «?» справа, текст всплывает при наведении; строка под полем
  //- остаётся для ошибки ввода. Пары коротких полей встают рядом, когда места хватает.
  section.edu-course-form__section(v-if="show('course')")
    .edu-course-form__legend(v-if="!section") {{ $t('edubridge.courseForm.section.course') }}
    BaseInput(v-model="form.title" :label="$t('edubridge.courseForm.titleLabel')" required)
      template(#append)
        FieldHelp(:text="COURSE_FORM_HELP.title")
    .edu-course-form__pair
      BaseSelect(:model-value="form.section_id || null" :label="$t('edubridge.courseForm.sectionLabel')" :options="sectionOptions" creatable required @update:model-value="pickSection")
        template(#append)
          FieldHelp(:text="COURSE_FORM_HELP.section")
      BaseSelect(:model-value="form.level_id" :label="$t('edubridge.courseForm.levelLabel')" :options="levelOptions" creatable clearable :disabled="!form.section_id" @update:model-value="pickLevel")
        template(#append)
          FieldHelp(:text="COURSE_FORM_HELP.level")
    BaseInput(v-model="form.description" :label="$t('edubridge.courseForm.descriptionLabel')" type="textarea" :rows="3" autogrow)
      template(#append)
        FieldHelp(:text="COURSE_FORM_HELP.description")
    BaseInput(v-model="form.syllabus" :label="$t('edubridge.courseForm.syllabusLabel')" type="textarea" :rows="5" autogrow)
      template(#append)
        FieldHelp(:text="COURSE_FORM_HELP.syllabus")

  //- Занятия и взнос — один шаг. Сверху вниз по ходу расчёта: окна расписания
  //- со стоимостью часа преподавателя и что они дают за месяц; программа и
  //- гарантийный срок; способ расчёта с преподавателем и взнос разом; итог.
  //- Всё, из чего складывается взнос, стоит рядом и пересчитывается на глазах.
  section.edu-course-form__section(v-if="show('lessons')")
    .edu-course-form__legend(v-if="!section") {{ $t('edubridge.courseForm.section.lessons') }}
    //- Условия курса — для новых групп: у групп с участниками они закреплены на день открытия.
    BaseBanner(v-if="termsLocked" variant="info")
      template(#icon)
        q-icon(name="lock")
      | {{ $t('edubridge.courseForm.termsLockedBanner') }}
    .edu-course-form__group
      .edu-course-form__group-title {{ $t('edubridge.courseForm.scheduleLabel') }}
        FieldHelp.q-ml-xs(:text="COURSE_FORM_HELP.schedule")
      ScheduleSlotsEditor(v-model="form.schedule_slots" :default-minutes="Number(form.schedule_slots[0]?.minutes || 60)" :symbol="symbol")
      //- Что расписание даёт за месяц: занятия и часы — считает сервер, как и взнос.
      //- Стоимость часов преподавателей — одной строкой в расчёте взноса ниже.
      .edu-course-form__breakdown(v-if="fee")
        DataRow(:label="$t('edubridge.courseForm.summary.lessonsPerMonth')" :value="formatNumber(fee.lessons_per_month)" align="spread")
        DataRow(:label="$t('edubridge.courseForm.summary.hoursPerMonth')" :value="formatNumber(fee.hours_per_month)" align="spread")
        DataRow(v-if="fee.reserve_hours_per_month > 0" :label="$t('edubridge.courseForm.summary.reserveHours')" :value="formatNumber(fee.reserve_hours_per_month)" align="spread")
    .edu-course-form__group
      .edu-course-form__group-title {{ $t('edubridge.courseForm.group.program') }}
      //- Дата начала занятий — у группы: она задаётся на шаге «Первая группа» и в панели группы.
      .edu-course-form__pair
        BaseInput(v-model="programMonths" :label="$t('edubridge.courseForm.programMonthsLabel')" type="number" min="0" step="0.25" :error="programMonthsError" required)
          template(#append)
            FieldHelp(:text="COURSE_FORM_HELP.programMonths")
        BaseInput(v-model="guaranteeDays" :label="$t('edubridge.courseForm.guaranteeDaysLabel')" type="number")
          template(#append)
            FieldHelp(:text="COURSE_FORM_HELP.guaranteeDays")
    .edu-course-form__group
      .edu-course-form__group-title {{ programIsLong ? $t('edubridge.courseForm.group.terms') : $t('edubridge.courseForm.group.termsShort') }}
      //- Способ расчёта с преподавателем задаётся при создании курса; при
      //- действующих подписках контракт его менять не даёт.
      .edu-course-form__check
        BaseCheckbox(v-model="payPerLearner")
          | {{ $t('edubridge.courseForm.payPerLearnerCheckbox') }}
        FieldHelp(:text="COURSE_FORM_HELP.payPerLearner")
      //- Взнос за весь курс — только у программ длиннее месяца: у месячной он равен
      //- помесячному, и выбора нет — переключатель скрыт (замечание владельца 25.11.2026).
      .edu-course-form__check(v-if="programIsLong")
        BaseCheckbox(v-model="coursePayment")
          | {{ $t('edubridge.courseForm.coursePaymentCheckbox') }}
        FieldHelp(:text="coursePaymentHint")
      BaseInput(
        v-if="programIsLong && coursePayment"
        v-model="courseDiscount"
        :label="$t('edubridge.courseForm.courseDiscountLabel')"
        type="number"
        :error="discountError"
      )
        template(#append)
          span.edu-course-form__limit.t-num(v-if="discountLimit") {{ discountLimit }}
          FieldHelp(:text="discountHint")

    //- Итог расчёта: два слагаемых месяца и под ними итог. «Взнос в месяц» —
    //- всегда; у программы длиннее месяца — «За всю программу», а при взносе
    //- разом — сумма со скидкой. У месячной программы вторая строка повторяла
    //- бы первую, поэтому её нет (замечание владельца 25.11.2026).
    .edu-course-form__group(v-if="fee")
      .edu-course-form__group-title {{ $t('edubridge.courseForm.group.total') }}
      .edu-course-form__breakdown
        DataRow(:label="$t('edubridge.courseForm.summary.costMonth')" :value="formatAsset2Digits(fee.cost_month)" align="spread")
        DataRow(:label="$t('edubridge.courseForm.total.markup', { percent: fee.markup_percent })" :value="formatAsset2Digits(fee.markup_month)" align="spread")
        .edu-course-form__total
          DataRow(:label="$t('edubridge.courseForm.total.feeMonth')" :value="formatAsset2Digits(fee.fee_month)" align="spread")
          template(v-if="programIsLong && programFeeValue")
            DataRow(:label="$t('edubridge.courseForm.total.feeProgram')" :value="formatAsset2Digits(programFeeValue)" align="spread")
            DataRow(v-if="courseFeeShown" :label="$t('edubridge.courseForm.total.feeCourseOnce')" :value="formatAsset2Digits(fee.fee_course)" align="spread")
    //- Расчёта нет: причина названа — ошибка ввода либо отказ сервера; без причины — параметры ещё не заполнены.
    BaseBanner(v-else-if="feeError" variant="warn")
      template(#icon)
        q-icon(name="warning_amber")
      | {{ $t('edubridge.courseForm.total.failed', { reason: feeError }) }}
    .t-sm.t-muted(v-else) {{ $t('edubridge.courseForm.total.empty') }}

  section.edu-course-form__section(v-if="show('access')")
    .edu-course-form__legend(v-if="!section") {{ $t('edubridge.courseForm.section.access') }}
    .edu-course-form__pair
      //- Одно открытое направление — выбирать нечего, остаётся выбор площадки.
      BaseSelect(v-if="directionOptions.length > 1" v-model="form.direction" :label="$t('edubridge.courseForm.directionLabel')" :options="directionOptions" required)
        template(#append)
          FieldHelp(:text="COURSE_FORM_HELP.direction")
      BaseSelect(v-model="form.carrier" :label="$t('edubridge.courseForm.carrierLabel')" :options="carrierOptions" required)
        template(#append)
          FieldHelp(:text="COURSE_FORM_HELP.carrier")
    template(v-if="isSkillspace")
      BaseSelect(
        v-model="skillspaceCourseId"
        :label="$t('edubridge.courseForm.skillspaceCourseLabel')"
        :options="platformCourseOptions"
        :disabled="!platformCourses.length"
        searchable
        required
      )
        template(#append)
          FieldHelp(:text="platformCourses.length ? COURSE_FORM_HELP.skillspaceCourse : COURSE_FORM_HELP.skillspaceCourseEmpty")
    //- GetCourse: группа школы выбирается из её списка; список не пришёл — название вводится текстом.
    BaseSelect(
      v-else-if="isGetcourse && platformCourses.length"
      v-model="skillspaceCourseId"
      :label="$t('edubridge.courseForm.getcourseGroupLabel')"
      :options="platformCourseOptions"
      searchable
      required
    )
      template(#append)
        FieldHelp(:text="COURSE_FORM_HELP.getcourseGroup")
    BaseInput(v-else-if="isPlatform" v-model="form.external_ref" :label="$t('edubridge.courseForm.externalRefLabel')" mono required)
      template(#append)
        FieldHelp(:text="COURSE_FORM_HELP.externalRef")

  //- Первая группа заводится вместе с курсом: её дата начала и группа площадки.
  //- Шаг есть только у нового курса; дальше группы ведутся на странице курса.
  section.edu-course-form__section(v-if="show('group')")
    .edu-course-form__legend(v-if="!section") {{ $t('edubridge.courseForm.section.group') }}
    .t-sm.t-muted {{ $t('edubridge.courseForm.firstGroupNote') }}
    .edu-course-form__pair
      BaseInput(
        v-model="form.starts_at"
        :label="$t('edubridge.courseForm.startsAtLabel')"
        type="date"
        stack-label
      )
        template(#append)
          FieldHelp(:text="COURSE_FORM_HELP.startsAt")
      BaseInput(
        v-if="timeScale.compressed.value"
        v-model="startsInMinutes"
        :label="$t('edubridge.courseGroups.startsInMinutesLabel')"
        type="number"
        min="0"
        stack-label
        :hint="$t('edubridge.courseGroups.startsInMinutesHint', { day: Math.round(timeScale.daySeconds.value / 60), month: Math.round(timeScale.monthSeconds.value / 60) })"
      )
      BaseSelect(
        v-if="isSkillspace"
        v-model="skillspaceGroupId"
        :label="$t('edubridge.courseForm.skillspaceGroupLabel')"
        :options="platformGroupOptions"
        :disabled="!platformGroupOptions.length"
        clearable
      )
        template(#append)
          FieldHelp(:text="platformGroupOptions.length ? COURSE_FORM_HELP.skillspaceGroup : COURSE_FORM_HELP.skillspaceGroupEmpty")

  //- Назначенные преподаватели идут списком имён, а выбор — строкой под ним.
  section.edu-course-form__section(v-if="show('teachers')")
    .edu-course-form__legend(v-if="!section") {{ $t('edubridge.courseForm.section.teachers') }}
    q-list.edu-course-form__teachers(v-if="form.teacher_usernames.length" separator)
      q-item(v-for="t in form.teacher_usernames" :key="t")
        q-item-section
          IdentityCell(:account-name="t" :full-name="teacherName(t)")
        q-item-section(side)
          BaseButton(variant="ghost" size="sm" icon-only type="button" :aria-label="$t(`edubridge.courseForm.removeTeacherAriaLabel`, { teacherName: teacherName(t) || t })" @click="removeTeacher(t)")
            template(#icon-left)
              q-icon(name="close" size="16px")
    .t-sm.t-muted(v-else) {{ $t('edubridge.courseForm.noTeachersEmpty') }}
    BaseSelect(
      :model-value="null"
      :label="$t('edubridge.courseForm.addTeacherLabel')"
      :options="teacherOptions"
      :disabled="!teacherOptions.length"
      searchable
      @update:model-value="addTeacher"
    )
      template(#append)
        FieldHelp(:text="teacherHint")

  //- Обложка — последней: снимок для каталога, расчёту не мешает.
  section.edu-course-form__section(v-if="show('cover')")
    .edu-course-form__legend(v-if="!section") {{ $t('edubridge.courseForm.section.cover') }}
    //- Обложка во всю ширину, в тех же пропорциях, что и в каталоге; замена и
    //- удаление — строкой под снимком, всегда на виду.
    template(v-if="previewUrl")
      .edu-course-form__cover
        q-img(:src="previewUrl" :ratio="16 / 9" fit="cover" no-spinner)
      .edu-course-form__cover-actions
        span.t-meta.t-muted {{ $t('edubridge.courseForm.coverHint') }}
        q-space
        BaseButton(variant="ghost" size="sm" type="button" @click="removeImage") {{ $t('edubridge.courseForm.coverRemove') }}
        BaseButton(variant="secondary" size="sm" type="button" @click="pickImage") {{ $t('edubridge.courseForm.coverReplace') }}
    .edu-course-form__picker(v-else role="button" tabindex="0" @click="pickImage" @keydown.enter="pickImage")
      q-icon(name="add_photo_alternate" size="24px")
      .t-sm.text-weight-medium {{ $t('edubridge.courseForm.coverUpload') }}
      .t-meta.t-muted {{ $t('edubridge.courseForm.coverHint') }}
    input.edu-course-form__file(ref="fileInput" type="file" :accept="COURSE_IMAGE_ACCEPT" @change="onFilePicked")

  template(v-if="!hideFooter" #footer)
    .row.justify-end.q-gutter-sm
      BaseButton(variant="ghost" type="button" :disabled="loading" @click="emit('cancel')") {{ $t('edubridge.courseForm.cancel') }}
      BaseButton(variant="primary" type="submit" :loading="loading") {{ course ? $t('common.action.save') : $t('edubridge.courseForm.createSubmit') }}
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { formatAsset2Digits } from 'src/shared/lib/utils/formatAsset2Digits';
import { BaseBanner, BaseButton, BaseCheckbox, BaseForm, BaseInput, BaseSelect, FieldHelp } from '@coopenomics/ui-kit';
import { DataRow, IdentityCell } from 'src/shared/ui/domain';
import { ScheduleSlotsEditor } from '../ScheduleSlotsEditor';
import { COURSE_IMAGE_ACCEPT, type ICourse } from '../../entities/Course';
import { createCourseFormState, injectCourseForm, type CourseFormSection } from './model/useCourseForm';
import { COURSE_FORM_HELP } from './model/courseFormHelp';
import { minutesOf, useTimeScale } from '../../shared/lib/timeScale';

/**
 * Конструктор курса. На полной странице правки каждый раздел — отдельный шаг,
 * а состояние живёт у страницы; сама по себе форма показывает все разделы и
 * держит состояние у себя.
 */
const props = defineProps<{
  course?: ICourse | null;
  /** Кнопки живут снаружи — на странице правки их держит нижняя панель. */
  hideFooter?: boolean;
  /** Показать один раздел; без него — все. */
  section?: CourseFormSection;
}>();
const emit = defineEmits<{ saved: [course: ICourse]; cancel: []; busy: [value: boolean] }>();

const state = injectCourseForm() ?? createCourseFormState(() => props.course);
const {
  symbol,
  loading,
  error,
  form,
  previewUrl,
  fileInput,
  pickImage,
  onFilePicked,
  removeImage,
  programMonths,
  programMonthsError,
  payPerLearner,
  termsLocked,
  guaranteeDays,
  coursePayment,
  courseDiscount,
  fee,
  feeError,
  discountError,
  discountHint,
  discountLimit,
  coursePaymentHint,
  courseFeeShown,
  programFeeValue,
  platformCourses,
  skillspaceCourseId,
  skillspaceGroupId,
  directionOptions,
  carrierOptions,
  isPlatform,
  isSkillspace,
  isGetcourse,
  platformCourseOptions,
  platformGroupOptions,
  sectionOptions,
  levelOptions,
  pickSection,
  pickLevel,
  teacherOptions,
  teacherName,
  teacherHint,
  addTeacher,
  removeTeacher,
} = state;

/** Программа длиннее одного месяца: только у такой взнос за весь курс отличается от помесячного. */
const programIsLong = computed(() => Number(String(programMonths.value ?? '').replace(',', '.') || 0) > 1);
// Программа сокращена до месяца — взнос за весь курс больше не принимается.
watch(programIsLong, (long) => {
  if (!long) coursePayment.value = false;
});

/** Число занятий и часов за месяц — до двух знаков, как считает сервер. */
const formatNumber = (value: number): string => Number(value || 0).toLocaleString('ru-RU', { maximumFractionDigits: 2 });

/** Раздел «Первая группа» — только по своему шагу мастера нового курса: у существующего курса группы ведутся отдельно. */
const show = (section: CourseFormSection): boolean => (props.section ? props.section === section : section !== 'group');

const timeScale = useTimeScale();
/** Поле «начало через N минут» первой группы: в форме — текст, на сервер — число либо пусто. */
const startsInMinutes = computed<string | number>({
  get: () => form.starts_in_minutes ?? '',
  set: (v) => (form.starts_in_minutes = minutesOf(v)),
});

async function submit(): Promise<void> {
  emit('busy', true);
  const saved = await state.submit();
  emit('busy', false);
  if (saved) emit('saved', saved);
}

// Снаружи формы кнопки зовут проверку и отправку сами — поля при этом
// проверяются так же, как при отправке изнутри.
const formEl = ref<InstanceType<typeof BaseForm> | null>(null);

async function validate(): Promise<boolean> {
  // Ошибка длительности программы держит шаг: правила полей о ней не знают.
  if (show('lessons') && programMonthsError.value) return false;
  return Boolean(await formEl.value?.validate());
}

async function requestSubmit(): Promise<void> {
  if (!(await validate())) return;
  await submit();
}

defineExpose({ submit: requestSubmit, validate });
</script>

<style scoped>
.edu-course-form {
  display: flex;
  flex-direction: column;
}
/* Раздел формы: между разделами — воздух и линия. */
.edu-course-form__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-7);
  padding: var(--p-6) 0;
  border-top: 1px solid var(--p-line);
}
.edu-course-form__section:first-of-type {
  padding-top: 0;
  border-top: none;
}
.edu-course-form__legend {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
}
/* Группа полей внутри раздела: короткий подзаголовок и поля под ним. */
.edu-course-form__group {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}
.edu-course-form__group-title {
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  font-weight: 600;
  color: var(--p-ink-2);
}
.edu-course-form__limit {
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  color: var(--p-ink-3);
  white-space: nowrap;
}
.edu-course-form__check {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}
/* Пара коротких полей встаёт в ряд, только когда хватает ширины: иначе
   подсказка под одним полем обрезается высотой соседнего. */
.edu-course-form__pair {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: var(--p-3) var(--p-4);
  align-items: start;
}
.edu-course-form__cover {
  position: relative;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  overflow: hidden;
  background: var(--p-surface-2);
}
/* Замена и удаление — строкой под снимком. */
.edu-course-form__cover-actions {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}
.edu-course-form__picker {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--p-1);
  padding: var(--p-5) var(--p-4);
  border: 1px dashed var(--p-line-2, var(--p-line));
  border-radius: var(--p-r-md);
  color: var(--p-ink-2);
  cursor: pointer;
  transition: border-color 0.16s ease, color 0.16s ease;
}
.edu-course-form__picker:hover,
.edu-course-form__picker:focus-visible {
  border-color: var(--p-primary-line);
  color: var(--p-primary);
  outline: none;
}
.edu-course-form__file {
  display: none;
}
/* Итоговые суммы — под слагаемыми, крупнее и полужирным. Линию между
   слагаемыми и итогом даёт сама строка сведений: своей линии у итога нет,
   иначе две линии шли подряд (замечание владельца 25.11.2026). */
.edu-course-form__total {
  margin-top: var(--p-2);
  font-weight: 600;
  font-size: var(--p-fs-h3);
  color: var(--p-ink);
}
.edu-course-form__breakdown {
  padding: var(--p-2) var(--p-5);
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
}
.edu-course-form__teachers {
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
}
</style>
