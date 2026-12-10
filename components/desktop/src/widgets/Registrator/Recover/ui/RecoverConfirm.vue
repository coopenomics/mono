<template>
  <AuthSplit
    :eyebrow="coopTitle"
    :title="$t('registrator.recoverConfirm.title')"
    :lead="$t('registrator.recoverConfirm.lead')"
    :quote="$t('registrator.recoverConfirm.quote')"
    :step-eyebrow="$t('registrator.recoverConfirm.stepEyebrow')"
    :heading="$t('registrator.recoverConfirm.heading')"
    :text="$t('registrator.recoverConfirm.text')"
  >
    <template v-if="$slots.actions" #actions>
      <slot name="actions" />
    </template>
    <template v-if="$slots['pane-foot']" #pane-foot>
      <slot name="pane-foot" />
    </template>
    <div v-if="finishing" class="recover-confirm__finishing">
      <q-spinner size="2em" color="primary" />
      <span class="recover-confirm__label">{{ $t('registrator.recoverConfirm.finishingLabel') }}</span>
    </div>

    <BaseForm v-else :loading="loading" :error="errorMessage" @submit="submit">
      <BaseBanner v-if="email" variant="neutral"> {{ $t('registrator.recoverConfirm.recoveringForLabel') }} {{ email }}
      </BaseBanner>

      <div v-if="twoFactorRequired" class="recover-confirm__field">
        <span class="recover-confirm__label">{{ $t('registrator.recoverConfirm.totpLabel') }}</span>
        <OtpInput v-model="totp" :length="6" :error="totpError" />
      </div>

      <BaseInput
        v-model="newPassword"
        :label="$t('registrator.recoverConfirm.newPasswordLabel')"
        type="password"
        autocomplete="new-password"
        :hint="PASSWORD_POLICY_HINT"
        :error="passwordError"
        required
      />
      <BaseInput
        v-model="repeatPassword"
        :label="$t('registrator.recoverConfirm.repeatPasswordLabel')"
        type="password"
        autocomplete="new-password"
        :error="repeatError"
        required
      />

      <BaseButton
        type="submit"
        variant="primary"
        block
        :loading="loading"
        :disabled="!isValid"
      > {{ $t('registrator.recoverConfirm.submit') }} </BaseButton>
    </BaseForm>
    <template v-if="$slots.footer" #foot>
      <slot name="footer" />
    </template>
  </AuthSplit>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { AuthV2ErrorCode, PASSWORD_POLICY_HINT, passwordPolicyErrors } from '@coopenomics/auth';
import { useRecoverAccess } from 'src/features/User/RecoverAccess';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { goToReturnAfterAuth } from 'src/shared/lib/navigation';
import { runRemotePass } from 'src/processes/init-installed-extensions/remote-pass';
import { clearAppSessionTokens } from 'src/widgets/IsolatedAppFrame/model/app-session';
import { loadUserContext } from 'src/processes/init-wallet/loadUserContext';
import { useSessionStore } from 'src/entities/Session';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { AuthSplit } from 'src/shared/ui/layout/AuthSplit';
import { useSystemStore } from 'src/entities/System/model';
import { BaseBanner } from '@coopenomics/ui-kit';
import { OtpInput } from 'src/shared/ui/domain/OtpInput';
import { t } from 'src/shared/i18n';

const props = defineProps<{
  /** Одноразовый токен восстановления из ссылки письма. */
  token: string;
  /** Coopname кооператива — для возврата на вход после успеха. */
  coopname: string;
}>();

const router = useRouter();
const systemStore = useSystemStore();
const coopTitle = computed(() => systemStore.cooperativeDisplayName);
const { confirmRecovery, loadRecoveryContext } = useRecoverAccess();

// Почту и необходимость второго фактора отдаёт сервер по токену ссылки: пайщик их
// не вводит. Раньше почту спрашивали, хотя сервер её знает, а код просили у всех —
// у того, кто 2FA не подключал, экран упирался в тупик (владелец 03.09.2026).
const email = ref('');
const twoFactorRequired = ref(false);
// Восстановление прошло, идёт вход и переход. Форму с этого момента не показываем
// вообще: она успевала вернуться на экран, пока guard ждал загрузки данных, и заново
// ругалась на уже сожжённый токен (владелец 04.09.2026).
const finishing = ref(false);
const totp = ref('');
const newPassword = ref('');
const repeatPassword = ref('');
const loading = ref(false);
const errorMessage = ref('');

const isValidTotp = computed(() => !twoFactorRequired.value || totp.value.length === 6);
const isValidPassword = computed(
  () => passwordPolicyErrors(newPassword.value).length === 0,
);
const passwordsMatch = computed(
  () => !!repeatPassword.value && repeatPassword.value === newPassword.value,
);

const totpError = computed(() =>
  totp.value && totp.value.length !== 6 ? t('registrator.recoverConfirm.totpLengthError') : '',
);
const passwordError = computed(() =>
  newPassword.value ? passwordPolicyErrors(newPassword.value).join(', ') : '',
);
const repeatError = computed(() =>
  repeatPassword.value && !passwordsMatch.value ? t('registrator.recoverConfirm.passwordMismatchError') : '',
);

const isValid = computed(
  () =>
    !!email.value &&
    isValidTotp.value &&
    isValidPassword.value &&
    passwordsMatch.value,
);

// realtime: нет источника — восстановление доступа по разовой ссылке, открывается без входа.
onMounted(async () => {
  try {
    const ctx = await loadRecoveryContext(props.token);
    email.value = ctx.email;
    twoFactorRequired.value = ctx.twoFactorRequired;
  } catch (e: any) {
    // Уже подтвердили и уходим — токен законно сожжён, ошибку не показываем.
    if (finishing.value) return;
    // Протухшая или чужая ссылка: форму показывать не на чем — говорим прямо.
    errorMessage.value =
      e?.message || t('registrator.recoverConfirm.linkExpiredError');
  }
});

/**
 * Довести пайщика до кабинета после того, как сессия CoopID уже построена.
 *
 * Один в один пост-логин обычного входа (`finishLogin` в LoginForm): сначала
 * перезагрузить рабочий стол под новую сессию — именно `loadDesktop` регистрирует
 * маршруты кооператива в роутере, — затем выбрать рабочий стол и перейти на его
 * страницу по умолчанию. Без этого шага любой переход упирался в стену: `/:coopname`
 * матчился в NotFound (маршрута ещё нет), а `/` показывал пустой index — там
 * буквально пустой div, в кабинет с него уводит guard, которому тоже нужен уже
 * загруженный стол (владелец 04.09.2026, две итерации подряд).
 *
 * Переход роутером, без перезапуска приложения: сессия живёт в этом же контексте.
 */
async function enterDesktop(): Promise<void> {
  const session = useSessionStore();
  const desktops = useDesktopStore();

  // Тот же контекст пайщика, что поднимает фоновый init-wallet при обычном старте:
  // учётная запись + кошелёк принятого советом. Зовём общий шаг, а не свою копию —
  // копия уже разошлась однажды (аккаунт грузили, кошелёк нет) и в левом меню пропадала
  // карточка пайщика с кнопкой выхода. Без него же isRegistrationComplete всегда false,
  // и пайщика уносило на регистрацию, а кабинет догонял секундами позже.
  // Сбой загрузки контекста и «пайщик ещё не вступил» — РАЗНЫЕ вещи, и путать их
  // нельзя. `isRegistrationComplete` — это просто «в контексте есть учётная запись
  // пайщика»; когда контекст не приехал, признак тоже false, и принятого пайщика
  // уносило на «Вступить в пайщики» поверх его же кабинета. Ровно это увидел
  // `pgrzosdeyuwg` 08.09.2026: слева меню Стола Пайщика, по центру — предложение
  // вступить, а сам он в цепи принят ещё в 2024 году. Поэтому ошибку не глотаем:
  // не смогли спросить, кто перед нами, — отправляем на вход, а не в регистрацию.
  try {
    await loadUserContext();
  } catch (e) {
    console.warn('[BOOTRACE] не удалось поднять контекст пайщика после восстановления:', e);
    errorMessage.value =
      t('registrator.recoverConfirm.contextFailError');
    await router.push({ name: 'signin', params: { coopname: props.coopname } });
    return;
  }

  if (!session.isRegistrationComplete) {
    await router.push({ name: 'signup', params: { coopname: props.coopname } });
    return;
  }

  // Данные пайщика уже на руках — снимаем флаг ожидания. Иначе навигационный guard
  // видит isAuth && !loadComplete и КРУТИТ ЦИКЛ ДО 5 СЕКУНД, ожидая init-wallet, который
  // в сценарии восстановления не запускается вовсе: маршрут всё это время не меняется
  // (владелец 04.09.2026, «форма зависает»).
  session.loadComplete = true;

  clearAppSessionTokens();
  try {
    await desktops.loadDesktop();
  } catch (e) {
    console.warn('[BOOTRACE] не удалось перезагрузить стол после восстановления:', e);
  }
  try {
    await runRemotePass(router);
  } catch (e) {
    console.warn('[BOOTRACE] не удалось обновить столы приложений после восстановления:', e);
  }
  if (goToReturnAfterAuth(router)) {
    desktops.setWorkspaceChanging(false);
    return;
  }
  desktops.selectDefaultWorkspace(true);

  // Переход ждём сами, а не через goToDefaultPage: тот снимает общий лоадер по таймеру
  // 500 мс, не дожидаясь навигации. Если маршрута по умолчанию нет (пайщика не принял
  // совет — стол не даёт ему видимых страниц), уходим на корень: его guard с загруженным
  // столом доведёт до регистрации.
  const target = desktops.getDefaultPageRoute() ?? { name: 'index' };
  await router.push(target);
  desktops.setWorkspaceChanging(false);
}

const submit = async (): Promise<void> => {
  if (!isValid.value) return;
  loading.value = true;
  errorMessage.value = '';

  // Прячем форму сразу по нажатию: дальше идут Argon2, confirm, вход и handshake — это
  // секунды. Прежний вариант поднимал общий isWorkspaceChanging, но его снимает
  // goToDefaultPage по таймеру 500 мс, не дожидаясь навигации, — форма возвращалась на
  // экран раньше, чем менялся маршрут. Своё состояние компонента от чужих таймеров не
  // зависит и снимается только вместе с ним.
  finishing.value = true;
  try {
    await confirmRecovery({
      email: email.value,
      token: props.token,
      totp: twoFactorRequired.value ? totp.value : undefined,
      newPassword: newPassword.value,
    });
    SuccessAlert(t('registrator.recoverConfirm.successMessage'));
    await enterDesktop();
  } catch (e: any) {
    // Ключ уже сменён, а войти следом не удалось: ссылка одноразовая и сожжена,
    // повторять здесь нечего. Оставлять пайщика на этой форме — тупик, уводим на
    // обычный вход новым паролём (владелец 03.09.2026).
    if (e?.code === AuthV2ErrorCode.RecoveryDoneLoginFailed) {
      SuccessAlert(t('registrator.recoverConfirm.passwordChangedMessage'));
      await router.push({ name: 'signin', params: { coopname: props.coopname } });
      return;
    }
    // Ссылка цела, ключ не тронут — возвращаем форму с сообщением.
    finishing.value = false;
    errorMessage.value =
      e?.message || t('registrator.recoverConfirm.genericError');
    FailAlert(e);
  } finally {
    loading.value = false;
  }
};
</script>

<style scoped>
.recover-confirm__finishing {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--p-3, 12px);
  padding: var(--p-6, 24px) 0;
}
.recover-confirm__field {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
}
.recover-confirm__label {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}
</style>
