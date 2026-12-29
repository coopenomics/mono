/**
 * Вычислить точный Redirect URI на текущем узле кооператива для регистрации
 * в карточке Sber API и обмена кода авторизации СберБизнес ID.
 */
export function buildSberpollRedirectUri(coopname: string): string {
  const safeCoop = coopname.trim();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  if (!origin || !safeCoop) {
    return safeCoop ? `/${safeCoop}/sberpoll/oauth-callback` : '/sberpoll/oauth-callback';
  }
  return `${origin}/${safeCoop}/sberpoll/oauth-callback`;
}
