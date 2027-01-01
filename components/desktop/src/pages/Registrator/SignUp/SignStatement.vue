<template lang="pug">
div(v-show='store.isStep("SignStatement")')
    div(v-if='onSign')
      Loader(:text='loadingText')

    div(v-else)
      // Контейнер, внутри которого класс Canvas создаёт <canvas>
      .signature-container(
        v-if='!onSign',
        ref='around'
        :class='{ "signature-started": signatureStarted }'
      )
        p.signature-hint {{ $t('registrator.signStatement.hint') }}
      .signature-actions
        BaseButton(variant='ghost', @click='store.prev()')
          template(#icon-left)
            q-icon(name='arrow_back', size='16px')
          | {{ $t('registrator.signStatement.back') }}

        BaseButton(variant='secondary', @click='clearCanvas') {{ $t('registrator.signStatement.clear') }}

        BaseButton(variant='primary', @click='setSignature') {{ $t('registrator.signStatement.submit') }}
</template>

<script lang="ts" setup>
import { ref, onBeforeUnmount, watch, nextTick } from 'vue';
import { FailAlert } from 'src/shared/api';
import { Loader } from 'src/shared/ui/Loader';
import { useRegistratorStore } from 'src/entities/Registrator';
import { useCreateUser } from 'src/features/User/CreateUser';
import { BaseButton } from '@coopenomics/ui-kit';

// Импортируем класс
import { Classes } from '@coopenomics/sdk';
import { client } from 'src/shared/api/client';
import { t } from 'src/shared/i18n';

const store = useRegistratorStore();
const createUser = useCreateUser();

const around = ref<HTMLElement | null>(null);
const onSign = ref(false);
const loadingText = ref('');
const signatureStarted = ref(false);

// Экземпляр Canvas
let canvasClass: Classes.Canvas | null = null;

/**
 * Инициализация Canvas с задержкой
 */
const initCanvas = () => {
  // timing: animation — холст берёт размер контейнера, ждём, пока Quasar завершит рендеринг шага
  setTimeout(() => {
    if (around.value) {
      canvasClass = new Classes.Canvas(around.value, {
        lineWidth: 5,
        strokeStyle: getComputedStyle(document.documentElement).getPropertyValue('--q-primary').trim() || '#1976d2',
      });

      // Добавляем обработчик первого взаимодействия
      const canvas = canvasClass.canvas;
      const startSignature = () => {
        signatureStarted.value = true;
        canvas.removeEventListener('mousedown', startSignature);
        canvas.removeEventListener('touchstart', startSignature);
      };

      canvas.addEventListener('mousedown', startSignature);
      canvas.addEventListener('touchstart', startSignature);
    }
  }, 200);
};

/**
 * Следим за текущим шагом
 * Используем immediate: true вместо отдельного onMounted
 */
// realtime: нет источника — холст рукописной подписи заявления, данных с сервера не читает.
watch(
  () => store.state.step,
  (newStep) => {
    if (newStep === store.steps.SignStatement) {
      signatureStarted.value = false;
      nextTick(() => initCanvas());
    }
  },
  { immediate: true }
);

/**
 * При размонтировании снимаем слушатели
 */
onBeforeUnmount(() => {
  canvasClass?.destroy();
});

/**
 * Очистка холста
 */
const clearCanvas = () => {
  canvasClass?.clearCanvas();
  signatureStarted.value = false;

  // Переустанавливаем обработчики событий после очистки
  if (canvasClass?.canvas) {
    const canvas = canvasClass.canvas;
    const startSignature = () => {
      signatureStarted.value = true;
      canvas.removeEventListener('mousedown', startSignature);
      canvas.removeEventListener('touchstart', startSignature);
    };

    canvas.addEventListener('mousedown', startSignature);
    canvas.addEventListener('touchstart', startSignature);
  }
};

/**
 * Получение подписи + проверка пустоты
 */
const setSignature = async () => {
  if (!canvasClass) {
    FailAlert(t('registrator.signStatement.signatureRequiredError'));
    return;
  }

  const sign = canvasClass.getSignature();
  // Проверим, есть ли хоть один ненулевой пиксель
  const ctx = canvasClass.ctx;
  const { width, height } = canvasClass.canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  const isEmpty = !data.some((channel) => channel !== 0);

  if (!sign || isEmpty) {
    FailAlert(t('registrator.signStatement.signatureRequiredError'));
    return;
  }

  try {
    onSign.value = true;
    store.state.signature = sign;

    // Ключа в состоянии вступления нет, когда его продолжают на другом устройстве
    // после входа по паролю: подпись тогда берёт ключ сессии (signDocument).
    if (store.state.account.private_key) client.Document.setWif(store.state.account.private_key);

    // Подписываем все документы регистрации динамически
    await createUser.signAllRegistrationDocuments((msg) => {
      loadingText.value = msg;
    });

    loadingText.value = t('registrator.signStatement.signingLoading');
    await createUser.signStatement();

    // Отправка
    await createUser.sendStatementAndAgreements();

    loadingText.value = '';
    onSign.value = false;
    store.next();
  } catch (err: any) {
    onSign.value = false;
    FailAlert(err);
  }
};
</script>

<style scoped>
/* Canon-вариант контейнера подписи: dashed-рамка по canon-линии,
   surface-2 фон, никаких glow/shadow и hover-ужесточения. */
.signature-container {
  min-height: 220px;
  padding: var(--p-4, 16px);
  border: 1.5px dashed var(--p-line-2, var(--p-line));
  border-radius: var(--p-r-sm, 8px);
  background: var(--p-surface-2);
  position: relative;
  transition: border-color 0.2s ease;
}

.signature-container:hover {
  border-color: var(--p-primary);
}

.signature-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-3, 12px);
  margin-top: var(--p-5, 20px);
}

/* Подсказка-метка по центру, спокойный canon-fill.
   Pointer-events отключены — клики идут на canvas сквозь подсказку. */
.signature-hint {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  margin: 0;
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
  text-align: center;
  pointer-events: none;
  user-select: none;
  transition: opacity 0.25s ease;
}

/* После начала подписи подсказка исчезает плавно. */
.signature-container.signature-started .signature-hint {
  opacity: 0;
}
</style>
