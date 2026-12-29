<template lang="pug">
div
  BaseButton(variant='primary', @click='show = true')
    template(#icon-left)
      q-icon(name='add', size='18px')
    | {{ $t('decision.createProjectFreeDecisionButton.openButton') }}

  BaseDialog(
    v-model='show',
    :title='$t("decision.createProjectFreeDecisionButton.title")',
    size='xl',
    :close-on-backdrop='false',
    :close-on-escape='false'
  )
    BaseForm.create-project-form(ref='formRef', @submit='submit')
      BaseInput(
        v-model='createProjectInput.title'
        :label='$t("decision.createProjectFreeDecisionButton.titleLabel")'
        stack-label
        counter
        :maxlength='200'
        autocomplete='off'
      )
      BaseInput(
        v-model='createProjectInput.question'
        :label='$t("decision.createProjectFreeDecisionButton.questionLabel")'
        stack-label
        type='textarea'
        :rows='4'
        autogrow
        :rules='[val => notEmpty(val)]'
        autocomplete='off'
      )
      BaseInput(
        v-model='createProjectInput.decision'
        :label='$t("decision.createProjectFreeDecisionButton.decisionLabel")'
        stack-label
        type='textarea'
        :rows='4'
        autogrow
        :rules='[val => notEmpty(val)]'
        autocomplete='off'
      )

    template(#footer)
      BaseButton(
        variant='ghost'
        :disabled='isSubmitting'
        @click='clear'
      ) {{ $t('common.action.cancel') }}
      BaseButton(
        variant='primary'
        :loading='isSubmitting'
        :disabled='isLoading'
        @click='submit'
      ) {{ $t('common.action.create') }}
</template>

<script lang="ts" setup>
import { BaseButton, BaseDialog, BaseForm, BaseInput } from '@coopenomics/ui-kit';
import { ref } from 'vue';
import { useCreateProjectOfFreeDecision } from '../model';
import { extractGraphQLErrorMessages, FailAlert, SuccessAlert } from 'src/shared/api';
import { notEmpty } from 'src/shared/lib/utils';
import { useSessionStore } from 'src/entities/Session';
import { useSystemStore } from 'src/entities/System/model';
import { t } from 'src/shared/i18n';

const show = ref(false)
const isSubmitting = ref(false)
const isLoading = ref(false)
const formRef = ref<{ validate: () => Promise<boolean> } | null>(null)
const {createProjectInput, createProject} = useCreateProjectOfFreeDecision()
const session = useSessionStore()
const system = useSystemStore()

const submit = async (): Promise<void> => {
  if (isSubmitting.value || isLoading.value) return
  const valid = (await formRef.value?.validate()) ?? true
  if (!valid) return
  await create()
}

const create = async () => {
  try {
    isSubmitting.value = true
    await createProject(system.info.coopname, session.username)
    isSubmitting.value = false
    show.value = false
    SuccessAlert(t('decision.createProjectFreeDecisionButton.success'))
    createProjectInput.value.title = ''
    createProjectInput.value.question = ''
    createProjectInput.value.decision = ''
  } catch(e){
    isSubmitting.value = false
    FailAlert(t('decision.createProjectFreeDecisionButton.error', { message: extractGraphQLErrorMessages(e) }))
  }

}

const clear = () => {
  show.value = false
}

</script>
