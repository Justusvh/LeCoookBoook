const cookbookMemberPrefix = "cookbook-member:v1:";
const cookbookMemberCapacity = 100;

function cookbookMemberId_(subject) {
  return cookbookAuthChallenge_(`member:${subject}`);
}

function cookbookMembershipEmail_(value) {
  if (typeof value !== "string") return "";
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^@\s\x00-\x1f\x7f]+@[^@\s\x00-\x1f\x7f]+$/.test(email) ? email : "";
}

function cookbookMembershipForSubject_(subject) {
  const key = cookbookMemberPrefix + cookbookMemberId_(subject);
  const record = cookbookMembershipRecord_(PropertiesService.getScriptProperties().getProperty(key));
  return record?.sub === subject ? record : null;
}

function cookbookMembershipRecord_(raw) {
  try {
    const record = JSON.parse(raw);
    return record && typeof record === "object" ? record : null;
  } catch { return null; }
}

function cookbookMemberState_(properties) {
  const members = [];
  const sessions = new Map();
  for (const [key, value] of Object.entries(properties.getProperties())) {
    if (key.startsWith(cookbookMemberPrefix)) {
      const record = cookbookMembershipRecord_(value);
      if (record?.sub && record.email) members.push({id:key.slice(cookbookMemberPrefix.length), ...record});
    } else if (key.startsWith(cookbookSessionPrefix)) {
      const session = cookbookSessionRecord_(value);
      if (!session) continue;
      const {sub} = session.identity;
      const previous = sessions.get(sub);
      if (!previous || session.expiresAt >= previous.expiresAt) sessions.set(sub, session);
    }
  }
  return {members, sessions:[...sessions.values()]};
}

function cookbookRequireContributor_(actor) {
  if (actor.role === "reader") {
    throw cookbookAuthError_(403, "contributorRequired", "Ask a cookbook admin for contributor access to change the cookbook.");
  }
}

function cookbookRequireMembershipAdmin_(identity, config, reason = "cookbookAdminRequired") {
  if (!cookbookIsAdmin_(identity, config)) {
    throw cookbookAuthError_(403, reason, "Only a cookbook admin can manage contributors.");
  }
}

function cookbookContributors_(identity, config) {
  // Older Pages builds reload the roster after a generic role error, including for writers.
  cookbookRequireMembershipAdmin_(identity, config, "contributorRosterAdminRequired");
  const {members, sessions} = cookbookMemberState_(PropertiesService.getScriptProperties());
  const adminEmails = new Set(config.adminEmails.map(cookbookMembershipEmail_).filter(Boolean));
  adminEmails.add(identity.email);
  const contributors = members.map(({id, sub, email, authoritative, joinedAt}) => {
    const role = cookbookIsAdmin_({sub, email, authoritative}, config) ? "admin" : "writer";
    if (role === "admin") adminEmails.delete(email);
    return {id, email, joinedAt, role};
  });
  for (const email of adminEmails) {
    contributors.push({email, role:"admin"});
  }
  contributors.sort((left, right) => left.email.localeCompare(right.email));
  const memberSubjects = new Set(members.map(member => member.sub));
  const signedInReaders = sessions.filter(({identity}) => !memberSubjects.has(identity.sub) && !cookbookIsAdmin_(identity, config))
    .map(({identity, expiresAt}) => ({
      id:cookbookMemberId_(identity.sub),
      email:identity.email,
      signedInAt:expiresAt - cookbookAuthSessionMilliseconds
    }))
    .sort((left, right) => right.signedInAt - left.signedInAt || left.email.localeCompare(right.email));
  return {contributors, signedInReaders};
}

function cookbookAddContributor_(identity, id, config) {
  cookbookRequireMembershipAdmin_(identity, config);
  const missing = () => cookbookAuthError_(404, "signedInReaderMissing", "This signed-in reader is no longer available. Refresh the list and try again.");
  if (typeof id !== "string" || !cookbookAuthOpaqueValue.test(id)) throw missing();
  return cookbookAuthWithLock_(() => {
    const properties = PropertiesService.getScriptProperties();
    const {members, sessions} = cookbookMemberState_(properties);
    if (members.some(member => member.id === id)) return {added:true};
    const session = sessions.find(({identity}) => cookbookMemberId_(identity.sub) === id);
    if (!session || cookbookIsAdmin_(session.identity, config)) throw missing();
    const {sub, email, authoritative} = session.identity;
    if (members.some(member => member.email === email)) {
      throw cookbookAuthError_(409, "contributorExists", "This email already belongs to a contributor.");
    }
    if (members.length >= cookbookMemberCapacity) {
      throw cookbookAuthError_(409, "contributorCapacity", "The cookbook is at its contributor limit.");
    }
    properties.setProperty(cookbookMemberPrefix + id, JSON.stringify({sub, email, authoritative, joinedAt:Date.now()}));
    return {added:true};
  });
}

function cookbookRemoveContributor_(identity, id, config) {
  cookbookRequireMembershipAdmin_(identity, config);
  const missing = () => cookbookAuthError_(404, "contributorMissing", "This contributor is no longer available.");
  if (typeof id !== "string" || !cookbookAuthOpaqueValue.test(id)) throw missing();
  return cookbookAuthWithLock_(() => {
    const properties = PropertiesService.getScriptProperties();
    const key = cookbookMemberPrefix + id;
    const member = cookbookMembershipRecord_(properties.getProperty(key));
    if (!member?.sub || !member.email) throw missing();
    if (cookbookIsAdmin_(member, config)) {
      throw cookbookAuthError_(403, "configuredCookbookAdmin", "Manage configured cookbook admins in Apps Script.");
    }
    properties.deleteProperty(key);
    return {removed:true};
  });
}
