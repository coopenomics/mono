<template lang="pug">
.wallet-page
  WalletProgramWidget
  //- Под кошельками — что в работе и история движений; карточка кошелька отбирает историю.
  WalletActivityWidget

  //- Действия страницы в шапке — через canon Teleport в слот-host шапки.
  //- defer: target (#header-actions-host) живёт в layout-шапке, смонтированной
  //- раньше страницы. На узком экране кнопки встают второй строкой шапки с
  //- короткими подписями «Внести» и «Вернуть» (слово владельца 08.12.2026):
  //- стрелка без подписи новому пайщику ничего не говорит. На широком — полные
  //- подписи. Сами кнопки решают свою видимость (DepositButton скрыт, пока
  //- пайщик не принят — status !== 'active').
  Teleport(to='#header-actions-host', defer)
    DepositButton(:short='isMobile')
    WithdrawButton(:short='isMobile')
</template>

<script lang="ts" setup>
import { WalletActivityWidget, WalletProgramWidget } from 'src/widgets/Wallet';
import { DepositButton } from 'src/features/Wallet/DepositToWallet';
import { WithdrawButton } from 'src/features/Wallet/WithdrawFromWallet';
import { useWindowSize } from 'src/shared/hooks';

const { isMobile } = useWindowSize();
</script>

<style lang="scss" scoped>
.wallet-page {
  width: 100%;
  max-width: 960px;
  padding: var(--p-6, 24px);
}

@media (max-width: 768px) {
  .wallet-page {
    padding: var(--p-4, 16px);
  }
}
</style>
