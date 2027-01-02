<template lang="pug">
BaseForm.default-pages-form(@submit='submit', :loading='loading')
  .default-pages-form__group
    .default-pages-form__title {{ $t('chairman.defaultPagesForm.authGroupTitle') }}
    .default-pages-form__grid
      BaseSelect(
        v-model='formData.authorized_default_workspace'
        :options='workspaceOptions'
        :label='$t("chairman.defaultPagesForm.authDesktopLabel")'
        :placeholder='$t("chairman.defaultPagesForm.desktopPlaceholder")'
        @update:model-value='onWorkspaceChange("authorized", $event)'
        :loading='loading'
      )
      BaseSelect(
        v-model='formData.authorized_default_route'
        :options='getRouteOptions(formData.authorized_default_workspace)'
        :label='$t("chairman.defaultPagesForm.authPageLabel")'
        :placeholder='$t("chairman.defaultPagesForm.pagePlaceholder")'
        :disabled='!formData.authorized_default_workspace'
        @update:model-value='onRouteChange("authorized", $event)'
        :loading='loading'
      )

  .default-pages-form__group
    .default-pages-form__title {{ $t('chairman.defaultPagesForm.guestGroupTitle') }}
    .default-pages-form__grid
      BaseSelect(
        v-model='formData.non_authorized_default_workspace'
        :options='guestWorkspaceOptions'
        :label='$t("chairman.defaultPagesForm.guestDesktopLabel")'
        :placeholder='$t("chairman.defaultPagesForm.desktopPlaceholder")'
        @update:model-value='onWorkspaceChange("non_authorized", $event)'
        :loading='loading'
      )
      BaseSelect(
        v-model='formData.non_authorized_default_route'
        :options='getRouteOptions(formData.non_authorized_default_workspace, true)'
        :label='$t("chairman.defaultPagesForm.guestPageLabel")'
        :placeholder='$t("chairman.defaultPagesForm.pagePlaceholder")'
        :disabled='!formData.non_authorized_default_workspace'
        @update:model-value='onRouteChange("non_authorized", $event)'
        :loading='loading'
      )

  template(#footer)
    .default-pages-form__actions
      BaseButton(
        variant='ghost'
        @click='resetForm'
        :loading='loading'
        :disabled='!hasChanges'
      ) {{ $t('chairman.defaultPagesForm.resetLabel') }}
      BaseButton(
        type='submit'
        variant='primary'
        :loading='loading'
        :disabled='!hasChanges'
      ) {{ $t('common.action.save') }}
</template>

<script lang="ts" setup>
import { ref, computed, watch, onMounted } from 'vue'
import { BaseButton, BaseForm, BaseSelect } from '@coopenomics/ui-kit'
import { useSystemStore } from 'src/entities/System/model'
import { useDesktopStore } from 'src/entities/Desktop/model'
import { useUpdateSettings } from '../model'
import { FailAlert, SuccessAlert } from 'src/shared/api'
import { t } from '../../../i18n';

interface Props {
  loading?: boolean
}

withDefaults(defineProps<Props>(), {
  loading: false
})

const emit = defineEmits<{
  submit: []
  success: []
  error: [error: Error]
}>()

// Система настроек
const systemStore = useSystemStore()
const desktopStore = useDesktopStore()
const { updateSettings } = useUpdateSettings()

// Данные формы
const formData = ref({
  authorized_default_workspace: '',
  authorized_default_route: '',
  non_authorized_default_workspace: '',
  non_authorized_default_route: ''
})

// Оригинальные данные для сравнения
const originalData = ref({ ...formData.value })

// Опции рабочих столов
const workspaceOptions = computed(() => {
  const workspaces = desktopStore.currentDesktop?.workspaces || []
  return workspaces.map(workspace => ({
    value: workspace.name,
    label: workspace.title || workspace.name
  }))
})

/** Страница стола для выбора стартовой: именованная и без параметров в пути. */
const isSelectablePage = (child: any): boolean =>
  Boolean(child.name) && typeof child.name === 'string' && !child.path?.includes(':')

/**
 * Столы для гостей (09.12.2026): только те, где есть страница, открытая без
 * входа (`meta.guest`) — её объявляет ядро или приложение. Прежде гостю можно
 * было назначить любую страницу, и гость попадал на служебную.
 */
const guestWorkspaceOptions = computed(() =>
  workspaceOptions.value.filter((option) => {
    if (option.value === originalData.value.non_authorized_default_workspace) return true
    const menu = desktopStore.workspaceMenus.find((m) => m.workspaceName === option.value)
    return (menu?.mainRoute?.children ?? []).some((child: any) => isSelectablePage(child) && child.meta?.guest)
  }),
)

// Проверка наличия изменений
const hasChanges = computed(() => {
  return JSON.stringify(formData.value) !== JSON.stringify(originalData.value)
})

// Получить опции маршрутов для выбранного рабочего стола
const getRouteOptions = (workspaceName: string, guestOnly = false) => {
  if (!workspaceName) return []

  // Получаем маршруты из workspace меню desktop store
  const workspaceMenu = desktopStore.workspaceMenus.find(menu => menu.workspaceName === workspaceName)

  let routes: Array<{value: string, label: string}> = []

  if (workspaceMenu?.mainRoute?.children) {
    // Фильтруем только маршруты с определенными именами (не динамические с параметрами)
    routes = workspaceMenu.mainRoute.children
      .filter((child: any) => isSelectablePage(child) && (!guestOnly || child.meta?.guest))
      .map((child: any) => ({
        value: child.name,
        label: child.meta?.title || child.name
      }))
  }

  // Добавляем глобальные маршруты (signin, signup) для всех рабочих столов
  const globalRoutes = [
    { value: 'signin', label: t('chairman.defaultPagesForm.loginPageName') },
    { value: 'signup', label: t('chairman.defaultPagesForm.registerPageName') }
  ]

  return [...routes, ...globalRoutes]
}

// Загрузка данных при монтировании
onMounted(() => {
  if (systemStore.info?.settings) {
    const settings = systemStore.info.settings
    formData.value = {
      authorized_default_workspace: settings.authorized_default_workspace || '',
      authorized_default_route: settings.authorized_default_route || '',
      non_authorized_default_workspace: settings.non_authorized_default_workspace || '',
      non_authorized_default_route: settings.non_authorized_default_route || ''
    }
    originalData.value = { ...formData.value }
  }
})

// Обработчики изменений
const toOptionValue = (value: string | number | null | undefined): string =>
  value === null || value === undefined ? '' : String(value)

const onWorkspaceChange = (type: 'authorized' | 'non_authorized', value: string | number | null) => {
  const nextValue = toOptionValue(value)
  if (type === 'authorized') {
    formData.value.authorized_default_workspace = nextValue
    // Сбрасываем маршрут при изменении рабочего стола
    formData.value.authorized_default_route = ''
  } else {
    formData.value.non_authorized_default_workspace = nextValue
    formData.value.non_authorized_default_route = ''
  }
}

const onRouteChange = (type: 'authorized' | 'non_authorized', value: string | number | null) => {
  const nextValue = toOptionValue(value)
  if (type === 'authorized') {
    formData.value.authorized_default_route = nextValue
  } else {
    formData.value.non_authorized_default_route = nextValue
  }
}

// Сброс формы
const resetForm = () => {
  formData.value = { ...originalData.value }
}

// Отправка формы
const submit = async () => {
  if (!hasChanges.value) return

  emit('submit')

  try {
    await updateSettings({
      authorized_default_workspace: formData.value.authorized_default_workspace,
      authorized_default_route: formData.value.authorized_default_route,
      non_authorized_default_workspace: formData.value.non_authorized_default_workspace,
      non_authorized_default_route: formData.value.non_authorized_default_route,
    })

    // Обновляем оригинальные данные
    originalData.value = { ...formData.value }

    SuccessAlert(t('chairman.defaultPagesForm.successMessage'))
    emit('success')

  } catch (error: any) {
    console.error('Ошибка сохранения настроек:', error)
    FailAlert(error)
    emit('error', error)
  }
}

// Следим за изменениями в desktopStore для обновления опций
watch(() => desktopStore.currentDesktop?.workspaces, () => {
  // Опции рабочих столов обновятся автоматически через computed
}, { deep: true })
</script>

<style scoped>
.default-pages-form {
  width: 100%;
}

.default-pages-form__group {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.default-pages-form__group + .default-pages-form__group {
  padding-top: var(--p-4);
  border-top: 1px solid var(--p-line);
}

.default-pages-form__title {
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}

.default-pages-form__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--p-3) var(--p-4);
}

.default-pages-form__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--p-2);
  padding-top: var(--p-3);
  border-top: 1px solid var(--p-line);
}

@media (max-width: 720px) {
  .default-pages-form__grid {
    grid-template-columns: 1fr;
  }
}
</style>
