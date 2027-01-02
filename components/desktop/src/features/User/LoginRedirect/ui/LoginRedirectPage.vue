<template lang="pug">
AuthSplit(
  :eyebrow='coopTitle',
  :title='LOGIN_PANE.title',
  :lead='LOGIN_PANE.lead',
  :quote='LOGIN_PANE.quote',
  :step-eyebrow='$t("user.loginRedirect.eyebrow")',
  :heading='title',
  :text='subtitle'
)
  template(#actions)
    AuthActions
  template(#pane-foot)
    | {{ $t('registrator.signInPage.notMemberPrompt') }}
    |
    a.auth-link(href='#', @click.prevent='goToSignUp') {{ $t('registrator.signInPage.joinCoopAction') }}
  LoginForm(@step-change='step = $event')
  template(#foot)
    a.auth-link(href='#', @click.prevent='goToRecover') {{ $t('registrator.signInPage.lostKeyPrompt') }}
    a.auth-link(href='#', @click.prevent='goToSignUp') {{ $t('registrator.signInPage.noAccountPrompt') }}
</template>

<script lang="ts" setup>
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { LoginForm } from 'src/features/User/LoginUser/ui/LoginForm';
import { LOGIN_PANE, useLoginStepHeading } from 'src/features/User/LoginUser';
import { AuthActions } from 'src/widgets/Registrator/AuthActions';
import { useSessionStore } from 'src/entities/Session';
import { useSystemStore } from 'src/entities/System/model';
import { AuthSplit } from 'src/shared/ui/layout/AuthSplit';
import { setSsrStatus } from 'src/shared/lib/ssr/setSsrStatus';
import { t } from 'src/shared/i18n';

// Страница входа вместо запрошенной при серверном рендере — честный 401.
setSsrStatus(401);

const router = useRouter();
const session = useSessionStore();
const systemStore = useSystemStore();
const coopTitle = computed(() => systemStore.cooperativeDisplayName);

const { step, title, subtitle } = useLoginStepHeading({
  title: t('user.loginRedirect.title'),
  subtitle: t('user.loginRedirect.subtitle'),
});

// Если сессия уже активна (возврат по кнопке браузера или старая закладка) — ведём на рабочий стол.
onMounted(() => {
  if (session.isAuth && session.isFullyActive) {
    void router.replace({ name: 'index' });
  }
});

function goToRecover(): void {
  void router.push({ name: 'recover', params: { coopname: systemStore.info.coopname } });
}

function goToSignUp(): void {
  void router.push({ name: 'signup', params: { coopname: systemStore.info.coopname } });
}
</script>
