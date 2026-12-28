const PlanCalendar = (() => {
  const endpoint = "/api/plan-calendar";
  const scope = "https://www.googleapis.com/auth/calendar.app.created";
  const calendars = "https://www.googleapis.com/calendar/v3/calendars";
  let loading;

  // Load Google Identity Services only after the user asks to export a plan.
  function loadGoogle() {
    if(window.google?.accounts?.oauth2) return Promise.resolve();
    return loading ??= new Promise((resolve,reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.referrerPolicy = "strict-origin-when-cross-origin";
      script.onload = resolve;
      script.onerror = () => {
        loading = null;
        script.remove();
        reject(new Error("Could not load Google Calendar. Check your connection and try again."));
      };
      document.head.append(script);
    });
  }

  function authorize({googleClientId,subject}) {
    return new Promise((resolve,reject) => {
      const denied = () => reject(new Error("Calendar access was not granted."));
      window.google.accounts.oauth2.initTokenClient({
        client_id:googleClientId,login_hint:subject,scope:"openid "+scope,
        include_granted_scopes:false,prompt:"",
        callback:response => {
          if(response.access_token && response.scope?.split(" ").includes(scope)) resolve(response.access_token);
          else denied();
        },
        error_callback:error => {
          if(error.type==="popup_failed_to_open") reject(new Error("Allow pop-ups for the cookbook and try again."));
          else denied();
        }
      }).requestAccessToken();
    });
  }

  function googleRequest(accessToken) {
    return async (url,method="GET",body) => {
      const response = await fetch(url,{
        method,credentials:"omit",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000),
        headers:{Authorization:"Bearer "+accessToken,...(body && {"Content-Type":"application/json"})},
        body:JSON.stringify(body)
      });
      if(!response.ok) {
        const message = response.status===403 ? "Google denied access. Check Calendar permissions and that the Calendar API is enabled."
          : "Google Calendar could not complete the request. Try again.";
        throw Object.assign(new Error(message),{status:response.status});
      }
      return response.json();
    };
  }

  function recipeDescription(recipe,url) {
    const settings = Inventory.getSettings();
    const servings = RecipeUnits.recipeServings(recipe,settings);
    const scale = RecipeUnits.servingScale(recipe,settings);
    const system = RecipeUnits.recipeSystem(recipe);
    const link = `<a href="${Forms.escapeHtml(url)}">${Forms.escapeDisplayText(recipe.title)}</a>`;
    const lines = [servings ? `${link} · Serves ${servings}` : link];
    for(const {title,items} of Forms.sectionGroups(recipe.ingredients)) {
      lines.push("",`<b>${Forms.escapeDisplayText(title || "Ingredients")}</b>`);
      for(const {item} of items) {
        const quantity = RecipeUnits.formatRecipeQuantity(item.quantity,system,scale,item);
        const amount = String(quantity ?? "").trim();
        lines.push(`• ${Forms.escapeDisplayText(item.name)}${amount ? " — "+Forms.escapeDisplayText(amount) : ""}`);
      }
    }
    return lines.join("<br>");
  }

  function eventFor({recipe,start,end},planKey,recipeURL) {
    const url = new URL(recipeURL(recipe.id,recipe.plannedServings),new URL(".",location.href)).href;
    return {
      summary:Forms.displayText(recipe.title),
      description:recipeDescription(recipe,url),
      source:{title:"Open recipe",url},
      start:{date:start},end:{date:end},transparency:"transparent",
      extendedProperties:{private:{cookbookPlan:planKey}}
    };
  }

  async function existingEvents(request,calendarId,planKey) {
    const url = new URL(calendars+"/"+encodeURIComponent(calendarId)+"/events");
    url.searchParams.set("privateExtendedProperty","cookbookPlan="+planKey);
    const events = new Map();
    let page;
    do {
      page = await request(url.href);
      for(const event of page.items || []) {
        if(event.start?.date) events.set(event.start.date,event);
      }
      if(page.nextPageToken) url.searchParams.set("pageToken",page.nextPageToken);
    } while(page.nextPageToken);
    return events;
  }

  async function addMeals(config,{token,collection,planId,meals,recipeURL},progress,active) {
    const planKey = collection+"."+planId;
    const request = googleRequest(await authorize(config));
    if(!active()) return;
    const identity = await request("https://openidconnect.googleapis.com/v1/userinfo");
    if(!config.subject || identity.sub!==config.subject) throw new Error("Choose the Google account you use for the cookbook.");

    // Keep only the secondary calendar ID on the account. Google credentials stay in this action.
    let events;
    if(config.calendarId) {
      try { events = await existingEvents(request,config.calendarId,planKey); }
      catch(error) { if(error.status!==404) throw error; }
    }
    if(!events) {
      if(!active()) return;
      // Reuse a new calendar if the cookbook connection failed before its ID was saved.
      config.pendingId ??= (await request(calendars,"POST",{
        summary:"coooking",timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone
      })).id;
      const saved = await CookbookConnection.request(endpoint,{
        token,method:"PUT",body:{calendarId:config.pendingId,previousId:config.calendarId}
      });
      config.calendarId = saved.calendarId;
      events = saved.calendarId===config.pendingId ? new Map() : await existingEvents(request,saved.calendarId,planKey);
      delete config.pendingId;
    }
    const url = calendars+"/"+encodeURIComponent(config.calendarId)+"/events";
    for(const [index,meal] of meals.entries()) {
      if(!active()) return;
      progress(index,meals.length);
      const event = eventFor(meal,planKey,recipeURL);
      const previous = events.get(meal.start);
      if(!previous) await request(url,"POST",event);
      else if(previous.summary!==event.summary || previous.source?.url!==event.source.url ||
              previous.description!==event.description || previous.end?.date!==meal.end) {
        await request(url+"/"+encodeURIComponent(previous.id),"PATCH",event);
      }
    }
  }

  async function open(root,options) {
    const {token,meals,accountEmail} = options;
    const dialog = document.createElement("dialog");
    dialog.id = "plan-calendar-dialog";
    dialog.className = "plan-calendar-dialog";
    dialog.setAttribute("aria-labelledby","calendar-title");
    dialog.innerHTML = `<h2 id="calendar-title">Add to Google Calendar</h2>
      <p>Add ${meals.length} all-day ${meals.length===1?"event":"events"} to <strong>coooking</strong> for ${Forms.escapeHtml(accountEmail)}. Each event includes a recipe link, servings and ingredient amounts for that day.</p>
      <p>Adding this plan again updates matching dates. Empty days are skipped.</p>
      <p role="status">Connecting to Google…</p>
      <form method="dialog" class="plan-actions">
        <button class="button button-ghost">Cancel</button>
        <button type="button" class="button button-primary" disabled>Continue with Google</button>
      </form>`;
    root.append(dialog);
    const status = dialog.querySelector("[role=status]");
    const cancel = dialog.querySelector("button");
    const submit = dialog.querySelector("button[type=button]");
    const active = () => dialog.open && dialog.isConnected;
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
    try {
      const [config] = await Promise.all([CookbookConnection.request(endpoint,{token}),loadGoogle()]);
      status.textContent = "";
      submit.disabled = false;
      submit.onclick = async () => {
        submit.disabled = true;
        status.textContent = "Waiting for Google…";
        let completed = 0;
        try {
          await addMeals(config,options,(index,total) => {
            completed = index;
            cancel.textContent = "Stop";
            status.textContent = `Adding event ${index+1} of ${total}…`;
          },active);
          if(!active()) return;
          status.textContent = `${meals.length} ${meals.length===1?"recipe is":"recipes are"} in coooking.`;
          submit.hidden = true;
          cancel.textContent = "Done";
        } catch(error) {
          status.textContent = (completed ? `${completed} of ${meals.length} added. ` : "")+error.message;
          cancel.textContent = "Close";
          submit.disabled = false;
        } finally {
          if(active()) cancel.focus();
        }
      };
    } catch(error) {
      status.textContent = error.message;
      submit.hidden = true;
      cancel.textContent = "Close";
    }
  }

  return {open};
})();
