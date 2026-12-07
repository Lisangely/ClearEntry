type AccessTokenGetter = () => string | null;

let accessTokenGetter: AccessTokenGetter | null = null;

export function setAccessTokenGetter(getter: AccessTokenGetter | null) {
  accessTokenGetter = getter;
}

export function getAccessToken() {
  return accessTokenGetter?.() ?? null;
}
