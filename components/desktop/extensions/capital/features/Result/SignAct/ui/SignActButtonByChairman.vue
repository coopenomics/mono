<template lang="pug">
BaseButton(
  variant='primary',
  size='sm',
  :loading='isLoading',
  @click.stop='handleSignAct'
) {{ $t('capital.signActButtonByChairman.label') }}
</template>

<script setup lang="ts">
import { useSignAct } from '../model';
import { FailAlert, SuccessAlert } from 'src/shared/api/alerts';
import { BaseButton } from '@coopenomics/ui-kit';
import type { ISegment } from 'app/extensions/capital/entities/Segment/model';
import { t } from '../../../../i18n';

interface Props {
  segment: ISegment;
  coopname: string;
}

const props = defineProps<Props>();

/** Вторая подпись закрывает акт — список перечитывает строку */
const emit = defineEmits<{ signed: [] }>();

const { signActAsChairman, isLoading } = useSignAct();

/**
 * Обработчик подписания акта председателем (вторая подпись).
 * Председатель накладывает свою подпись на уже подписанный участником акт.
 */
const handleSignAct = async () => {
  try {
    await signActAsChairman(props.segment, props.coopname);
    SuccessAlert(t('capital.signActButtonByChairman.success'));
    emit('signed');
  } catch (error) {
    FailAlert(error);
  }
};
</script>
