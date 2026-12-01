<template lang="pug">
.extension-info
  .extension-info__head
    h2.extension-info__title {{ extension.title }}
    span.badge.badge--pos(v-if='extension.is_installed && extension.enabled')
      q-icon(name='check' size='14px')
      | {{ $t('extensionInfo.extensionInfo.installedBadge') }}
    span.badge.badge--warn(v-else-if='extension.is_installed && !extension.enabled')
      q-icon(name='pause' size='14px')
      | {{ $t('extensionInfo.extensionInfo.disabledBadge') }}
    span.badge.badge--warn(v-else-if='!extension.is_available')
      q-icon(name='construction' size='14px')
      | {{ $t('extensionInfo.extensionInfo.inDevelopmentBadge') }}

  AppReadme(:source='String(extension.readme ?? "")', drop-title)
</template>

<script lang="ts" setup>
import type { IExtension } from 'src/entities/Extension/model/types';
import { AppReadme } from 'src/shared/ui/AppReadme';

interface Props {
  extension: IExtension;
}

defineProps<Props>();
</script>

<style scoped lang="scss">
.extension-info__head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-3, 12px);
  margin-bottom: var(--p-5, 20px);
}

.extension-info__title {
  margin: 0;
  // Quasar задаёт h2 высоту строки 3.75rem — над названием был лишний отступ
  line-height: var(--p-lh-h1);
  font-size: var(--p-fs-h1, 24px);
  font-weight: 700;
  letter-spacing: var(--p-ls-h1, -0.01em);
  color: var(--p-ink);
}

</style>
