<template lang="pug">
BaseButton(
  v-if='mini',
  variant='ghost',
  size='sm',
  icon-only,
  :loading='loading',
  :aria-label='$t("capital.refreshSegmentButton.ariaLabel")',
  @click.stop='handleRefreshSegment'
)
  template(#icon-left)
    q-icon(name='refresh', size='18px')
  q-tooltip(anchor='bottom middle', self='top middle') {{ $t('capital.refreshSegmentButton.label') }}

BaseButton(
  v-else,
  variant='primary',
  :loading='loading',
  @click.stop='handleRefreshSegment'
) {{ $t('capital.refreshSegmentButton.label') }}
</template>

<script setup lang="ts">
import { ref, computed } from 'vue';
import { useRefreshSegment } from '../model';
import { FailAlert } from 'src/shared/api/alerts';
import type { ISegment } from 'app/extensions/capital/entities/Segment/model';
import { useSystemStore } from 'src/entities/System/model';
import type { IRefreshSegmentProps } from '../model';
import { BaseButton } from '@coopenomics/ui-kit';

interface Props {
  segment: ISegment;
  /** Компактная иконка для строк списка участников */
  mini?: boolean;
}

const props = defineProps<Props>();

/** Пересчёт меняет стоимость доли — список обязан перечитать строку */
const emit = defineEmits<{ refreshed: [] }>();

const { info } = useSystemStore();

const refreshProps = computed<IRefreshSegmentProps>(() => ({
  segment: props.segment,
  coopname: info.coopname,
}));

const { refreshSegmentAndUpdateStore, refreshSegmentInput } =
  useRefreshSegment(refreshProps);
const loading = ref(false);

const handleRefreshSegment = async () => {
  loading.value = true;
  try {
    await refreshSegmentAndUpdateStore(refreshSegmentInput.value);
    emit('refreshed');
  } catch (error) {
    FailAlert(error);
  } finally {
    loading.value = false;
  }
};
</script>
