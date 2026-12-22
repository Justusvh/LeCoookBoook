const assert = require("node:assert/strict");
const {mkdtempSync,readFileSync,writeFileSync,rmSync,readdirSync} = require("node:fs");
const {tmpdir} = require("node:os");
const {join,dirname,resolve} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");
const {stamp} = require("../scripts/stamp-version.cjs");

const commit="1234567890abcdef1234567890abcdef12345678";
const builtAt="2026-12-07T12:00:00.000Z";
const html=`<!doctype html>
<link rel="stylesheet" href="frontend/styles.css?v=old">
<script src="version.js?v=dev"></script>
<script src="frontend/config.js?v=old"></script>
<script src="frontend/app.js?v=old"></script>
`;

function fixture(t,content=html,version="0.2.01") {
  const root=mkdtempSync(join(tmpdir(),"lecoookboook-version-"));
  t.after(()=>{
    assert.equal(dirname(resolve(root)),resolve(tmpdir()),"Only the dedicated temporary fixture folder can be removed");
    rmSync(root,{recursive:true,force:true});
  });
  writeFileSync(join(root,"index.html"),content);
  writeFileSync(join(root,"version.js"),`window.LECOOOKBOOOK_VERSION = Object.freeze({\n  version: "${version}",\n  development: true\n});\n`);
  return root;
}
function stampBuild(root,options={}) {
  return stamp({root,runNumber:109,firstReleaseRunNumber:"109",commit,builtAt,...options});
}
function metadata(root) {
  const context={window:{}};
  runInNewContext(readFileSync(join(root,"version.js"),"utf8"),context);
  return context.window.LECOOOKBOOOK_VERSION;
}

test("successive deployments advance the release version and stamp every local resource consistently",t=>{
  const root=fixture(t);
  const first=stampBuild(root,{runNumber:"109"});
  const deployed=metadata(root);
  assert.equal(deployed.version,"0.2.01");
  assert.equal(deployed.commit,commit);
  assert.equal(deployed.buildNumber,109);
  assert.equal(deployed.runAttempt,1);
  assert.equal(deployed.builtAt,builtAt);
  assert.equal(deployed.development,false);
  assert.ok(Object.isFrozen(deployed));
  assert.equal(readFileSync(join(root,"index.html"),"utf8"),html.replaceAll("?v=old",`?v=${first.cacheKey}`).replace("?v=dev",`?v=${first.cacheKey}`));
  const next=stampBuild(root,{runNumber:110,commit:"abcdef1234567890abcdef1234567890abcdef12",builtAt:"2026-12-07T13:00:00Z"});
  assert.equal(metadata(root).version,"0.2.02");
  assert.equal(metadata(root).builtAt,"2026-12-07T13:00:00.000Z");
  assert.notEqual(next.cacheKey,first.cacheKey);
  const page=readFileSync(join(root,"index.html"),"utf8");
  assert.equal(page.match(new RegExp(next.cacheKey,"g")).length,4);
  assert.ok(!page.includes(first.cacheKey));
  assert.deepEqual([...page.matchAll(/src="([^?"]+)/g)].map(match=>match[1]),["version.js","frontend/config.js","frontend/app.js"]);
});

test("the source selects the release series and skipped runs advance its deployment number",t=>{
  const root=fixture(t,html,"2.3.4");
  stampBuild(root,{firstReleaseRunNumber:80,runNumber:80});
  assert.equal(metadata(root).version,"2.3.01");
  stampBuild(root,{firstReleaseRunNumber:80,runNumber:83});
  assert.equal(metadata(root).version,"2.3.04");
});

test("cache stamping preserves external resources, route hashes, query data, comments and inline scripts",t=>{
  const content=`<link href="https://fonts.example/styles.css?v=external" rel="stylesheet">
<script src="//cdn.example/app.js?v=external"></script>
<script src="data:text/javascript,console.log(1)"></script>
<script src="blob:fixture.js"></script>
<link rel="stylesheet" href="./styles.css?theme=dark&amp;v=old#palette">
<script async src='./module.mjs?mode=prod#entry'></script>
<script src=/assets/app.js?v=old></script>
<script src="#/recipe/app.js"></script>
<a href="#/settings">Settings</a>
<img src="photo.png?v=keep">
<!-- <script src="comment.js?v=keep"></script> -->
<script>window.template = '<script src="inline-string.js?v=keep">';</script>
`;
  const root=fixture(t,content);
  const result=stampBuild(root);
  const expected=content.replace("./styles.css?theme=dark&amp;v=old#palette",`./styles.css?theme=dark&amp;v=${result.cacheKey}#palette`)
    .replace("./module.mjs?mode=prod#entry",`./module.mjs?mode=prod&v=${result.cacheKey}#entry`)
    .replace("/assets/app.js?v=old",`/assets/app.js?v=${result.cacheKey}`);
  assert.equal(readFileSync(join(root,"index.html"),"utf8"),expected);
});

test("stamping preserves existing CRLF newlines and a UTF-8 BOM",t=>{
  const content="\ufeff"+html.replaceAll("\n","\r\n");
  const root=fixture(t,content);
  stampBuild(root);
  const page=readFileSync(join(root,"index.html"),"utf8");
  assert.equal(page[0],"\ufeff");
  assert.ok(!/(?<!\r)\n/.test(page));
  assert.equal(page.match(/\r\n/g).length,content.match(/\r\n/g).length);
  assert.ok(!/(?<!\r)\n/.test(readFileSync(join(root,"version.js"),"utf8")));
});

test("reruns add a version suffix and a distinct attempt cache key",t=>{
  const root=fixture(t);
  const first=stampBuild(root);
  const second=stampBuild(root,{runAttempt:"2",commit:commit.toUpperCase()});
  assert.equal(second.version,"0.2.01-r2");
  assert.equal(second.commit,commit);
  assert.notEqual(second.cacheKey,first.cacheKey);
  assert.equal(second.cacheKey,`${first.cacheKey}-2`);
  assert.equal(metadata(root).runAttempt,2);
  const next=stampBuild(root,{runNumber:110});
  assert.equal(next.version,"0.2.02");
});

test("the visible fallback badge is stamped without changing attributes, comments or inline script strings",t=>{
  const content=`<span id="app-version-copy">v0.1.0-dev</span>
<!-- <span id="app-version">keep comment</span> -->
<script>window.badge = '<span id="app-version">keep inline string</span>';</script>
<span class='app-version' id = 'app-version' title="Local development build">  v0.1.0-dev\n</span>
`;
  const root=fixture(t,content);
  stampBuild(root);
  const expected=content.replace("  v0.1.0-dev\n</span>","  v0.2.01\n</span>");
  assert.equal(readFileSync(join(root,"index.html"),"utf8"),expected);
  stampBuild(root,{runNumber:110});
  assert.equal(readFileSync(join(root,"index.html"),"utf8"),expected.replace("v0.2.01","v0.2.02"));
});

test("the published badge displays only the release version and still links to its commit",t=>{
  const root=fixture(t);
  const link={setAttribute() {}};
  const badge={
    removeAttribute() {},
    replaceChildren() {},
    append(child) { this.child=child; }
  };
  const document={getElementById:()=>badge,createElement:()=>link};
  const source=readFileSync(join(__dirname,"../frontend/versionBadge.js"),"utf8");
  for(const [options,version] of [[{},"v0.2.01"],[{runAttempt:2},"v0.2.01-r2"],[{runNumber:208},"v0.2.100"]]) {
    stampBuild(root,options);
    runInNewContext(source,{document,window:{LECOOOKBOOOK_VERSION:metadata(root)}});
    assert.equal(badge.child,link);
    assert.equal(link.textContent,version);
    assert.equal(link.href,`https://github.com/Justusvh/LeCoookBoook/commit/${commit}`);
  }
});

test("invalid build inputs leave both files unchanged and do not expose supplied values",t=>{
  const root=fixture(t);
  const originalIndex=readFileSync(join(root,"index.html"));
  const originalVersion=readFileSync(join(root,"version.js"));
  const invalidNumbers=[undefined,null,0,-1,1.5,"01","1e3","1; secret",Number.MAX_SAFE_INTEGER+1];
  const cases=[
    ...invalidNumbers.map(runNumber=>({runNumber})),
    ...invalidNumbers.map(firstReleaseRunNumber=>({firstReleaseRunNumber})),
    {runNumber:108},
    ...[undefined,"short","x".repeat(40),"private-value-do-not-print"].map(commit=>({commit})),
    ...[undefined,"not-a-date","2026-02-31T12:00:00Z","2026-12-07T12:00:00+01:00"].map(builtAt=>({builtAt})),
    {runAttempt:0},{development:"false"}
  ];
  for(const invalid of cases) {
    assert.throws(()=>stampBuild(root,invalid),error=>{
      assert.ok(!error.message.includes("private-value-do-not-print"));
      assert.ok(!error.message.includes("1; secret"));
      return error instanceof TypeError;
    });
    assert.deepEqual(readFileSync(join(root,"index.html")),originalIndex);
    assert.deepEqual(readFileSync(join(root,"version.js")),originalVersion);
    assert.deepEqual(readdirSync(root).sort(),["index.html","version.js"]);
  }
});

test("a missing input page is detected before writing version metadata",t=>{
  const root=fixture(t);
  const original=readFileSync(join(root,"version.js"));
  rmSync(join(root,"index.html"));
  assert.throws(()=>stampBuild(root),/ENOENT/);
  assert.deepEqual(readFileSync(join(root,"version.js")),original);
});

test("an invalid release version leaves the source files untouched",t=>{
  const root=fixture(t);
  const path=join(root,"version.js");
  const original=readFileSync(path,"utf8").replace("0.2.01","0.2.invalid");
  writeFileSync(path,original);
  assert.throws(()=>stampBuild(root),/major\.minor\.patch/);
  assert.equal(readFileSync(path,"utf8"),original);
  assert.equal(readFileSync(join(root,"index.html"),"utf8"),html);
});
