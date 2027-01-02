// The cooking page owns the countdown. The browser worker displays local alerts on mobile.
const TimerAlerts = (() => {
  const preference="lecoookboook.timer-alerts.v1";
  const apple=/iPhone|iPad|iPod/.test(navigator.userAgent)||
    navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1;
  const install=apple&&!navigator.standalone&&!globalThis.matchMedia?.("(display-mode: standalone)").matches;
  const supported=globalThis.isSecureContext&&"serviceWorker" in navigator&&globalThis.Notification?.requestPermission;
  let choice=null,pending=false,worker,clientId,warning="";
  try { choice=localStorage.getItem(preference); } catch {}

  function available() { return !install&&supported&&Notification.permission!=="denied"; }
  function enabled() { return choice==="on"&&available()&&Notification.permission==="granted"; }
  function remember(value) {
    choice=value;
    try { localStorage.setItem(preference,value); }
    catch { warning="Your choice only applies to this tab. Browser storage is unavailable."; }
  }
  function display() {
    const input=document.getElementById("timer-alert-toggle");
    if(!input) return;
    input.disabled=!available()||pending;
    input.checked=Boolean(enabled());
    document.getElementById("timer-alert-note").textContent=install
      ?"Add to Home Screen and open the app there to enable notifications."
      :!supported?"This browser only supports the in-app alarm."
      :!available()?"Allow notifications in your browser or device settings first."
      :pending?"Setting up notifications…"
      :warning||"Get alerts in this browser when you switch apps. Keep coooking mode open. Locking your screen may delay alerts.";
  }

  async function prepare() {
    worker??=navigator.serviceWorker.register("./timer-worker.js").then(()=>navigator.serviceWorker.ready).then(registration=>{
      // Ask the active worker even if this page predates its registration. An
      // older worker can ignore this message without delaying an alarm.
      if(registration.active&&globalThis.MessageChannel) {
        const {port1,port2}=new MessageChannel();
        port1.onmessage=event=>{
          clientId=event.data;
          port1.close();
        };
        try { registration.active.postMessage("timer-client-id",[port2]); }
        catch { port1.close(); }
      }
      return registration;
    });
    return worker;
  }
  function failed() {
    worker=null;
    remember("off");
    warning="Notifications unavailable. The in-app alarm still works. Turn notifications on to retry.";
    display();
  }
  async function setEnabled(on) {
    if(pending||!available()) return;
    warning="";
    // Record the attempt before opening the browser prompt, even if it is dismissed.
    remember("off");
    if(!on) return display();
    pending=true;
    display();
    try {
      if(Notification.permission!=="granted"&&await Notification.requestPermission()!=="granted") return;
      await prepare();
      remember("on");
    } catch { failed(); }
    finally { pending=false; display(); }
  }

  function bindSettings() {
    const input=document.getElementById("timer-alert-toggle");
    input.addEventListener("change",()=>setEnabled(input.checked));
    display();
  }
  function onTimerStart() {
    if(choice===null) setEnabled(true);
  }
  function restore() {
    if(enabled()&&!worker) prepare().catch(failed);
  }
  globalThis.addEventListener?.("storage",event=>{
    if(event.key!==preference&&event.key!==null) return;
    choice=event.newValue;
    warning="";
    display();
  });
  globalThis.addEventListener?.("focus",display);

  async function notify(expired) {
    if(!enabled()||!document.hidden) return;
    try {
      const registration=await prepare();
      if(!enabled()||!document.hidden) return;
      const body=expired.map(({dish,index})=>Forms.displayText(dish.recipe.title||"Coooking")+" · Step "+index).join("\n");
      await registration.showNotification(expired.length===1?"Timer finished":expired.length+" timers finished",{
        body,icon:"./assets/app-icon-192.png",data:{clientId}
      });
    } catch { failed(); }
  }
  return {bindSettings,onTimerStart,restore,notify};
})();
