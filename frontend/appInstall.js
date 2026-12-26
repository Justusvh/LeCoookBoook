const AppInstall = (() => {
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);
  const standalone = matchMedia("(display-mode: standalone)");
  const dialog = document.getElementById("install-dialog");
  let deferredPrompt = null;
  let prompting = false;
  let installed = false;

  function available() {
    return !installed && !standalone.matches && !navigator.standalone;
  }

  window.addEventListener("beforeinstallprompt", event => {
    if (!available()) return;
    event.preventDefault();
    deferredPrompt = event;
  });

  window.addEventListener("appinstalled", () => {
    installed = true;
    deferredPrompt = null;
    dialog.close();
    document.querySelectorAll("[data-install-entry]").forEach(entry => { entry.hidden = true; });
  });

  function instructionId() {
    if (apple) return "install-apple";
    if (android) return "install-android";
    if (/Edg\//.test(navigator.userAgent)) return "install-edge";
    if (/Version\/.*Safari\//.test(navigator.userAgent)) return "install-safari";
    return "install-desktop";
  }

  async function open() {
    if (!available() || dialog.open || prompting) return;
    if (deferredPrompt) {
      const prompt = deferredPrompt;
      deferredPrompt = null;
      prompting = true;
      try {
        await prompt.prompt();
        return;
      } catch {
        // If the browser can no longer show its prompt, offer the manual steps.
        if (!available()) return;
      } finally {
        prompting = false;
      }
    }
    document.getElementById(instructionId()).hidden = false;
    dialog.showModal();
  }

  return { available, open };
})();
