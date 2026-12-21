const AppInstall = (() => {
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/.test(navigator.userAgent);
  const standalone = matchMedia("(display-mode: standalone)");
  const dialog = document.getElementById("install-dialog");
  const instructions = document.getElementById(apple ? "install-apple" : "install-android");
  const install = document.getElementById("install-native");
  let deferredPrompt = null;
  let installed = false;

  function available() {
    return (apple || android) && !installed && !standalone.matches && !navigator.standalone;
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

  install.addEventListener("click", async () => {
    const prompt = deferredPrompt;
    deferredPrompt = null;
    if (!prompt) return;
    install.disabled = true;
    try {
      await prompt.prompt();
      dialog.close();
    } catch {
      install.hidden = true;
      instructions.hidden = false;
      if (dialog.open) dialog.querySelector("[autofocus]").focus();
    } finally {
      install.disabled = false;
    }
  });

  function open() {
    if (!available() || dialog.open) return;
    install.hidden = !deferredPrompt;
    instructions.hidden = Boolean(deferredPrompt);
    dialog.showModal();
  }

  return { available, open };
})();
