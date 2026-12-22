<template lang="pug">
//- Поставщика адресов нет — обычное поле, адрес свободным текстом.
q-input(
  v-if='!lookup',
  :model-value='modelValue',
  @update:model-value='onTyped',
  :outlined='!standout',
  :standout='standout || undefined',
  :dense='dense',
  no-error-icon,
  color='primary',
  :label='label',
  :readonly='readonly',
  :rules='[(val) => notEmpty(val)]',
  autocomplete='off'
)
//- Подсказки из государственного адресного реестра: пайщик выбирает адрес из
//- списка, вместе с текстом сохраняется код адреса в реестре.
q-select(
  v-else,
  :model-value='modelValue || null',
  :options='options',
  option-label='value',
  option-value='id',
  use-input,
  fill-input,
  hide-selected,
  no-error-icon,
  :input-debounce='300',
  :outlined='!standout',
  :standout='standout || undefined',
  :dense='dense',
  color='primary',
  :label='label',
  :readonly='readonly',
  :hint='readonly || addressId ? undefined : $t("ui.addressInput.chooseHint")',
  :rules='[() => notEmpty(modelValue), () => verifiedRule()]',
  :loading='loading',
  @filter='onFilter',
  @input-value='onTyped',
  @update:model-value='onChosen'
)
  template(v-slot:no-option)
    q-item
      q-item-section.text-grey-7 {{ $t('ui.addressInput.noOptions') }}
  template(v-slot:append, v-if='addressId')
    q-icon(name='verified', color='positive', size='20px')
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { notEmpty } from 'src/shared/lib/utils';
import { t } from 'src/shared/i18n';
import { addressLookupCountries, suggestAddress, type IAddressSuggestion } from './address-lookup';

/**
 * Поле адреса анкеты с подсказками из государственного адресного реестра
 * (C28-106). Если для страны анкеты подключён поставщик адресов, пайщик
 * выбирает адрес из подсказок — сервер проверяет код адреса при регистрации.
 * Поставщика нет — поле обычное, адрес вводится текстом.
 */
const props = withDefaults(
  defineProps<{
    modelValue: string | null | undefined;
    addressId?: string | null;
    country?: string;
    label?: string;
    dense?: boolean;
    readonly?: boolean;
    /** Оформление поля карточки (`standout` Quasar), без него поле с рамкой. */
    standout?: string;
  }>(),
  { addressId: null, country: 'Russia', label: '', dense: false, readonly: false, standout: '' },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  'update:addressId': [value: string | null];
}>();

const lookup = ref(false);
const loading = ref(false);
const options = ref<IAddressSuggestion[]>([]);
// Подсказки приходили: значит, поставщик отвечает и адрес надо выбрать из списка.
// Пустой ответ (лимит сервиса, сбой) поле не держит — решает сервер.
const suggestionsSeen = ref(false);

onMounted(async () => {
  lookup.value = (await addressLookupCountries()).includes(props.country);
  // Карточка только для чтения код адреса не сохраняет — лишний запрос к
  // сервису адресов расходовал бы его дневной лимит.
  if (!props.readonly) await resolveExact();
});

// Адрес, подставленный в поле извне (из ЕГРЮЛ по ИНН, из сохранённой анкеты),
// получает код, если реестр знает ровно такой адрес.
watch(
  () => props.modelValue,
  () => {
    if (props.readonly) void resolveExact();
  },
);

const normalize = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

async function resolveExact(): Promise<void> {
  const text = props.modelValue ?? '';
  if (!lookup.value || props.addressId || text.trim().length < 3) return;
  const exact = (await suggestAddress(props.country, text)).find((s) => normalize(s.value) === normalize(text));
  if (exact && normalize(props.modelValue ?? '') === normalize(text)) emit('update:addressId', exact.id);
}

// Текст последней выбранной подсказки: поле само вставляет его после выбора,
// и это не правка пайщика — код адреса остаётся.
let chosenText = '';

function onTyped(value: string | number | null): void {
  const text = String(value ?? '');
  if (text === (props.modelValue ?? '') || text === chosenText) return;
  chosenText = '';
  emit('update:modelValue', text);
  // Изменённый вручную адрес больше не совпадает с выбранным из реестра.
  if (props.addressId) emit('update:addressId', null);
}

function onChosen(chosen: IAddressSuggestion | null): void {
  if (!chosen) return;
  chosenText = chosen.value;
  emit('update:modelValue', chosen.value);
  emit('update:addressId', chosen.id);
}

function onFilter(query: string, update: (fn: () => void) => void, abort: () => void): void {
  if (query.trim().length < 3) {
    update(() => (options.value = []));
    return;
  }
  loading.value = true;
  suggestAddress(props.country, query)
    .then((found) => {
      if (found.length) suggestionsSeen.value = true;
      update(() => (options.value = found));
    })
    .catch(() => abort())
    .finally(() => (loading.value = false));
}

function verifiedRule(): true | string {
  if (props.addressId || !suggestionsSeen.value) return true;
  return t('ui.addressInput.notChosenError');
}
</script>
