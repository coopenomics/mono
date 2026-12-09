<template lang="pug">
//- Вид маршрута, который хранит страницы-списки между переходами (слово
//- владельца 09.12.2026): пайщик открывает запись и по «Назад» возвращается к
//- тем же вкладке, отбору, дочитанным строкам и прокрутке. Список отмечает
//- признак маршрута `meta.keepAlive`; прочие страницы создаются заново, как
//- прежде. Хранится не больше пяти страниц — самая давняя закрывается.
router-view(v-slot='{ Component }')
  KeepAlive(:include='keptPages', :max='KEPT_PAGES_MAX')
    component(:is='Component')
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { keptPageNames } from './keptPages';

const KEPT_PAGES_MAX = 5;

const router = useRouter();
const route = useRoute();

// Маршруты приложений и расширений стол добавляет после запуска — перечень
// перечитывается при переходе.
const keptPages = computed(() => {
  void route.fullPath;
  return keptPageNames(router.getRoutes());
});
</script>
