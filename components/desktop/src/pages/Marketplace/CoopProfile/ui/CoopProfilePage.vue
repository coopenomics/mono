<script lang="ts" setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { FailAlert } from 'src/shared/api';
import { useFirstLoad } from 'src/shared/lib/composables';
import { marketLiveTables } from 'src/shared/lib/marketplace';
import { useLiveReload } from 'src/shared/lib/realtime';
import { BaseButton } from '@coopenomics/ui-kit';
import { AvatarUpload } from 'src/features/User/Avatar';
import { removeCooperativeLogo, uploadCooperativeLogo } from 'src/features/Cooperative/Logo';
import { PageHint } from 'src/shared/ui/domain';
import {
  loadSupplierProfile,
  updateCooperativeProfile,
  type MarketplaceSupplierProfileView,
} from 'src/entities/MarketplaceSupplierProfile';
import { SupplierProfileForm } from 'src/widgets/Marketplace/SupplierProfileForm';

/**
 * Профиль кооператива на столе администратора. Кооператив — поставщик
 * имущества со своего склада: заказчик открывает этот профиль с карточек
 * «со склада». Сверху шапка глазами заказчика, под ней форма правки.
 */
const route = useRoute();
const router = useRouter();

const coopname = computed(() => String(route.params.coopname ?? ''));
const profile = ref<MarketplaceSupplierProfileView | null>(null);
const logoUrl = ref<string | null>(null);
const loading = ref(true);
const firstLoad = useFirstLoad(loading);

watch(
  () => profile.value?.avatar_url,
  (url) => {
    logoUrl.value = url ?? null;
  },
  { immediate: true },
);

function onLogoChanged(url: string | null): void {
  logoUrl.value = url;
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    profile.value = await loadSupplierProfile(coopname.value);
  } catch (e) {
    FailAlert(e);
  } finally {
    loading.value = false;
  }
}

function onSaved(saved: MarketplaceSupplierProfileView): void {
  profile.value = saved;
}

function openProfile(): void {
  void router.push({
    name: 'marketplace-admin-supplier-profile',
    params: { coopname: coopname.value, account: coopname.value },
  });
}

// Профиль может править другой администратор; отзывы и предложения меняются
// без участия этой страницы — шапка подхватывает всё сама.
useLiveReload(marketLiveTables('supplier', 'review', 'offer'), () => {
  if (!loading.value) void load();
});

onMounted(load);
</script>

<template lang="pug">
q-page.coop-profile(role="region", :aria-label="$t('marketplace.coopProfilePage.ariaLabel')")
  PageHint(storage-key="mp:coop-profile:banner-dismissed")
    | {{ $t('marketplace.coopProfilePage.hint') }}

  .coop-profile__skeleton(v-if="firstLoad")
    q-skeleton(type="rect", height="260px")
    q-skeleton(type="rect", height="320px")

  template(v-else)
    SupplierProfileForm(:profile="profile", :save="updateCooperativeProfile", @saved="onSaved")
      //- Логотип кооператива лежит в настройках узла, а не в фото пайщика:
      //- тот же загрузчик по наведению меняет его сразу на всех столах.
      template(#avatar="{ avatarName }")
        AvatarUpload(
          :name="avatarName",
          :src="logoUrl",
          subject="logo",
          :upload="uploadCooperativeLogo",
          :remove="removeCooperativeLogo",
          @changed="onLogoChanged"
        )
      template(#actions)
        BaseButton(variant="secondary", size="sm", @click="openProfile")
          template(#icon-left)
            q-icon(name="visibility", size="16px")
          | {{ $t('marketplace.coopProfilePage.openProfileAction') }}
</template>

<style scoped lang="scss">
.coop-profile {
  padding: var(--p-6);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);

  &__skeleton {
    display: flex;
    flex-direction: column;
    gap: var(--p-4);
  }
}

@media (max-width: 768px) {
  .coop-profile {
    padding: var(--p-4);
  }
}
</style>
