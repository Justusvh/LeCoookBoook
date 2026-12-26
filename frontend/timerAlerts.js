// The cooking page owns the countdown. The browser worker displays local alerts on mobile.
const TimerAlerts = (() => {
  const preference="lecoookboook.timer-alerts.v1";
  const apple=/iPhone|iPad|iPod/.test(navigator.userAgent)||
    navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1;
  const install=apple&&!navigator.standalone&&!globalThis.matchMedia?.("(display-mode: standalone)").matches;
  const supported=globalThis.isSecureContext&&"serviceWorker" in navigator&&globalThis.Notification?.requestPermission;
  let enabled=false,pending=false,worker,warning="";
  try { enabled=supported&&Notification.permission==="granted"&&localStorage.getItem(preference)==="on"; } catch {}

  function display() {
    const button=document.getElementById("timer-alert-toggle");
    if(!button) return;
    const blocked=supported&&Notification.permission==="denied";
    button.disabled=install||!supported||blocked||pending;
    button.setAttribute("aria-pressed",String(Boolean(enabled)));
    button.textContent=pending?"Setting up alerts…":enabled?"Timer notifications on":"Notify me when timers finish";
    document.getElementById("timer-alert-note").textContent=install
      ?"Add to Home Screen and open the app there to enable notifications."
      :!supported?"This browser only supports the in-app alarm."
      :blocked?"Allow notifications in your browser or device settings."
      :warning||"Keep coooking mode open. Locking your screen may delay or prevent alerts.";
  }

  async function prepare() {
    worker??=navigator.serviceWorker.register("./timer-worker.js").then(()=>navigator.serviceWorker.ready);
    return worker;
  }
  function failed() {
    worker=null;
    enabled=false;
    warning="Notifications unavailable. The in-app alarm still works. Tap to retry.";
    display();
  }
  async function toggle() {
    if(pending) return;
    warning="";
    pending=true;
    display();
    try {
      if(enabled) enabled=false;
      else {
        if(Notification.permission!=="granted"&&await Notification.requestPermission()!=="granted") return;
        await prepare();
        enabled=true;
      }
      try { localStorage.setItem(preference,enabled?"on":"off"); } catch {}
    } catch { failed(); }
    finally { pending=false; display(); }
  }

  function bind() {
    const button=document.getElementById("timer-alert-toggle");
    if(button) button.onclick=toggle;
    if(enabled&&Notification.permission!=="granted") enabled=false;
    if(enabled&&!worker) prepare().catch(failed);
    display();
  }

  async function notify(expired) {
    if(!enabled||!document.hidden||Notification.permission!=="granted") return;
    try {
      const registration=await prepare();
      if(!enabled||!document.hidden) return;
      const body=expired.map(({dish,index})=>Forms.displayText(dish.recipe.title||"Coooking")+" · Step "+index).join("\n");
      await registration.showNotification(expired.length===1?"Timer finished":expired.length+" timers finished",{
        body,icon:"./assets/app-icon-192.png"
      });
    } catch { failed(); }
  }
  return {bind,notify};
})();
