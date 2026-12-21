const DriveOAuthCache = (() => {
  const TOKEN_KEY = "lecoookboook.drive-oauth-token.v1";
  const DEFAULT_LIFETIME_SECONDS = 3600;

  function load() {
    try {
      const cached = JSON.parse(localStorage.getItem(TOKEN_KEY));
      if(!cached?.access_token || !Number.isFinite(cached.expires_at)) return null;
      return cached;
    } catch {
      return null;
    }
  }

  function expiresAt(response, now=Date.now()) {
    if(Number.isFinite(response.expires_at)) return response.expires_at;
    const lifetime=Number(response.expires_in);
    return now+(Number.isFinite(lifetime)&&lifetime>0?lifetime:DEFAULT_LIFETIME_SECONDS)*1000;
  }

  function save(response, now=Date.now()) {
    if(!response?.access_token) return false;
    try {
      localStorage.setItem(TOKEN_KEY,JSON.stringify({
        access_token:response.access_token,
        expires_at:expiresAt(response,now)
      }));
      return true;
    } catch {
      return false;
    }
  }

  function usable(token,now=Date.now()) {
    return Boolean(token?.access_token && token.expires_at>now);
  }

  function clear(accessToken) {
    if(accessToken&&load()?.access_token!==accessToken) return;
    try { localStorage.removeItem(TOKEN_KEY); } catch {}
  }

  return {load,save,usable,clear,expiresAt};
})();
