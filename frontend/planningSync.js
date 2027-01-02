// Serialize writes per list or draft in this tab. Replay an unconfirmed request
// before any later edits in case only the response was lost.
function createPlanningSync({origin,actor,token},collection,notify,showRecovered) {
  if(!actor.sub || !origin) throw new Error("Cannot identify your cookbook account.");
  const prefix = "lecoookboook.planning.pending.v1."+JSON.stringify([origin,actor.sub,collection])+".";
  const entries = new Map();
  let active = true;
  const endpoint = slot => "/api/planning?collection="+collection+"&slot="+encodeURIComponent(slot);
  const pending = () => [...entries.values()].filter(entry => entry.state);
  const conflict = entry => entry.error?.reason==="planningConflict";

  function persist(entry) {
    const {slot,version,state,submitted} = entry;
    try {
      // Backups are immutable. Even two tabs resuming the same backup can edit
      // independently. Retire the prior copy only after the new one is durable.
      const previous = entry.key;
      if(state) {
        const key = prefix+slot+"."+crypto.randomUUID();
        const value = JSON.stringify({version,state,submitted:submitted===state ? null : submitted,
          ...(entry.review && {review:true})});
        localStorage.setItem(key,value);
        entry.key = key;
      } else entry.key = null;
      // An older tab may still be writing to the original shared key.
      if(previous && (previous!==prefix+slot || localStorage.getItem(previous)===entry.original)) {
        localStorage.removeItem(previous);
      }
      delete entry.original;
      entry.volatile = false;
    } catch { entry.volatile = true; }
  }

  function advance(entry) {
    if(!entry.next) return false;
    // Keep the last copy paused even if the user reloads between choices.
    if(!entry.next.next) persist(entry.next);
    entries.set(entry.slot,entry.next);
    return true;
  }

  async function load(slot) {
    const previous = entries.get(slot);
    if(previous?.state) return structuredClone(previous.state);
    if(previous?.loading) return previous.loading;
    const entry = {slot};
    entries.set(slot,entry);
    entry.loading = CookbookConnection.request(endpoint(slot),{token,timeout:20000}).then(({version,state}) => {
      if(!active || entries.get(slot)!==entry) throw new Error("The cookbook session changed.");
      if(!Number.isSafeInteger(version) || version<0 || (version===0 ? state!==null : !state || typeof state!=="object" || Array.isArray(state))) {
        throw new Error("Could not read the saved planner or shopping list.");
      }
      entry.version = version;
      return state;
    }).finally(() => { delete entry.loading; });
    return entry.loading;
  }

  function cancelDelay(entry) {
    if(entry.delay!==undefined) {
      clearTimeout(entry.delay);
      delete entry.delay;
    }
  }

  function save(slot,value,{typing=false,create=false}={}) {
    // The first named save promotes the draft's checklist. Version zero
    // ensures a checklist already created on another device wins a conflict.
    if(active && create && !entries.get(slot)?.state) entries.set(slot,{slot,version:0});
    const entry = entries.get(slot);
    if(!active || entry?.version===undefined) throw new Error("Reload your cookbook account before saving.");
    if(create && entry.state) {
      if(JSON.stringify(entry.state)===JSON.stringify(value)) return;
      throw new Error("Resolve the pending checklist changes before saving this plan.");
    }
    entry.state = structuredClone(value);
    persist(entry);
    // Only the network request waits. An edit that could not be backed up
    // goes straight to the account, even while the user is still typing.
    cancelDelay(entry);
    if(typing && !entry.volatile && !conflict(entry)) entry.delay = setTimeout(()=>flush(entry),300);
    else void flush(entry);
    notify();
  }

  async function flush(entry) {
    if(!active || entries.get(entry.slot)!==entry) return;
    cancelDelay(entry);
    if(entry.sending || !entry.state || conflict(entry)) return;
    entry.sending = true;
    entry.error = null;
    try {
      while(active && entry.state && entry.delay===undefined) {
        entry.submitted ??= entry.state;
        const body = {version:entry.version,state:entry.submitted};
        const {version} = await CookbookConnection.request(endpoint(entry.slot),{token,method:"PUT",body,timeout:20000,keepalive:true});
        if(!active || entries.get(entry.slot)!==entry) return;
        if(!Number.isSafeInteger(version) || version<=entry.version) throw new Error("Save was not confirmed.");
        entry.version = version;
        if(entry.state===entry.submitted) entry.state = null;
        entry.submitted = null;
        persist(entry);
        if(!entry.state && advance(entry)) showRecovered?.(entry.slot);
      }
    } catch(error) {
      entry.error = error;
      // A rejected input was never stored. Allow the next edit to correct it.
      if(error.status===400 || error.status===413) entry.submitted = null;
    } finally {
      entry.sending = false;
      if(active) notify();
    }
  }

  function retry() {
    for(const entry of pending()) void flush(entry);
    notify();
  }
  function restore() {
    try {
      for(let index=0;index<localStorage.length;index++) {
        const key = localStorage.key(index);
        if(!key?.startsWith(prefix)) continue;
        // Slots are fixed names or plan UUIDs. Earlier backups have no suffix.
        const [slot] = key.slice(prefix.length).split(".");
        try {
          const stored = localStorage.getItem(key);
          const {version,state,submitted,review} = JSON.parse(stored);
          if(!Number.isSafeInteger(version) || version<0 || !state) continue;
          const next = entries.get(slot);
          const entry = {slot,key,version,state,submitted,next,review};
          if(key===prefix+slot) entry.original = stored;
          entries.set(slot,entry);
        } catch { /* Recover other lists even if this entry is damaged. */ }
      }
    } catch { /* Online saves still work when browser storage is unavailable. */ }
    // When multiple tabs edited the same list, show each copy before allowing
    // it to replace the account version. Storage order must never pick a winner.
    for(const head of entries.values()) {
      if(!head.next && !head.review) continue;
      for(let entry=head;entry;entry=entry.next) {
        entry.review = true;
        entry.error = {reason:"planningConflict",message:entry.next
          ? "Several tabs have unsynced changes. Resolve this copy to review the next."
          : "Review the remaining changes from another tab."};
      }
    }
    if(entries.size) retry();
  }
  function forgetChecklist(id) {
    for(let entry=entries.get(id);entry;entry=entry.next) {
      cancelDelay(entry);
      entry.state = null;
      persist(entry);
    }
    entries.delete(id);
    notify();
  }
  function discard(entry) {
    if(entry.sending || entries.get(entry.slot)!==entry) return;
    cancelDelay(entry);
    entry.state = null;
    persist(entry);
    if(!advance(entry)) entries.delete(entry.slot);
    notify();
  }
  async function replace(entry) {
    if(!active || entry.sending || !conflict(entry) || entries.get(entry.slot)!==entry) return;
    entry.sending = true;
    try {
      const {version} = await CookbookConnection.request(endpoint(entry.slot),{token});
      if(!active || entries.get(entry.slot)!==entry || !Number.isSafeInteger(version)) return;
      entry.version = version;
      entry.review = false;
      entry.submitted = entry.error = null;
      persist(entry);
    } finally { entry.sending = false; }
    retry();
  }
  function close() {
    active = false;
    for(const entry of pending()) cancelDelay(entry);
  }
  return {load,save,restore,retry,pending,conflict,discard,forgetChecklist,replace,close};
}
