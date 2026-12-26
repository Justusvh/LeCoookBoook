// Notification taps return to the cookbook, including pages opened before registration.
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async()=>{
    const scope=self.registration.scope;
    const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const cookbook=windows.filter(client=>client.url.startsWith(scope));
    const active=cookbook.find(client=>new URL(client.url).hash.includes("/cook/"))||cookbook[0];
    if(active) return active.focus();
    return self.clients.openWindow(scope);
  })());
});
