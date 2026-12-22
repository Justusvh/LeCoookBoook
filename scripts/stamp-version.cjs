const {readFileSync,writeFileSync} = require("node:fs");
const {resolve,join} = require("node:path");

function positiveInteger(value,name) {
  if((typeof value!=="number"&&typeof value!=="string")||!/^[1-9]\d*$/.test(String(value))) {
    throw new TypeError(`${name} must be a positive safe integer.`);
  }
  const number=Number(value);
  if(!Number.isSafeInteger(number)) throw new TypeError(`${name} must be a positive safe integer.`);
  return number;
}

function stampURL(value,cacheKey) {
  const [,leading,url,trailing]=/^(\s*)(.*?)(\s*)$/s.exec(value);
  if(!url||url.startsWith("#")||url.startsWith("//")||/^[a-z][a-z\d+.-]*:/i.test(url)) return value;
  const hashIndex=url.indexOf("#");
  const fragment=hashIndex<0?"":url.slice(hashIndex);
  const beforeHash=hashIndex<0?url:url.slice(0,hashIndex);
  const queryIndex=beforeHash.indexOf("?");
  const path=queryIndex<0?beforeHash:beforeHash.slice(0,queryIndex);
  if(!/\.(?:m?js|css)$/i.test(path)) return value;
  const query=queryIndex<0?"":beforeHash.slice(queryIndex+1);
  const separator=query.includes("&amp;")?"&amp;":"&";
  let replaced=false;
  const parameters=[];
  for(const parameter of query?query.split(/&amp;|&/):[]) {
    if(/^v(?:=|$)/.test(parameter)) {
      if(!replaced) parameters.push(`v=${cacheKey}`);
      replaced=true;
    } else parameters.push(parameter);
  }
  if(!replaced) parameters.push(`v=${cacheKey}`);
  return `${leading}${path}?${parameters.join(separator)}${fragment}${trailing}`;
}

function stampReferences(html,cacheKey) {
  function attribute(tag,name) {
    const pattern=new RegExp(`(\\s${name}\\s*=\\s*)(?:(["'])([\\s\\S]*?)\\2|([^\\s"'<>\x60]+))`,"i");
    return tag.replace(pattern,(match,prefix,quote,quoted,unquoted)=>{
      const value=stampURL(quote?quoted:unquoted,cacheKey);
      return `${prefix}${quote||""}${value}${quote||""}`;
    });
  }
  // Keep comments and inline script contents intact, including HTML-looking
  // strings. Only the opening resource tags have their local URLs changed.
  const resources=/<!--[\s\S]*?-->|(<script\b(?:[^>"']|"[^"]*"|'[^']*')*>)([\s\S]*?<\/script\s*>)|<link\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  return html.replace(resources,(match,script,contents)=>{
    if(match.startsWith("<!--")) return match;
    return script?attribute(script,"src")+contents:attribute(match,"href");
  });
}

function stampBadge(html,version) {
  const visibleSpans=/<!--[\s\S]*?-->|<script\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/script\s*>|(<span\b(?:[^>"']|"[^"]*"|'[^']*')*>)([^<]*)(<\/span\s*>)/gi;
  return html.replace(visibleSpans,(match,opening,text,closing)=>{
    if(!opening||!/\sid\s*=\s*(?:"app-version"|'app-version'|app-version(?=\s|>))/i.test(opening)) return match;
    return opening+text.replace(/^(\s*)[\s\S]*?(\s*)$/,(body,leading,trailing)=>`${leading}v${version}${trailing}`)+closing;
  });
}

function stamp({root,runNumber,firstReleaseRunNumber,commit,builtAt,runAttempt=1,development=false}={}) {
  if(typeof root!=="string"||!root.trim()) throw new TypeError("A project root is required.");
  const buildNumber=positiveInteger(runNumber,"GITHUB_RUN_NUMBER");
  const firstRun=positiveInteger(firstReleaseRunNumber,"COOKBOOK_VERSION_START_RUN");
  if(buildNumber<firstRun) throw new TypeError("GITHUB_RUN_NUMBER must be at least COOKBOOK_VERSION_START_RUN.");
  const attempt=positiveInteger(runAttempt,"GITHUB_RUN_ATTEMPT");
  if(typeof commit!=="string"||!/^[\da-f]{40}$/i.test(commit)) throw new TypeError("GITHUB_SHA must be a full 40-character hexadecimal commit hash.");
  if(typeof builtAt!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(builtAt)||!Number.isFinite(Date.parse(builtAt))) {
    throw new TypeError("builtAt must be a valid UTC ISO timestamp.");
  }
  const timestamp=new Date(builtAt).toISOString();
  if(timestamp.replace(".000Z","Z")!==builtAt.replace(".000Z","Z")) throw new TypeError("builtAt must be a valid UTC ISO timestamp.");
  if(typeof development!=="boolean") throw new TypeError("development must be a boolean.");
  const normalizedCommit=commit.toLowerCase();
  const cacheKey=`${normalizedCommit.slice(0,12)}-${buildNumber}${attempt>1?`-${attempt}`:""}`;
  const projectRoot=resolve(root);
  const indexPath=join(projectRoot,"index.html");
  const versionPath=join(projectRoot,"version.js");
  const source=readFileSync(versionPath,"utf8");
  const series=/^\s*(?:version|"version")\s*:\s*"((?:0|[1-9]\d*)\.(?:0|[1-9]\d*))\.\d+(?:-r[1-9]\d*)?"\s*,/m.exec(source)?.[1];
  if(!series) throw new TypeError("version.js must declare a major.minor.patch release version.");
  const patch=String(buildNumber-firstRun+1).padStart(2,"0");
  const version=`${series}.${patch}${attempt>1?`-r${attempt}`:""}`;
  const metadata={version,commit:normalizedCommit,buildNumber,runAttempt:attempt,builtAt:timestamp,development};
  // Validate inputs and read/transform the entire page before touching either
  // file, so an invalid CI environment cannot leave partially stamped assets.
  const original=readFileSync(indexPath,"utf8");
  const rewritten=stampBadge(stampReferences(original,cacheKey),metadata.version);
  const newline=original.includes("\r\n")?"\r\n":"\n";
  const versionSource=`window.LECOOOKBOOOK_VERSION = Object.freeze(${JSON.stringify(metadata,null,2)});\n`.replaceAll("\n",newline);
  writeFileSync(versionPath,versionSource,"utf8");
  writeFileSync(indexPath,rewritten,"utf8");
  return {...metadata,cacheKey};
}

if(require.main===module) {
  try {
    const result=stamp({
      root:resolve(__dirname,".."),
      runNumber:process.env.GITHUB_RUN_NUMBER,
      firstReleaseRunNumber:process.env.COOKBOOK_VERSION_START_RUN,
      runAttempt:process.env.GITHUB_RUN_ATTEMPT||1,
      commit:process.env.GITHUB_SHA,
      builtAt:new Date().toISOString()
    });
    console.log(`Stamped version ${result.version} (${result.commit.slice(0,12)}).`);
  } catch(error) {
    console.error(error.message);
    process.exitCode=1;
  }
}

module.exports={stamp};
