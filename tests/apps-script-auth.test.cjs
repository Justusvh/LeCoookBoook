const assert = require("node:assert/strict");
const {createHash, createHmac, randomBytes, randomUUID} = require("node:crypto");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");

const source = ["Auth.gs","Members.gs"].map(file=>readFileSync(join(__dirname,"..","apps-script",file),"utf8")).join("\n");
const config = {googleClientId:"cookbook-client",googleClientSecret:"mock-secret",frontendURL:"https://justusvh.github.io/LeCoookBoook/",
  authKey:randomBytes(32).toString("base64url"), adminEmails:["admin@gmail.com","person@external.example"],adminSubjects:[]};
const challengeFor = verifier => createHash("sha256").update(verifier).digest("base64url");
const copy = value => JSON.parse(JSON.stringify(value));

function fixture() {
  const cache = new Map(), properties = new Map(), calls = [];
  let timestamp = 1780000000000, provider, acquired = false;
  const clock = class extends Date { static now() { return timestamp; } };
  const scriptCache = {get:key=>cache.get(key)??null,put:(key,value)=>cache.set(key,value),remove:key=>cache.delete(key)};
  const boot = () => runInNewContext(`${source}
    ({
      start:cookbookAuthStart_, exchange:cookbookAuthExchange_,
      authenticate:(token, config)=>cookbookAuthActor_(cookbookAuthSession_(token, config).identity, config),
      identity:(token, config)=>cookbookAuthSession_(token, config).identity,
      restore:cookbookRestoreSession_, logout:cookbookAuthLogout_,
      contributors:cookbookContributors_, invite:cookbookInviteContributor_, accept:cookbookAcceptInvite_,
      add:cookbookAddContributor_, remove:cookbookRemoveContributor_
    })`,{
    Date:clock,
    Utilities:{getUuid:randomUUID, Charset:{UTF_8:"utf8"}, DigestAlgorithm:{SHA_256:"sha256"},
      base64EncodeWebSafe:value=>Buffer.from(value).toString("base64url"),base64DecodeWebSafe:value=>Buffer.from(value,"base64url"),
      newBlob:bytes=>({getDataAsString:()=>Buffer.from(bytes).toString("utf8")}),
      computeDigest:(algorithm,value)=>createHash(algorithm).update(value).digest(),
      computeHmacSha256Signature:(value,key)=>createHmac("sha256",key).update(value).digest()},
    CacheService:{getScriptCache:()=>scriptCache},
    PropertiesService:{getScriptProperties:()=>({
      getProperty:key=>properties.get(key)??null,
      getProperties:()=>Object.fromEntries(properties),
      setProperty:(key,value)=>properties.set(key,value),
      setProperties:values=>Object.entries(values).forEach(([key,value])=>properties.set(key,value)),
      deleteProperty:key=>properties.delete(key)
    })},
    LockService:{getScriptLock:()=>({tryLock(){ if (acquired) return false; acquired=true; return true; },releaseLock(){ acquired=false; }})},
    UrlFetchApp:{fetch(url,options){
      assert.equal(acquired,false,"Avoid holding the shared Apps Script lock during Google network calls.");
      calls.push({url,options,body:new URLSearchParams(options.payload)});
      if (!provider) throw new Error("Unexpected request");
      return provider();
    }}
  });
  const api = boot();
  function start(settings=config) {
    const verifier="b".repeat(43), url=new URL(api.start(challengeFor(verifier),settings));
    return {verifier,url,state:url.searchParams.get("state"),nonce:url.searchParams.get("nonce")};
  }
  function selectProvider(attempt, overrides={}, status=200) {
    const fullClaims={iss:"https://accounts.google.com",aud:config.googleClientId,nonce:attempt.nonce,
      email_verified:true,sub:"google-subject",email:"ordinary@gmail.com",iat:clock.now()/1000,exp:clock.now()/1000+60,...overrides};
    const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
    provider=()=>({getResponseCode:()=>status,getContentText:()=>JSON.stringify({id_token:`${encode({alg:"RS256"})}.${encode(fullClaims)}.google-response`})});
  }
  function signIn(overrides={},settings=config) {
    const attempt=start(settings);
    selectProvider(attempt,overrides);
    return api.exchange(attempt.state,"google-code",attempt.verifier,settings);
  }
  return {api,start,selectProvider,signIn,calls,properties,boot,resetCache:()=>cache.clear(),advance:ms=>{timestamp+=ms;}};
}

test("Google returns directly to the cookbook and verified unlisted accounts get reader access",()=>{
  const {api,start,selectProvider,calls}=fixture();
  const attempt=start();
  assert.equal(attempt.url.origin,"https://accounts.google.com");
  assert.equal(attempt.url.searchParams.get("redirect_uri"),config.frontendURL);
  assert.equal(attempt.url.searchParams.get("response_type"),"code");
  assert.equal(attempt.url.searchParams.get("scope"),"openid email profile");
  assert.equal(attempt.url.searchParams.get("include_granted_scopes"),"false");
  assert.equal(attempt.url.searchParams.get("access_type"),"online");
  assert.equal(attempt.url.searchParams.get("code_challenge_method"),"S256");
  selectProvider(attempt);
  const session=api.exchange(attempt.state,"google-code",attempt.verifier,config);
  assert.deepEqual(copy(session.actor),{sub:"google-subject",email:"ordinary@gmail.com",role:"reader"});
  assert.deepEqual(copy(api.authenticate(session.token,config)),copy(session.actor));
  assert.deepEqual(Object.keys(session).sort(),["actor","expiresAt","token"]);
  assert.equal(calls[0].url,"https://oauth2.googleapis.com/token");
  assert.equal(calls[0].options.followRedirects,false);
  assert.equal(calls[0].options.validateHttpsCertificates,true);
  assert.equal(calls[0].body.get("redirect_uri"),config.frontendURL);
  assert.equal(calls[0].body.get("code"),"google-code");
  assert.equal(calls[0].body.get("grant_type"),"authorization_code");
  assert.equal(challengeFor(calls[0].body.get("code_verifier")),attempt.url.searchParams.get("code_challenge"));
});

test("the browser verifier is checked before a pending OAuth attempt is consumed",()=>{
  const {api,start,selectProvider,calls}=fixture();
  const attempt=start();
  selectProvider(attempt);
  assert.throws(()=>api.exchange("w".repeat(43),"google-code",attempt.verifier,config),{reason:"invalidSignIn"});
  assert.throws(()=>api.exchange(attempt.state,"google-code","c".repeat(43),config),{reason:"invalidSignIn"});
  assert.throws(()=>api.exchange(attempt.state,"",attempt.verifier,config),{reason:"invalidSignIn"});
  assert.equal(calls.length,0);
  const {token}=api.exchange(attempt.state,"google-code",attempt.verifier,config);
  assert.throws(()=>api.exchange(attempt.state,"google-code",attempt.verifier,config),{reason:"invalidSignIn"});
  assert.equal(calls.length,1);
  api.logout(token,config);
  assert.throws(()=>api.authenticate(token,config),{reason:"sessionExpired"});
});

test("expired attempts and rejected exchanges cannot establish a session",()=>{
  const {api,start,selectProvider,signIn,calls,properties,advance}=fixture();
  const expired=start();
  advance(15*60000);
  assert.throws(()=>api.exchange(expired.state,"google-code",expired.verifier,config),{reason:"invalidSignIn"});
  assert.equal(calls.length,0);
  const unavailable=start();
  assert.throws(()=>api.exchange(unavailable.state,"google-code",unavailable.verifier,config),{reason:"google_unavailable"});
  const failed=start();
  selectProvider(failed,{},400);
  assert.throws(()=>api.exchange(failed.state,"google-code",failed.verifier,config),{reason:"google_error"});
  assert.throws(()=>api.exchange(failed.state,"google-code",failed.verifier,config),{reason:"invalidSignIn"});
  assert.equal(properties.size,0);
  const {token}=signIn();
  advance(7 * 24 * 60 * 60000);
  assert.throws(()=>api.authenticate(token,config),{reason:"sessionExpired"});
});

test("admin roles require trusted Gmail or Workspace email or an exact authorized subject",()=>{
  const {signIn}=fixture();
  assert.equal(signIn({email:"WRITER@gmail.com"}).actor.role,"reader");
  assert.equal(signIn({email:"admin@gmail.com",role:"reader"}).actor.role,"admin");
  assert.equal(signIn({email:"unlisted@gmail.com",role:"admin"}).actor.role,"reader");
  assert.equal(signIn({email:"person@external.example"}).actor.role,"reader");
  assert.equal(signIn({email:"person@external.example",hd:"external.example"}).actor.role,"admin");
  assert.equal(signIn({email:"person@external.example"},{...config,adminSubjects:["google-subject"]}).actor.role,"admin");
});

test("sign-in refuses incorrect issuer, audience, nonce, expiry or unverified email returned by the provider",()=>{
  const {api,start,selectProvider}=fixture();
  for (const overrides of [
    {iss:"https://example.test/"},{aud:"different-client"},{azp:"different-client"},{nonce:"wrong"},
    {exp:0},{iat:0},{email_verified:false},{sub:""},{email:"invalid"}
  ]) {
    const attempt=start();
    selectProvider(attempt,overrides);
    assert.throws(()=>api.exchange(attempt.state,"google-code",attempt.verifier,config),{reason:"unverified_identity"},JSON.stringify(overrides));
  }
});

test("seven-day sessions survive execution and cache replacement, obey current roles, and logout revokes them",()=>{
  const {signIn,boot,resetCache,properties,advance}=fixture();
  const {token,expiresAt}=signIn({email:"admin@gmail.com"});
  assert.equal(expiresAt,1780000000000 + 7 * 24 * 60 * 60000);
  assert.equal([...properties.keys()].some(key=>key.includes(token)),false);
  assert.equal([...properties.values()].some(value=>value.includes(token)),false);

  resetCache();
  advance(6 * 24 * 60 * 60000);
  const updatedScript=boot();
  assert.equal(updatedScript.authenticate(token,config).role,"admin");
  assert.equal(updatedScript.authenticate(token,{...config,adminEmails:[]}).role,"reader");
  assert.throws(()=>updatedScript.authenticate(token,{...config,authKey:randomBytes(32).toString("base64url")}),{reason:"sessionExpired"});
  updatedScript.logout(token,config);
  assert.throws(()=>boot().authenticate(token,config),{reason:"sessionExpired"});
});

test("per-account records are bounded and expired records are cleaned when a new session is made",()=>{
  const {api,signIn,properties,advance}=fixture();
  const sessions=Array.from({length:9},()=>signIn());
  assert.equal(properties.size,8);
  assert.throws(()=>api.authenticate(sessions[0].token,config),{reason:"sessionExpired"});
  assert.equal(api.authenticate(sessions[8].token,config).role,"reader");
  advance(7 * 24 * 60 * 60000);
  const next=signIn();
  assert.equal(properties.size,1);
  assert.equal(api.authenticate(next.token,config).role,"reader");
});

test("invites require a matching verified email and bind membership to the Google subject",()=>{
  const {api,signIn,properties,boot,resetCache}=fixture();
  const admin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const invitee = signIn({sub:"invited-account",email:"person@other.example"});
  const wrong = signIn({sub:"another-account",email:"other@gmail.com"});
  const adminIdentity = api.identity(admin.token,config);
  const inviteeIdentity = api.identity(invitee.token,config);
  assert.throws(()=>api.invite(inviteeIdentity,"friend@gmail.com",config),{reason:"cookbookAdminRequired"});
  assert.throws(()=>api.contributors(inviteeIdentity,config),{reason:"contributorRosterAdminRequired"});

  const invite = api.invite(adminIdentity,"  PERSON@OTHER.EXAMPLE ",config);
  assert.equal(Object.hasOwn(invite,"email"),false);
  assert.match(invite.invitation,/^[\w-]{43}$/);
  assert.equal(properties.has(invite.invitation),false);
  assert.equal([...properties.values()].some(value=>value.includes(invite.invitation)),false);
  assert.deepEqual(copy(api.contributors(adminIdentity,config).invitations),[
    {id:invite.id,email:"person@other.example",expiresAt:invite.expiresAt}
  ]);
  assert.throws(()=>api.accept(api.identity(wrong.token,config),invite.invitation,config),{reason:"inviteEmailMismatch"});
  assert.equal(api.accept(inviteeIdentity,invite.invitation,config).actor.role,"writer");
  assert.throws(()=>api.accept(inviteeIdentity,invite.invitation,config),{reason:"inviteUnavailable"});

  resetCache();
  assert.equal(boot().authenticate(invitee.token,config).role,"writer");
  assert.equal(signIn({sub:"invited-account",email:"updated@gmail.com"}).actor.role,"writer");
  assert.equal(signIn({sub:"unapproved-subject",email:invitee.actor.email}).actor.role,"reader");
  const list = copy(api.contributors(adminIdentity,config));
  assert.equal(list.contributors.find(member=>member.email==="person@other.example").role,"writer");
  assert.deepEqual(list.invitations,[]);
});

test("Google-hosted invitations become contributor access on ordinary sign-in",()=>{
  const {api,selectProvider,signIn,start}=fixture();
  const admin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const sponsor = api.identity(admin.token,config);
  const gmail = api.invite(sponsor,"  COOK@gmail.com ",config);
  const workspace = api.invite(sponsor,"cook@family.example",config);
  const external = api.invite(sponsor,"cook@external.example",config);

  const unverified = start();
  selectProvider(unverified,{email:"cook@gmail.com",email_verified:false});
  assert.throws(()=>api.exchange(unverified.state,"google-code",unverified.verifier,config),{reason:"unverified_identity"});
  assert.equal(signIn({sub:"other",email:"cook+other@gmail.com"}).actor.role,"reader");
  assert.equal(signIn({sub:"external",email:"cook@external.example"}).actor.role,"reader");
  assert.deepEqual(copy(api.contributors(sponsor,config).invitations.map(invite=>invite.id)),[gmail.id,workspace.id,external.id]);

  const cook = signIn({sub:"cook",email:"cook@gmail.com"});
  assert.equal(cook.actor.role,"writer");
  assert.equal(api.authenticate(cook.token,config).role,"writer");
  assert.equal(signIn({sub:"workspace",email:"cook@family.example",hd:"family.example"}).actor.role,"writer");
  assert.equal(signIn({sub:"another-subject",email:"cook@gmail.com"}).actor.role,"reader");
  assert.deepEqual(copy(api.contributors(sponsor,config).invitations.map(invite=>invite.id)),[external.id]);
});

test("an existing reader session can use an invite issued before its sign-in",()=>{
  const {api,signIn,properties,advance,boot}=fixture();
  const admin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const adminIdentity = api.identity(admin.token,config);
  const claims = {sub:"reader",email:"reader@gmail.com"};
  const older = signIn(claims);
  advance(1000);
  const invite = api.invite(adminIdentity,claims.email,config);
  assert.equal(api.restore(older.token,config).actor.role,"reader");

  // Simulate a reader who signed in before automatic acceptance was available.
  const key = `cookbook-invite:v1:${invite.id}`;
  const pending = properties.get(key);
  properties.delete(key);
  advance(1000);
  const reader = signIn(claims);
  assert.equal(reader.actor.role,"reader");
  properties.set(key,pending);

  const updatedScript = boot();
  assert.equal(updatedScript.restore(reader.token,config).actor.role,"writer");
  assert.equal(updatedScript.restore(older.token,config).actor.role,"writer");
  assert.deepEqual(copy(updatedScript.contributors(adminIdentity,config).invitations),[]);
});

test("only admins can invite contributors and see full addresses for members and pending invitations",()=>{
  const {api,signIn}=fixture();
  const admin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const person = signIn({sub:"approved",email:"amber@family.example"});
  const adminIdentity = api.identity(admin.token,config);
  const writerIdentity = api.identity(person.token,config);
  const membership = api.invite(adminIdentity,person.actor.email,config);
  assert.equal(api.accept(writerIdentity,membership.invitation,config).actor.role,"writer");
  assert.throws(()=>api.invite(writerIdentity,"writer-invite@example.com",config),{reason:"cookbookAdminRequired"});
  assert.throws(()=>api.contributors(writerIdentity,config),{reason:"contributorRosterAdminRequired"});
  const shortInvite = api.invite(adminIdentity,"a@q.example",config);
  const adminInvite = api.invite(adminIdentity,"xy@family.example",config);
  const adminRoster = copy(api.contributors(adminIdentity,config));

  assert.deepEqual(adminRoster.contributors.find(entry=>entry.email===admin.actor.email),{
    email:admin.actor.email,role:"admin"
  });
  assert.ok(adminRoster.contributors.some(entry=>entry.email===person.actor.email && entry.role==="writer"));
  assert.deepEqual(adminRoster.invitations,[
    {id:shortInvite.id,email:"a@q.example",expiresAt:shortInvite.expiresAt},
    {id:adminInvite.id,email:"xy@family.example",expiresAt:adminInvite.expiresAt}
  ]);
});

test("only admins see active signed-in readers and can grant access to the selected Google account",()=>{
  const {api,signIn,advance,boot}=fixture();
  const admin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const adminIdentity = api.identity(admin.token,config);
  const writerClaims = {sub:"writer",email:"writer@gmail.com"};
  api.invite(adminIdentity,writerClaims.email,config);
  const writer = signIn(writerClaims);
  const older = signIn({sub:"reader",email:"previous@external.example"});
  advance(1000);
  const reader = signIn({sub:"reader",email:"reader@external.example"});
  const pending = api.invite(adminIdentity,reader.actor.email,config);
  const unrelated = api.invite(adminIdentity,"reader@gmail.com",config);
  assert.equal(api.restore(reader.token,config).actor.role,"reader");

  const roster = copy(api.contributors(adminIdentity,config));
  assert.equal(roster.signedInReaders.length,1);
  const [{id}] = roster.signedInReaders;
  assert.match(id,/^[\w-]{43}$/);
  assert.deepEqual(roster.signedInReaders,[{
    id,email:reader.actor.email,signedInAt:1780000001000,hasPendingInvitation:true
  }]);
  for (const account of [reader,writer]) {
    const identity = api.identity(account.token,config);
    assert.throws(()=>api.contributors(identity,config),{reason:"contributorRosterAdminRequired"});
    assert.throws(()=>api.add(identity,id,config),{reason:"cookbookAdminRequired"});
  }

  api.add(adminIdentity,id,config);
  api.add(adminIdentity,id,config);
  const updatedScript = boot();
  assert.equal(updatedScript.restore(reader.token,config).actor.role,"writer");
  assert.equal(updatedScript.restore(older.token,config).actor.role,"writer");
  assert.throws(()=>api.accept(api.identity(reader.token,config),pending.invitation,config),{reason:"inviteUnavailable"});
  const updated = copy(updatedScript.contributors(adminIdentity,config));
  assert.equal(updated.contributors.filter(entry=>entry.id===id).length,1);
  assert.deepEqual(updated.invitations.map(entry=>entry.id),[unrelated.id]);
  assert.deepEqual(updated.signedInReaders,[]);
  const otherAccount = signIn({sub:"another-subject",email:reader.actor.email});
  const [otherReader] = api.contributors(adminIdentity,config).signedInReaders;
  assert.notEqual(otherReader.id,id);
  assert.throws(()=>api.add(adminIdentity,otherReader.id,config),{reason:"contributorExists"});
  assert.equal(api.restore(otherAccount.token,config).actor.role,"reader");
});

test("an admin grant rechecks session expiry and logout after the reader list loads",()=>{
  const {api,signIn,advance}=fixture();
  signIn({sub:"expiring",email:"expired@example.org"});
  advance(1000);
  const admin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const loggedOut = signIn({sub:"leaving",email:"leaver@example.org"});
  const adminIdentity = api.identity(admin.token,config);
  const {signedInReaders} = api.contributors(adminIdentity,config);
  assert.equal(signedInReaders.length,2);

  api.logout(loggedOut.token,config);
  advance(7 * 24 * 60 * 60000 - 1000);
  assert.equal(api.contributors(adminIdentity,config).signedInReaders.length,0);
  for (const {id} of signedInReaders) assert.throws(()=>api.add(adminIdentity,id,config),{status:404});
  assert.equal(api.contributors(adminIdentity,config).contributors.some(entry=>entry.role==="writer"),false);
});

test("pending invitations from non-admin sponsors cannot grant access and admins can reissue them",()=>{
  const {api,signIn,properties}=fixture();
  const admin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const adminIdentity = api.identity(admin.token,config);
  const writerClaims = {sub:"writer",email:"writer@gmail.com"};
  api.invite(adminIdentity,writerClaims.email,config);
  const writer = signIn(writerClaims);
  const sponsor = api.identity(writer.token,config);
  const invitee = {sub:"third-person",email:"third@gmail.com"};
  // Create the same stored invitation a writer could issue before the restriction.
  const original = api.invite(sponsor,invitee.email,{...config,adminSubjects:[sponsor.sub]});
  const reader = signIn(invitee);
  assert.equal(reader.actor.role,"reader");
  assert.equal(api.restore(reader.token,config).actor.role,"reader");
  assert.equal(api.restore(writer.token,config).actor.role,"writer");
  assert.throws(()=>api.accept(api.identity(reader.token,config),original.invitation,config),{reason:"inviteUnavailable"});
  assert.deepEqual(copy(api.contributors(adminIdentity,config).invitations),[]);

  const reissued = api.invite(adminIdentity,invitee.email,config);
  assert.deepEqual(copy(api.contributors(adminIdentity,config).invitations.map(entry=>entry.id)),[reissued.id]);
  assert.ok(properties.has(`cookbook-invite:v1:${original.id}`));
  assert.throws(()=>api.accept(api.identity(reader.token,config),original.invitation,config),{reason:"inviteUnavailable"});
  assert.equal(api.accept(api.identity(reader.token,config),reissued.invitation,config).actor.role,"writer");
});

test("an admin can revoke writer access and pending invitations",()=>{
  const {api,signIn}=fixture();
  const admin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const person = signIn({sub:"approved",email:"approved@gmail.com"});
  const third = signIn({sub:"third-person",email:"third@gmail.com"});
  const adminIdentity = api.identity(admin.token,config);
  const sponsor = api.identity(person.token,config);
  const invite = api.invite(adminIdentity,person.actor.email,config);
  api.accept(sponsor,invite.invitation,config);
  const member = api.contributors(adminIdentity,config).contributors.find(entry=>entry.role==="writer");
  assert.throws(()=>api.remove(sponsor,member.id,config),{reason:"cookbookAdminRequired"});
  assert.deepEqual(copy(api.remove(adminIdentity,member.id,config)),{removed:true});
  assert.equal(api.authenticate(person.token,config).role,"reader");
  assert.throws(()=>api.invite(sponsor,"no-longer-allowed@gmail.com",config),{reason:"cookbookAdminRequired"});

  const revocable = api.invite(adminIdentity,third.actor.email,config);
  api.remove(adminIdentity,revocable.id,config);
  assert.throws(()=>api.accept(api.identity(third.token,config),revocable.invitation,config),{reason:"inviteUnavailable"});
  assert.equal(signIn({sub:third.actor.sub,email:third.actor.email}).actor.role,"reader");
});

test("expired invitations cannot be claimed, are pruned on the next change, and do not exhaust contributor capacity",()=>{
  const {api,signIn,advance,properties}=fixture();
  const admin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const actor = api.identity(admin.token,config);
  const invites = Array.from({length:8},(_, index)=>api.invite(actor,`cook${index}@gmail.com`,config));
  assert.throws(()=>api.invite(actor,"cook0@gmail.com",config),{reason:"inviteExists"});
  assert.throws(()=>api.invite(actor,"additional@gmail.com",config),{reason:"inviteCapacity"});
  assert.equal(invites[0].expiresAt,1780000000000 + 7 * 24 * 60 * 60000);

  advance(7 * 24 * 60 * 60000);
  const replacementAdmin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const recipient = signIn({sub:"recipient",email:"cook0@gmail.com"});
  assert.equal(recipient.actor.role,"reader");
  assert.throws(()=>api.accept(api.identity(recipient.token,config),invites[0].invitation,config),{reason:"inviteUnavailable"});
  api.invite(api.identity(replacementAdmin.token,config),recipient.actor.email,config);
  assert.equal([...properties.keys()].filter(key=>key.startsWith("cookbook-invite:")).length,1);
});

test("the total invitation limit still permits existing invitees to join",()=>{
  const {api,signIn,properties}=fixture();
  const admin = signIn({sub:"bootstrap",email:"admin@gmail.com"});
  const recipient = signIn({sub:"recipient",email:"invited@gmail.com"});
  const adminIdentity = api.identity(admin.token,config);
  const settings = {...config,adminSubjects:Array.from({length:47},(_, index)=>`other-sponsor-${index}`)};
  const invite = api.invite(adminIdentity,recipient.actor.email,settings);
  for (const [index, sub] of settings.adminSubjects.entries()) {
    properties.set(`cookbook-invite:v1:existing-${index}`,JSON.stringify({
      email:`other-${index}@gmail.com`, expiresAt:invite.expiresAt, sponsor:{sub}
    }));
  }
  assert.throws(()=>api.invite(adminIdentity,"too-many@gmail.com",settings),{reason:"inviteCapacity"});
  assert.equal(api.accept(api.identity(recipient.token,config),invite.invitation,settings).actor.role,"writer");
  assert.match(api.invite(adminIdentity,"room-now@gmail.com",settings).invitation,/^[\w-]{43}$/);
});
