const EmojiPicker = (() => {
  let activeDialog=null, pickerModule=null;

  function loadPicker() {
    if(!pickerModule) pickerModule=import("../vendor/emoji-picker-element-1.30.0/picker.js").catch(error=>{
      pickerModule=null;
      throw error;
    });
    return pickerModule;
  }

  function close() {
    const dialog=activeDialog;
    activeDialog=null;
    if(dialog?.open) dialog.close();
    dialog?.remove();
  }

  function open({trigger,onSelect}) {
    close();
    const dialog=document.createElement("dialog");
    dialog.id="emoji-picker-dialog";
    dialog.className="emoji-picker-dialog";
    dialog.setAttribute("aria-labelledby","emoji-picker-title");
    dialog.innerHTML=`<div class="emoji-picker-head"><h2 id="emoji-picker-title">Choose card emoji</h2><button type="button" class="icon-button" data-close-emoji aria-label="Close emoji picker">×</button></div><div class="emoji-picker-body"></div><div class="emoji-picker-footer"><button type="button" class="button button-ghost" data-default-emoji>Use default 🍽️</button></div>`;
    const body=dialog.querySelector(".emoji-picker-body");
    activeDialog=dialog;
    document.body.appendChild(dialog);
    dialog.addEventListener("close",()=>{
      if(activeDialog===dialog) activeDialog=null;
      dialog.remove();
      if(!activeDialog&&trigger?.isConnected) trigger.focus({preventScroll:true});
    });
    dialog.querySelector("[data-close-emoji]").addEventListener("click",()=>dialog.close());
    dialog.querySelector("[data-default-emoji]").addEventListener("click",()=>select(""));
    dialog.addEventListener("click",event=>{
      if(event.target!==dialog) return;
      const bounds=dialog.getBoundingClientRect();
      if(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom) dialog.close();
    });
    function select(emoji) {
      if(activeDialog!==dialog||!trigger?.isConnected) return;
      onSelect?.(emoji);
      dialog.close();
    }
    async function mountPicker() {
      const status=document.createElement("p");
      status.className="emoji-picker-status";
      status.setAttribute("role","status");
      status.textContent="Loading emojis…";
      body.replaceChildren(status);
      try {
        const {default:Picker}=await loadPicker();
        if(activeDialog!==dialog) return;
        const picker=new Picker({locale:"en",dataSource:new URL("vendor/emoji-picker-element-data-1.9.0/en.json",document.baseURI).href});
        picker.classList.add(document.documentElement.dataset.theme==="dark"?"dark":"light");
        picker.addEventListener("emoji-click",event=>{
          if(event.detail.unicode) select(event.detail.unicode);
        });
        body.replaceChildren(picker);
        await picker.database.ready();
        if(activeDialog!==dialog) return;
        requestAnimationFrame(()=>{
          if(activeDialog===dialog&&(document.activeElement===dialog||document.activeElement===dialog.querySelector("[data-close-emoji]"))) picker.shadowRoot.querySelector('input[type="search"]')?.focus();
        });
      } catch {
        if(activeDialog!==dialog) return;
        status.setAttribute("role","alert");
        status.textContent="Could not load emojis.";
        const retry=document.createElement("button");
        retry.type="button";
        retry.className="button button-ghost";
        retry.textContent="Try again";
        retry.addEventListener("click",mountPicker);
        body.replaceChildren(status,retry);
      }
    }
    dialog.showModal();
    void mountPicker();
  }
  return {open,close};
})();
