<template lang="pug">
q-page.payments-page
  ParticipantContextBar.q-mb-md(
    v-if='routeUsername',
    :username='routeUsername',
    :from='fromOrigin',
    @clear='clearParticipantFilter'
  )
  //- Опциональный параметр маршрута :username? фильтрует реестр по владельцу
  //- платежа (приходим так из детали расхода или из карточки пайщика).
  ListOfPaymentsWidget(:username='routeUsername', :read-only='!canConfirm')
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ParticipantContextBar } from 'src/entities/Account';
import { ListOfPaymentsWidget } from 'src/widgets/Cooperative/Payments';
import { useDesktopStore } from 'src/entities/Desktop';

const route = useRoute();
const router = useRouter();
const routeUsername = computed(() => (route.params.username as string) || undefined);
const fromOrigin = computed(() => (typeof route.query.from === 'string' ? route.query.from : undefined));

const clearParticipantFilter = (): void => {
  void router.replace({
    name: route.name ?? 'cashier-payments',
    params: { coopname: route.params.coopname },
  });
};

// Подтверждают оплату председатель и кассир; совет реестр читает. Реестр
// стоит на столе совета и на столе кассира — право берётся у того стола,
// на котором открыта страница.
const desktop = useDesktopStore();
const workspace = computed(() => desktop.workspaceNameFromRoute(route.matched.map((record) => record.name)) ?? 'soviet');
const canConfirm = computed(() => desktop.hasGrant(workspace.value, 'Payment:confirm'));
</script>

<style lang="scss" scoped>
/* Поля страницы как в реестре пайщиков — таблица сама обрамлена (.table-wrap) */
.payments-page {
  padding: var(--p-6, 24px);
}

@media (max-width: 768px) {
  .payments-page {
    padding: var(--p-4, 16px);
  }
}
</style>
