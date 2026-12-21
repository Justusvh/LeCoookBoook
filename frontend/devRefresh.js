const DevRefresh = (() => {
  const cacheParameter="_dev_reload";
  let sequence=0, pending=null;

  async function clearAppCaches(cacheStorage,indexURL) {
    if(!cacheStorage) return;
    const directory=new URL(".",indexURL).pathname;
    for(const name of await cacheStorage.keys()) {
      const cache=await cacheStorage.open(name);
      for(const request of await cache.keys()) {
        const url=new URL(request.url);
        if(url.origin===indexURL.origin&&url.pathname.startsWith(directory)) await cache.delete(request);
      }
    }
  }

  function assetURLs(html,indexURL,Parser) {
    const document=new Parser().parseFromString(html,"text/html");
    const base=document.querySelector("base[href]")?.getAttribute("href");
    const baseURL=base?new URL(base,indexURL):indexURL;
    const assets=new Set();
    for(const element of document.querySelectorAll("script[src],link[href]")) {
      const script=element.tagName.toLowerCase()==="script";
      if(!script&&!element.getAttribute("rel")?.toLowerCase().split(/\s+/).includes("stylesheet")) continue;
      const value=element.getAttribute(script?"src":"href");
      if(!value?.trim()) continue;
      const url=new URL(value,baseURL);
      if(url.origin!==indexURL.origin||!["http:","https:"].includes(url.protocol)) continue;
      url.hash="";
      assets.add(url.href);
    }
    if(!assets.size) throw new Error("The latest app page did not include its app files. Try again.");
    return [...assets];
  }

  function loadedAssetURLs(performance,indexURL) {
    const assets=new Set(),directory=new URL(".",indexURL).pathname;
    try {
      for(const entry of performance?.getEntriesByType?.("resource")||[]) {
        if(typeof entry.name!=="string") continue;
        let url;
        try { url=new URL(entry.name,indexURL); } catch { continue; }
        if(url.origin!==indexURL.origin||!["http:","https:"].includes(url.protocol)||!url.pathname.startsWith(directory)) continue;
        if(!/\.(?:m?js|css|json|png|jpe?g|webp|svg|gif|avif|ico|woff2)$/i.test(url.pathname)) continue;
        if(/\/(?:api|graphql)(?:\/|$)/i.test(url.pathname)) continue;
        url.hash="";
        assets.add(url.href);
      }
    } catch {}
    return [...assets];
  }

  async function runRefresh(options) {
    const pageLocation=options.location??globalThis.location;
    const fetchFile=options.fetch??globalThis.fetch.bind(globalThis);
    const Parser=options.DOMParser??globalThis.DOMParser;
    const resourcePerformance=Object.hasOwn(options,"performance")?options.performance:globalThis.performance;
    const cacheStorage=Object.hasOwn(options,"caches")?options.caches:globalThis.caches;
    const navigate=options.navigate??(url=>pageLocation.replace(url));
    const pageURL=new URL(pageLocation.href);
    if(!["http:","https:"].includes(pageURL.protocol)) throw new Error("Open the app over HTTP or HTTPS to refresh its files.");
    const indexURL=new URL(pageURL);
    indexURL.hash="";
    indexURL.searchParams.delete(cacheParameter);
    const loadedAssets=loadedAssetURLs(resourcePerformance,indexURL);

    try { await clearAppCaches(cacheStorage,indexURL); }
    catch(error) { throw new Error("Could not clear this app's cached files. Try again.",{cause:error}); }

    let response, html;
    try {
      response=await fetchFile(indexURL.href,{cache:"no-store",credentials:"same-origin"});
      if(!response.ok) throw new Error(`App page returned ${response.status}.`);
      if(response.url&&new URL(response.url).origin!==indexURL.origin) throw new Error("App page redirected to another site.");
      html=await response.text();
    } catch(error) { throw new Error("Could not download the latest app page. Try again.",{cause:error}); }

    let assets;
    try { assets=assetURLs(html,response.url?new URL(response.url):indexURL,Parser); }
    catch(error) { throw new Error("Could not read the latest app page. Try again.",{cause:error}); }
    try {
      const required=new Set(assets);
      for(const url of new Set([...assets,...loadedAssets])) {
        try {
          const asset=await fetchFile(url,{cache:"reload",credentials:"same-origin"});
          if(!asset.ok) throw new Error(`App file returned ${asset.status}.`);
          await asset.arrayBuffer();
        } catch(error) {
          // A previous build's hashed asset may no longer exist after deployment.
          if(required.has(url)) throw error;
        }
      }
    } catch(error) { throw new Error("Could not download the latest app files. Try again.",{cause:error}); }

    const now=options.now??Date.now;
    pageURL.searchParams.set(cacheParameter,`${now()}-${++sequence}`);
    const target=pageURL.href;
    navigate(target);
    return target;
  }

  function refresh(options={}) {
    if(!pending) pending=runRefresh(options).finally(()=>{pending=null;});
    return pending;
  }

  return {refresh};
})();
