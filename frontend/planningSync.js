// One writer per list or draft. Keep an unconfirmed request alongside the latest
// edit so a reload can replay a lost response before sending newer changes.
function createPlanningSync({origin,actor,token},collection,notify) {
  if(!actor.sub || !origin) throw new Error("Cannot identify your cookbook account.");
  const prefix = "lecoookboook.planning.pending.v1."+JSON.stringify([origin,actor.sub,collection])+".";
  const entries = new Map();
  let active = true;
  const endpoint = slot => "/api/planning?collection="+collection+"&slot="+encodeURIComponent(slot);
  const pending = () => [...entries.values()].filter(entry => entry.state);
  const conflict = entry => entry.error?.reason==="planningConflict";

  function persist(entry) {
    const {slot,version,state,submitted} = entry;
    const key = prefix+slot;
    try {
      if(state) {
        const value = JSON.stringify({version,state,submitted:submitted===state ? null : submitted});
        localStorage.setItem(key,value);
        entry.stored = value;
      } else if(localStorage.getItem(key)===entry.stored) localStorage.removeItem(key);
      entry.volatile = false;
    } catch { entry.volatile = true; }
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

  function save(slot,value) {
    const entry = entries.get(slot);
    if(!active || entry?.version===undefined) throw new Error("Reload your cookbook account before saving.");
    entry.state = structuredClone(value);
    persist(entry);
    void flush(entry);
    notify();
  }

  async function flush(entry) {
    if(!active || entry.sending || !entry.state || conflict(entry)) return;
    entry.sending = true;
    entry.error = null;
    try {
      while(active && entry.state) {
        entry.submitted ??= entry.state;
        const body = {version:entry.version,state:entry.submitted};
        const {version} = await CookbookConnection.request(endpoint(entry.slot),{token,method:"PUT",body,timeout:20000,keepalive:true});
        if(!active) return;
        if(!Number.isSafeInteger(version) || version<=entry.version) throw new Error("Save was not confirmed.");
        entry.version = version;
        if(entry.state===entry.submitted) entry.state = null;
        entry.submitted = null;
        persist(entry);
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
        const slot = key.slice(prefix.length);
        try {
          const stored = localStorage.getItem(key);
          const {version,state,submitted} = JSON.parse(stored);
          if(Number.isSafeInteger(version) && version>=0 && state) entries.set(slot,{slot,version,state,submitted,stored});
        } catch { /* Recover other lists even if this entry is damaged. */ }
      }
    } catch { /* Online saves still work when browser storage is unavailable. */ }
    if(entries.size) retry();
  }
  function forget(entry) {
    entry.state = null;
    persist(entry);
    entries.delete(entry.slot);
    notify();
  }
  function forgetChecklist(id) {
    const entry = entries.get(id);
    if(entry) forget(entry);
  }
  function discard(entry) {
    if(!entry.sending) forget(entry);
  }
  async function replace(entry) {
    if(!active || entry.sending || !conflict(entry)) return;
    entry.sending = true;
    try {
      const {version} = await CookbookConnection.request(endpoint(entry.slot),{token});
      if(!active || !Number.isSafeInteger(version)) return;
      entry.version = version;
      entry.submitted = entry.error = null;
      persist(entry);
    } finally { entry.sending = false; }
    retry();
  }
  return {load,save,restore,retry,pending,conflict,discard,forgetChecklist,replace,close(){ active = false; }};
}
