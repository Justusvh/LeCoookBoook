const cookbookMemberPrefix = "cookbook-member:v1:";
const cookbookInvitePrefix = "cookbook-invite:v1:";
const cookbookInviteMilliseconds = 7 * 24 * 60 * 60 * 1000;
const cookbookMemberCapacity = 100;
const cookbookInviteCapacity = 48;
const cookbookInvitesPerSponsor = 8;

function cookbookMemberId_(subject) {
  return cookbookAuthChallenge_(`member:${subject}`);
}

function cookbookInviteId_(invitation) {
  return cookbookAuthChallenge_(`invite:${invitation}`);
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

function cookbookMemberState_(properties, config, {prune = false, includeSessions = false} = {}) {
  const members = [];
  const invitations = [];
  const sessions = new Map();
  const now = Date.now();
  for (const [key, value] of Object.entries(properties.getProperties())) {
    if (key.startsWith(cookbookMemberPrefix)) {
      const record = cookbookMembershipRecord_(value);
      if (record?.sub && record.email) members.push({id:key.slice(cookbookMemberPrefix.length), ...record});
    } else if (key.startsWith(cookbookInvitePrefix)) {
      const record = cookbookMembershipRecord_(value);
      if (record?.email && record.sponsor?.sub && record.expiresAt > now) {
        // Skip invitations from non-admin sponsors and leave them for expiration cleanup.
        if (cookbookIsAdmin_(record.sponsor, config)) invitations.push({id:key.slice(cookbookInvitePrefix.length), ...record});
      } else if (prune) properties.deleteProperty(key);
    } else if (includeSessions && key.startsWith(cookbookSessionPrefix)) {
      const session = cookbookSessionRecord_(value);
      if (!session) continue;
      const {sub} = session.identity;
      const previous = sessions.get(sub);
      if (!previous || session.expiresAt >= previous.expiresAt) sessions.set(sub, session);
    }
  }
  return {members, invitations, sessions:[...sessions.values()]};
}

function cookbookRequireContributor_(actor) {
  if (actor.role === "reader") {
    throw cookbookAuthError_(403, "contributorRequired", "Accept a contributor invitation to change the cookbook.");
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
  const {members, invitations, sessions} = cookbookMemberState_(PropertiesService.getScriptProperties(), config, {includeSessions:true});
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
  const invitedEmails = new Set(invitations.map(invite => invite.email));
  const signedInReaders = sessions.filter(({identity}) => !memberSubjects.has(identity.sub) && !cookbookIsAdmin_(identity, config))
    .map(({identity, expiresAt}) => ({
      id:cookbookMemberId_(identity.sub),
      email:identity.email,
      signedInAt:expiresAt - cookbookAuthSessionMilliseconds,
      hasPendingInvitation:invitedEmails.has(identity.email)
    }))
    .sort((left, right) => right.signedInAt - left.signedInAt || left.email.localeCompare(right.email));
  return {
    contributors,
    invitations:invitations.map(({id, email, expiresAt}) => ({id, email, expiresAt})),
    signedInReaders
  };
}

function cookbookInviteContributor_(identity, value, config) {
  cookbookRequireMembershipAdmin_(identity, config);
  const email = cookbookMembershipEmail_(value);
  if (!email) throw cookbookAuthError_(400, "invalidInviteEmail", "Enter the invited person's Google account email address.");
  return cookbookAuthWithLock_(() => {
    const properties = PropertiesService.getScriptProperties();
    const {members, invitations} = cookbookMemberState_(properties, config, {prune:true});
    if (email === identity.email || config.adminEmails.some(entry => cookbookMembershipEmail_(entry) === email) ||
        members.some(member => member.email === email)) {
      throw cookbookAuthError_(409, "contributorExists", "This email already belongs to a contributor.");
    }
    if (invitations.some(invite => invite.email === email)) {
      throw cookbookAuthError_(409, "inviteExists", "There is already a pending invitation for this email.");
    }
    if (members.length >= cookbookMemberCapacity || invitations.length >= cookbookInviteCapacity ||
        invitations.filter(invite => invite.sponsor.sub === identity.sub).length >= cookbookInvitesPerSponsor) {
      throw cookbookAuthError_(409, "inviteCapacity", "The invitation limit was reached. Ask a cookbook admin to review contributor access.");
    }

    const invitation = cookbookAuthSecret_("contributor-invite", config.authKey);
    const id = cookbookInviteId_(invitation);
    const expiresAt = Date.now() + cookbookInviteMilliseconds;
    const {sub, email:sponsorEmail, authoritative} = identity;
    properties.setProperty(cookbookInvitePrefix + id, JSON.stringify({
      email, expiresAt, sponsor:{sub, email:sponsorEmail, authoritative}
    }));
    return {id, expiresAt, invitation};
  });
}

function cookbookAcceptInvite_(identity, invitation, config) {
  if (typeof invitation !== "string" || !cookbookAuthOpaqueValue.test(invitation)) throw cookbookInviteUnavailable_();
  return cookbookAuthWithLock_(() => {
    const properties = PropertiesService.getScriptProperties();
    const {members, invitations} = cookbookMemberState_(properties, config, {prune:true});
    const id = cookbookInviteId_(invitation);
    const invite = invitations.find(entry => entry.id === id);
    const actor = cookbookAuthActor_(identity, config);
    return {actor:cookbookRedeemInvite_(identity, actor, invite, members, properties)};
  });
}

function cookbookAcceptMatchingInvite_(identity, config, signedInAt) {
  // The caller holds the script lock for both invitation lookup and redemption.
  const actor = cookbookAuthActor_(identity, config);
  if (actor.role !== "reader" || !identity.authoritative) return actor;
  const properties = PropertiesService.getScriptProperties();
  const {members, invitations} = cookbookMemberState_(properties, config);
  // A restored session can use the Google identity verified when that session began.
  const invite = invitations.find(entry => entry.email === identity.email &&
    entry.expiresAt - cookbookInviteMilliseconds <= signedInAt);
  if (!invite) return actor;
  try {
    return cookbookRedeemInvite_(identity, actor, invite, members, properties);
  } catch (error) {
    if (error.reason === "inviteUnavailable" || error.reason === "inviteCapacity") return actor;
    throw error;
  }
}

function cookbookInviteUnavailable_() {
  return cookbookAuthError_(404, "inviteUnavailable", "This invitation expired, was revoked, or has already been used.");
}

function cookbookRedeemInvite_(identity, actor, invite, members, properties) {
  if (!invite) throw cookbookInviteUnavailable_();
  if (identity.email !== invite.email) {
    throw cookbookAuthError_(403, "inviteEmailMismatch", "Sign in with the Google account that received this invitation.");
  }
  if (members.some(member => member.email === invite.email && member.sub !== identity.sub)) throw cookbookInviteUnavailable_();
  const inviteKey = cookbookInvitePrefix + invite.id;
  if (actor.role !== "reader") {
    properties.deleteProperty(inviteKey);
    return actor;
  }
  cookbookSaveContributor_(identity, invite, members, properties);
  return {...actor, role:"writer"};
}

function cookbookSaveContributor_(identity, invite, members, properties) {
  if (members.length >= cookbookMemberCapacity) {
    throw cookbookAuthError_(409, "inviteCapacity", "The cookbook is at its contributor limit. Ask a cookbook admin for help.");
  }
  const {sub, email, authoritative} = identity;
  const joinedAt = Date.now();
  const updates = {[cookbookMemberPrefix + cookbookMemberId_(sub)]:JSON.stringify({sub, email, authoritative, joinedAt})};
  if (invite) updates[cookbookInvitePrefix + invite.id] = JSON.stringify({acceptedAt:joinedAt});
  properties.setProperties(updates);
}

function cookbookAddContributor_(identity, id, config) {
  cookbookRequireMembershipAdmin_(identity, config);
  const missing = () => cookbookAuthError_(404, "signedInReaderMissing", "This signed-in reader is no longer available. Refresh the list and try again.");
  if (typeof id !== "string" || !cookbookAuthOpaqueValue.test(id)) throw missing();
  return cookbookAuthWithLock_(() => {
    const properties = PropertiesService.getScriptProperties();
    const {members, invitations, sessions} = cookbookMemberState_(properties, config, {prune:true, includeSessions:true});
    if (members.some(member => member.id === id)) return {added:true};
    const session = sessions.find(({identity}) => cookbookMemberId_(identity.sub) === id);
    if (!session || cookbookIsAdmin_(session.identity, config)) throw missing();
    const {email} = session.identity;
    if (members.some(member => member.email === email)) {
      throw cookbookAuthError_(409, "contributorExists", "This email already belongs to a contributor.");
    }
    cookbookSaveContributor_(session.identity, invitations.find(invite => invite.email === email), members, properties);
    return {added:true};
  });
}

function cookbookRemoveContributor_(identity, id, config) {
  cookbookRequireMembershipAdmin_(identity, config);
  const missing = () => cookbookAuthError_(404, "contributorMissing", "This contributor or invitation is no longer available.");
  if (typeof id !== "string" || !cookbookAuthOpaqueValue.test(id)) throw missing();
  return cookbookAuthWithLock_(() => {
    const properties = PropertiesService.getScriptProperties();
    const {members, invitations} = cookbookMemberState_(properties, config, {prune:true});
    const member = members.find(entry => entry.id === id);
    if (member) {
      if (cookbookIsAdmin_(member, config)) {
        throw cookbookAuthError_(403, "configuredCookbookAdmin", "Manage configured cookbook admins in Apps Script.");
      }
      for (const invite of invitations.filter(entry => entry.email === member.email)) {
        properties.deleteProperty(cookbookInvitePrefix + invite.id);
      }
      properties.deleteProperty(cookbookMemberPrefix + id);
    } else if (invitations.some(entry => entry.id === id)) properties.deleteProperty(cookbookInvitePrefix + id);
    else throw missing();
    return {removed:true};
  });
}
