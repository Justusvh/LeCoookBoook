const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source = readFileSync(join(__dirname,"../apps-script-proof/Code.gs"),"utf8");
const frontend = "https://justusvh.github.io/LeCoookBoook/apps-script-proof/";
const scriptURL = "https://script.google.com/macros/s/mock_id/exec";
const code = "c".repeat(43), token = "t".repeat(43);

function routes(t) {
  const user = {sub:"verified-subject",email:"reader@gmail.com",role:"reader"};
  const fake = {
    PropertiesService:{getScriptProperties:()=>({getProperties:()=>({
      PROOF_FRONTEND_URL:frontend, PROOF_SCRIPT_URL:scriptURL,
      PROOF_GOOGLE_CLIENT_ID:"proof.apps.googleusercontent.com", PROOF_GOOGLE_CLIENT_SECRET:"fake-secret-for-test",
      PROOF_AUTH_KEY:"s".repeat(43)
    })})},
    ContentService:{MimeType:{JSON:"json"},createTextOutput(text){ return {text,setMimeType(){return this;}}; }},
    HtmlService:{createHtmlOutput(html){ return {html,setTitle(){return this;},addMetaTag(){return this;}}; }},
    proofAuthStart_:t.mock.fn((challenge,config) => { assert.equal(config.redirectUri,scriptURL); return `https://accounts.google.com/test?challenge=${challenge}`; }),
    proofAuthCallback_:t.mock.fn(params => params.error ? {error:"denied"} : {code}),
    proofAuthExchange_:t.mock.fn((handoff,verifier,config) => {
      assert.equal(handoff,code);
      assert.equal(verifier,"verifier");
      assert.ok(config.authKey);
      return {actor:user,token,expiresAt:Date.now()+1000};
    }),
    proofAuthAuthenticate_:t.mock.fn(value => {
      if (value !== token) throw Object.assign(new Error("Sign in again."),{status:401,reason:"sessionExpired"});
      return user;
    }),
    proofAuthLogout_:t.mock.fn(),
    ProofDrive:{list:t.mock.fn(()=>({recipes:[]})),create:t.mock.fn(()=>{
      throw Object.assign(new Error("This account has Reader access."),{code:"readOnly"});
    })}
  };
  const {doGet,doPost} = runInNewContext(`${source}\n({doGet,doPost})`, fake);
  return {fake,user,get:(parameter,parameters)=>doGet({parameter,parameters}).html,
    post:(request,type="text/plain;charset=UTF-8")=>JSON.parse(doPost({postData:{type,contents:JSON.stringify(request)}}).text)};
}

test("the Apps Script proof uses a public probe and fixed top-level return for Google callback", t => {
  const {get,post,fake} = routes(t);
  assert.deepEqual(post({action:"probe"}),{ok:true,data:{ready:true}});
  assert.deepEqual(post({action:"start",challenge:"browser"}),{ok:true,data:{url:"https://accounts.google.com/test?challenge=browser"}});
  assert.match(get({state:"google-state",code:"google-code",returnTo:"https://foreign.example"}),/target="_top"/);
  assert.ok(get({state:"s",code:"google-code"}).includes(`${frontend}#auth=${code}`));
  assert.ok(get({state:"s",error:"access_denied"}).includes(`${frontend}#auth_error=denied`));
  assert.ok(get({state:"s",code:"google-code"},{state:["one","two"]}).includes(`${frontend}#auth_error=invalid_state`));
  assert.equal(fake.proofAuthCallback_.mock.callCount(),3);
  assert.equal(post({action:"exchange",code,verifier:"verifier"}).data.token,token);
});

test("the proof routes authenticate before Drive, ignore supplied identity and preserve authorization errors", t => {
  const {post,fake,user} = routes(t);
  assert.equal(post({action:"list"}).status,401);
  assert.equal(fake.ProofDrive.list.mock.callCount(),0);
  assert.equal(post({action:"probe"},"application/json").status,400);
  const rejected = post({action:"create",token,role:"admin",sub:"forged",recipe:{title:"Test",note:""}});
  assert.equal(rejected.status,403);
  assert.equal(rejected.reason,"readOnly");
  assert.equal(fake.ProofDrive.create.mock.calls[0].arguments[0],user);
  assert.deepEqual(post({action:"list",token}),{ok:true,data:{recipes:[]}});
  assert.deepEqual(post({action:"logout",token}),{ok:true});
  assert.equal(fake.proofAuthLogout_.mock.calls[0].arguments[0],token);
});
