(() => {
  const HANDOFF_KEY = "lecoookboook.apps-script-proof-handoff.v1";
  const SESSION_KEY = "lecoookboook.apps-script-proof-session.v1";
  const TOKEN = /^[A-Za-z0-9_-]{43}$/;
  const SCRIPT_URL = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
  const scriptURL = window.LECOOOKBOOOK_APPS_SCRIPT_PROOF_URL;
  const signIn = document.getElementById("sign-in");
  const signOut = document.getElementById("sign-out");
  const status = document.getElementById("status");
  const cookbook = document.getElementById("cookbook");
  const list = document.getElementById("recipes");
  const form = document.getElementById("recipe-form");
  const title = document.getElementById("title");
  const note = document.getElementById("note");
  const save = document.getElementById("save");
  const cancel = document.getElementById("cancel");
  let session, editingId, navigating = false;

  function base64url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
  }

  async function request(action, fields = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      // ContentService redirects to Google's response URL. A simple POST and explicit
      // app token avoid cookies and an OPTIONS preflight that Apps Script cannot handle.
      const response = await fetch(scriptURL, {
        method:"POST", headers:{"Content-Type":"text/plain;charset=UTF-8"},
        body:JSON.stringify({action,...fields}), credentials:"omit", redirect:"follow", cache:"no-store", signal:controller.signal
      });
      if (!response.ok) throw new Error("Apps Script did not return a usable response. Check the deployment URL and its public access setting.");
      const result = await response.json().catch(() => { throw new Error("Apps Script returned a Google page instead of test data. Check deployment access and the exact /exec URL."); });
      if (!result.ok) throw Object.assign(new Error(result.message || "The test request failed."), {status:result.status});
      return result.data;
    } catch (error) {
      if (controller.signal.aborted) throw new Error("Apps Script took too long to answer. Check whether your edit saved before retrying.");
      if (error instanceof TypeError) throw new Error("This browser could not read the Apps Script response. Check the network and whether the public deployment supports the Pages request.");
      throw error;
    } finally { clearTimeout(timeout); }
  }

  function clearSession() {
    session = null;
    signIn.hidden = false;
    signOut.hidden = cookbook.hidden = true;
    list.replaceChildren();
    form.hidden = true;
    resetForm();
    try { sessionStorage.removeItem(SESSION_KEY); } catch {}
  }

  function showError(error) {
    if (error.status === 401) clearSession();
    status.textContent = error.message;
  }

  function resetForm() {
    editingId = undefined;
    form.reset();
    save.textContent = "Add test recipe";
    cancel.hidden = true;
  }

  async function listed() {
    const active = session;
    const {recipes} = await request("list", {token:active.token});
    if (active !== session) return;
    list.replaceChildren(...recipes.map(recipe => {
      const item = document.createElement("li");
      const name = document.createElement("strong");
      const details = document.createElement("p");
      name.textContent = recipe.title;
      details.textContent = recipe.note;
      item.append(name,details);
      if (recipe.canEdit) {
        const edit = document.createElement("button");
        edit.type = "button";
        edit.textContent = "Edit";
        edit.addEventListener("click", () => {
          editingId = recipe.id;
          title.value = recipe.title;
          note.value = recipe.note;
          save.textContent = "Save edit";
          cancel.hidden = false;
          title.focus();
        });
        item.append(edit);
      }
      return item;
    }));
    signIn.hidden = true;
    signOut.hidden = cookbook.hidden = false;
    form.hidden = session.actor.role === "reader";
    status.textContent = `Signed in as ${session.actor.email} (${session.actor.role}). ${recipes.length?"":"The disposable recipe file is empty."}`.trim();
  }

  function takeHandoff() {
    const hash = new URLSearchParams(location.hash.slice(1));
    if (!hash.has("auth") && !hash.has("auth_error")) return null;
    history.replaceState(history.state,"",location.pathname+location.search);
    const pending = JSON.parse(sessionStorage.getItem(HANDOFF_KEY));
    sessionStorage.removeItem(HANDOFF_KEY);
    if (hash.has("auth_error")) {
      const reason = hash.get("auth_error");
      return {error:reason === "denied" ? "Google sign-in was cancelled. Try again when ready." : "Google sign-in did not finish. Try again in this Safari tab."};
    }
    const code = hash.get("auth");
    if (pending?.scriptURL !== scriptURL || !TOKEN.test(pending?.verifier || "") || !TOKEN.test(code || "")) {
      return {error:"This sign-in attempt expired or started in another tab. Sign in here and try again."};
    }
    return {code, verifier:pending.verifier};
  }

  signIn.addEventListener("click", async () => {
    signIn.disabled = true;
    status.textContent = "Opening Google sign-in…";
    try {
      const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
      const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier));
      sessionStorage.setItem(HANDOFF_KEY,JSON.stringify({scriptURL,verifier}));
      const {url} = await request("start", {challenge:base64url(new Uint8Array(digest))});
      const google = new URL(url);
      const params = google.searchParams;
      if (google.origin !== "https://accounts.google.com" || google.pathname !== "/o/oauth2/v2/auth" ||
          params.get("redirect_uri") !== scriptURL || params.get("response_type") !== "code" ||
          params.get("scope") !== "openid email profile" || params.get("include_granted_scopes") !== "false") {
        throw new Error("The test returned unexpected Google sign-in settings.");
      }
      navigating = true;
      location.assign(google.href);
    } catch (error) { navigating = false; signIn.disabled = false; showError(error); }
  });

  window.addEventListener("pageshow", event => {
    if (event.persisted && navigating) {
      navigating = false;
      signIn.disabled = false;
      status.textContent = "Google sign-in did not complete. You can try again.";
    }
  });

  signOut.addEventListener("click", async () => {
    const token = session?.token;
    clearSession();
    try { await request("logout", {token}); status.textContent = "Signed out."; }
    catch { status.textContent = "Signed out in this tab. The server session will expire automatically."; }
  });
  cancel.addEventListener("click",resetForm);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (save.disabled || !session) return;
    const active = session;
    save.disabled = true;
    try {
      await request(editingId ? "update" : "create", {token:active.token, recipe:{id:editingId,title:title.value,note:note.value}});
      if (active !== session) return;
      resetForm();
      await listed();
    } catch (error) { if (active === session) showError(error); }
    finally { save.disabled = false; }
  });

  async function init() {
    try {
      if (!SCRIPT_URL.test(scriptURL || "")) throw new Error("Set the public Apps Script /exec URL in the staged proof configuration.");
      if (!window.isSecureContext || !crypto.subtle) throw new Error("Open the HTTPS Pages preview to use Google sign-in.");
      const handoff = takeHandoff();
      await request("probe");
      signIn.disabled = false;
      if (handoff?.error) throw new Error(handoff.error);
      const cached = handoff ? null : JSON.parse(sessionStorage.getItem(SESSION_KEY));
      const auth = handoff ? await request("exchange",handoff) : cached?.scriptURL === scriptURL ? cached : null;
      if (!auth || auth.expiresAt <= Date.now()) {
        clearSession();
        status.textContent = auth ? "Your test session expired. Sign in again." : "Apps Script responded. Sign in to open the disposable test file.";
        return;
      }
      if (!TOKEN.test(auth.token || "") || !Number.isFinite(auth.expiresAt) || typeof auth.actor?.email !== "string" ||
          !["reader", "writer", "admin"].includes(auth.actor.role)) throw new Error("Apps Script returned an invalid sign-in session.");
      session = {...auth,scriptURL};
      sessionStorage.setItem(SESSION_KEY,JSON.stringify(session));
      await listed();
    } catch (error) {
      showError(error);
      if (error.status === 401) signIn.disabled = false;
    }
  }

  void init();
})();
