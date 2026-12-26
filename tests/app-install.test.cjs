const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source = readFileSync(join(__dirname, "..", "frontend", "appInstall.js"), "utf8");
const html = readFileSync(join(__dirname, "..", "index.html"), "utf8");

function installer(navigator = {userAgent:"Chrome/140"}, standalone = false) {
  const events = {};
  const entries = [{hidden:false}, {hidden:false}];
  const dialog = {open:false, showModal(){this.open=true;}, close(){this.open=false;}};
  const steps = new Map(Array.from(html.matchAll(/<ol id="install-([^"]+)"[^>]* hidden>/g),
    ([,name]) => [name, {hidden:true}]));
  const api = runInNewContext(source + "\nAppInstall;", {
    navigator, matchMedia:() => ({matches:standalone}),
    window:{addEventListener(name, callback){events[name]=callback;}},
    document:{
      getElementById:id => id === "install-dialog" ? dialog : steps.get(id.slice("install-".length)),
      querySelectorAll:selector => selector === "[data-install-entry]" ? entries : []
    }
  });
  const visibleSteps = () => [...steps.keys()].filter(name => !steps.get(name).hidden);
  return {api, events, entries, dialog, visibleSteps};
}

test("Download opens the desktop browser prompt directly and consumes it only once", async () => {
  const {api, events, dialog, visibleSteps} = installer();
  let prompted = 0, prevented = false;
  events.beforeinstallprompt({
    preventDefault(){prevented=true;},
    async prompt(){prompted++; return {outcome:"dismissed"};}
  });
  assert.equal(prevented, true);
  await api.open();
  assert.equal(prompted, 1);
  assert.equal(dialog.open, false);
  await api.open();
  assert.equal(prompted, 1);
  assert.equal(dialog.open, true);
  assert.deepEqual(visibleSteps(), ["desktop"]);
});

test("manual shortcut steps match the device when the prompt is absent or fails", async () => {
  for (const [navigator, expected] of [
    [{userAgent:"iPhone"}, "apple"],
    [{userAgent:"Macintosh", platform:"MacIntel", maxTouchPoints:5}, "apple"],
    [{userAgent:"Android Chrome/140"}, "android"],
    [{userAgent:"Chrome/140 Edg/140"}, "edge"],
    [{userAgent:"Macintosh Version/18.0 Safari/605.1"}, "safari"],
    [{userAgent:"Firefox/140"}, "desktop"]
  ]) {
    const {api, events, dialog, visibleSteps} = installer(navigator);
    if (expected === "android") {
      events.beforeinstallprompt({preventDefault(){}, async prompt(){throw new Error("Prompt expired");}});
    }
    await api.open();
    assert.equal(dialog.open, true);
    assert.deepEqual(visibleSteps(), [expected]);
  }
});

test("installation dismisses instructions and hides all entry points in the installed app", async () => {
  const {api, events, dialog, entries} = installer();
  await api.open();
  events.appinstalled();
  assert.equal(dialog.open, false);
  assert.ok(entries.every(entry => entry.hidden));
  assert.equal(api.available(), false);
  assert.equal(installer(undefined, true).api.available(), false);
  assert.equal(installer({userAgent:"iPhone", standalone:true}).api.available(), false);
});
