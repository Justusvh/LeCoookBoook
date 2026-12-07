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

  function save(response, now=Date.now()) {
    if(!response?.access_token) return false;
    const lifetime=Number(response.expires_in);
    const suppliedExpiry=Number(response.expires_at);
    const expiresAt=Number.isFinite(suppliedExpiry)&&suppliedExpiry>now
      ? suppliedExpiry
      : now+((Number.isFinite(lifetime)&&lifetime>0?lifetime:DEFAULT_LIFETIME_SECONDS)*1000);
    try {
      localStorage.setItem(TOKEN_KEY,JSON.stringify({
        access_token:response.access_token,
        expires_at:expiresAt
      }));
      return true;
    } catch {
      return false;
    }
  }

  function usable(token,now=Date.now(),safetyWindow=60000) {
    return Boolean(token?.access_token && token.expires_at>now+safetyWindow);
  }

  function clear() {
    try { localStorage.removeItem(TOKEN_KEY); } catch {}
  }

  return {load,save,usable,clear};
})();
