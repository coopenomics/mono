<template lang="pug">
//- Содержание вопроса совета от приложения процесса через общий реестр
//- `processContentRegistry`: ядро запрашивает сведения по хэшу процесса
//- из метаданных заявления и рендерит единую карточку фактов.
ProcessContent(
  v-if='resolved',
  :coopname='coopname',
  :process-hash='resolved.hash',
  :process-type='resolved.processType'
)
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { IAgenda } from 'src/entities/Agenda/model';
import { useSystemStore } from 'src/entities/System/model';
import { ProcessContent } from 'src/widgets/Process/ProcessContentCard';

/**
 * Связка типа решения совета с типом процесса в `processContentRegistry`
 * и полем хэша в метаданных заявления.
 */
const PROCESS_BY_DECISION_TYPE: Record<string, { processType: string; hashKey: string }> = {
  createresult: { processType: 'p.cap.rid', hashKey: 'result_hash' },
  createpgprp: { processType: 'p.cap.prop', hashKey: 'property_hash' },
};

const props = defineProps<{ agenda: IAgenda }>();
const { info } = useSystemStore();

const coopname = computed(() => props.agenda.table?.coopname || info.coopname);

const resolved = computed(() => {
  const type = props.agenda.table?.type;
  if (!type) return null;
  const spec = PROCESS_BY_DECISION_TYPE[type];
  if (!spec) return null;

  const rawMeta = props.agenda.table?.statement?.meta as unknown;
  if (!rawMeta) return null;
  try {
    const meta = (typeof rawMeta === 'string' ? JSON.parse(rawMeta) : rawMeta) as Record<string, unknown>;
    const hash = meta[spec.hashKey];
    if (typeof hash !== 'string' || !hash.trim()) return null;
    return { processType: spec.processType, hash: hash.trim() };
  } catch {
    return null;
  }
});
</script>
