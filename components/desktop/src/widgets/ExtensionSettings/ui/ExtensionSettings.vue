<template lang="pug">
.extension-settings
  q-form(ref='formRef')
    EmptyState(
      v-if='isEmpty',
      :title='$t("extensionSettings.extensionSettings.emptyTitle")',
      :body='$t("extensionSettings.extensionSettings.emptyBody")'
    )
      template(#icon)
        q-icon(name='settings', size='24px')

    .extension-settings__form(v-else)
      ZodForm(
        :schema='schema',
        :model-value='config',
        @update:model-value='$emit("update:config", $event)'
      )
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { ZodForm } from 'src/shared/ui/ZodForm';
import { EmptyState } from '@coopenomics/ui-kit';
import { isExtensionSchemaEmpty } from 'src/shared/lib/utils';

interface Props {
  schema?: any;
  config: any;
  formRef?: any;
}

const props = defineProps<Props>();

const isEmpty = computed(() => isExtensionSchemaEmpty(props.schema));
</script>

<style lang="scss" scoped>
.extension-settings {
  max-width: 760px;
}

.extension-settings__form {
  padding-top: var(--p-2, 8px);
}
</style>
