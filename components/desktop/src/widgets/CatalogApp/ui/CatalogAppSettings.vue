<template lang="pug">
//- Настройки приложения каталога (487-48) — на странице приложения, тем же
//- путём, что у встроенных расширений: сразу после установки, пока
//- обязательные поля не заполнены, установка не завершена (слово владельца
//- 01.12.2026). Форму и значения отдаёт само приложение; секрет оно отдаёт
//- признаком «задано», значение не показывается.
//- Режим finish — шаг завершения установки на главной странице приложения:
//- блок виден, только пока настройки не заполнены. Режим edit — страница
//- «Настройки»: форма видна всегда, у приложения без настроек — пояснение.
.catalog-app-settings(v-if='mode === "edit" || awaiting')
  BaseBanner.catalog-app-settings__banner(v-if='awaiting', variant='warn')
    strong {{ $t('catalogApp.settings.finishTitle') }}
    div {{ $t('catalogApp.settings.finishHint') }}
  template(v-if='form')
    ExtensionSettings(:schema='form.schema', v-model:config='values')
    .catalog-app-settings__actions
      BaseButton(variant='primary', type='button', :loading='busy', :disabled='!canManage || !filled', @click='save')
        | {{ awaiting ? $t('catalogApp.settings.saveAndFinish') : $t('catalogApp.settings.save') }}
    p.catalog-app-settings__hint(v-if='!canManage') {{ $t('catalogApp.settings.chairmanOnly') }}
  BaseCard(v-else-if='loaded', :title="$t('extensionInstall.extensionInstall.settingsTitle')")
    p.catalog-app-settings__hint {{ $t('catalogApp.settings.none') }}
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { BaseBanner, BaseButton, BaseCard } from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api/alerts';
import { t } from 'src/shared/i18n';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { api } from 'src/entities/Extension/api';
import { type CatalogApp, isLiveSubscription } from 'src/entities/CatalogApp';
import { ExtensionSettings } from 'src/widgets/ExtensionSettings';

type SettingsForm = NonNullable<Awaited<ReturnType<typeof api.loadCatalogAppSettings>>>;

/** Значение заданного секрета в форме — тот же признак, что у встроенных расширений. */
const SECRET_SET = '__secret_set__';

const props = defineProps<{ app: CatalogApp; mode: 'finish' | 'edit' }>();
const emit = defineEmits<{ (e: 'awaiting', value: boolean): void }>();

const desktop = useDesktopStore();
const canManage = computed(() => desktop.hasGrant('apps', 'Apps:manage'));

const form = ref<SettingsForm | null>(null);
const values = ref<Record<string, unknown>>({});
const loaded = ref(false);
const busy = ref(false);

/** Установка ждёт настроек: форма есть, обязательное не заполнено. */
const awaiting = computed(() => !!form.value && !form.value.configured);
watch(awaiting, (value) => emit('awaiting', value), { immediate: true });

const required = computed<string[]>(() => ((form.value?.schema as { required?: string[] })?.required ?? []));
/** Обязательные поля заполнены или уже заданы. */
const filled = computed(() =>
  required.value.every((name) => {
    const value = values.value[name];
    return value !== undefined && value !== null && String(value).trim() !== '';
  }),
);

function apply(next: SettingsForm | null | undefined): void {
  form.value = next ?? null;
  values.value = { ...((next?.values as Record<string, unknown>) ?? {}) };
}

// realtime: нет источника — настройки хранит приложение, лента ядра о них не сообщает;
// форма перечитывается при открытии страницы и ответом на сохранение.
async function load(): Promise<void> {
  // Приложение не установлено или выключено — спрашивать некого.
  if (!props.app.installed || !props.app.enabled || !isLiveSubscription(props.app.subscription)) {
    apply(null);
    loaded.value = true;
    return;
  }
  try {
    apply(await api.loadCatalogAppSettings(props.app.packageId));
  } catch (error) {
    FailAlert(error);
  } finally {
    loaded.value = true;
  }
}

async function save(): Promise<void> {
  busy.value = true;
  const finishing = awaiting.value;
  try {
    // Секрет, который председатель не трогал, стол передаёт признаком «задано» — приложение оставит прежний.
    const data = { packageId: props.app.packageId, values: { ...values.value } };
    for (const [name, value] of Object.entries(form.value?.values ?? {})) {
      if (value === SECRET_SET && (data.values[name] === undefined || data.values[name] === null)) data.values[name] = SECRET_SET;
    }
    apply(await api.saveCatalogAppSettings(data));
    SuccessAlert(finishing && form.value?.configured ? t('catalogApp.settings.finished') : t('catalogApp.settings.saved'));
  } catch (error) {
    FailAlert(error);
  } finally {
    busy.value = false;
  }
}

watch(() => [props.app.packageId, props.app.installed, props.app.enabled], load, { immediate: true });
</script>

<style scoped>
.catalog-app-settings {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}
/* Форма настроек центрируется через margin: auto; во flex-колонке это
   сжимает её до ширины содержимого — поля складывались в столбик по слову. */
.catalog-app-settings :deep(.extension-settings) {
  width: 100%;
}
.catalog-app-settings__actions {
  display: flex;
  justify-content: flex-end;
}
.catalog-app-settings__hint {
  margin: 0;
  color: var(--p-ink-3);
  font-size: var(--p-fs-body-sm);
}
</style>
