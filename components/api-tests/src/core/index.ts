export * from './auth'
export * from './chain'
export * from './client'
export * from './documents'
export * from './env'
export * from './participants'
export * from './robot'
export * from './roles'
export * from './wait'
export * from './wallet'
export * from './mailbox'
export * from './expect'
export * from './totp'
export * from './stub'
export * from './council'
export * from './membership-exit'
export * from './faults'
export * from './apps'

/**
 * Имя теста со ссылкой на случай реестра (test-registry/<фича>.yaml): по
 * отчёту прогона видно, какой случай упал, без поиска по тексту.
 */
export function caseName(id: string, title: string): string {
  return `[${id}] ${title}`
}
