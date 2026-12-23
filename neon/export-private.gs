/**
 * Temporarily add this file to the active cookbook project and run
 * exportCookbookForNeon from the editor as the private Drive folder owner.
 * The existing versioned web deployment does not need to be updated.
 *
 * The export stays in the private contribution folder. Optionally set
 * COOKBOOK_CUTOVER_UPLOAD_URL to a signed PUT for one JSON object in the
 * branch's private cookbook-cutover-private bucket. If the editor enforces
 * urlFetchWhitelist, temporarily add the exact storage HTTPS origin there.
 * Remove the temporary script, property, and allowlist entry after export.
 * Apps Script allows six minutes per execution and a 50 MB URL Fetch body.
 * The helper caps the archive at 45 MB and reports only counts and file ID.
 */
function exportCookbookForNeon() {
  const maxDocument = 2 * 1024 * 1024;
  const maxPreferences = 64 * 1024;
  const maxDraftPhoto = 8 * 1024 * 1024;
  const maxDraftBytes = 28 * 1000 * 1000;
  const maxArchive = 45 * 1000 * 1000;
  const visitorFile = /^visitors-([0-9a-f])\.json$/;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const subject = /^[\x21-\x7e]{1,255}$/;
  const digest = /^[A-Za-z0-9_-]{43}$/;
  const photoName = /^[^/:\\\x00-\x1f\x7f]+\.(?:png|webp|jpe?g|gif|avif)$/i;
  const photoTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
  const jsonTypes = new Set(["text/plain", "application/octet-stream"]);
  const allowedPreferenceNames = new Set([
    "theme", "backgroundFile", "backgroundOpacity", "backgroundSaturation", "cookingTextColors",
    "permanentIngredients", "defaultUnitSystem", "defaultServings", "favouriteRecipes"
  ]);
  const isObject = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
  const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const validSubject = value => typeof value === "string" && subject.test(value);
  const validRecipeId = value => typeof value === "string" && value.length <= 512 &&
    Boolean(value.trim()) && !/[\x00-\x1f\x7f]/.test(value);
  const ownerEmail = item => item.getOwner()?.getEmail()?.trim().toLowerCase();
  const draftPhotos = new Map();
  let draftBytes = 0;

  function sha(value) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8);
    return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, "");
  }

  function live(iterator) {
    const items = [];
    while (iterator.hasNext()) {
      const item = iterator.next();
      if (!item.isTrashed()) items.push(item);
    }
    return items;
  }

  function only(items, error) {
    if (items.length > 1) throw new Error(error);
    return items[0] ?? null;
  }

  function isPrivate(item, owner) {
    return Boolean(owner) && ownerEmail(item) === owner &&
      item.getSharingAccess() === DriveApp.Access.PRIVATE && !item.getViewers().length &&
      item.getEditors().every(editor => (editor.getEmail() ?? "").trim().toLowerCase() === owner);
  }

  function readJson(file, maximum = maxDocument) {
    if (file.getSize() > maximum) return null;
    try { return JSON.parse(file.getBlob().getDataAsString("UTF-8")); }
    catch (error) {
      if (error instanceof SyntaxError) return null;
      throw new Error("Could not read one of the source cookbook documents.");
    }
  }

  function snapshot(config) {
    const slot = cookbookCatalogSlot_(config.publicRevision);
    const saved = slot && AppsScriptDrive.readPublicSnapshot(config, slot);
    if (!saved || saved.revision !== config.publicRevision || !digest.test(saved.snapshotVersion)) {
      throw new Error("The current published cookbook snapshot is unavailable.");
    }
    return saved;
  }

  function readPublished(root, draftsId, recipes) {
    const publicIds = new Set(recipes.map(({id}) => id));
    const result = new Map();
    const seen = new Set();
    const rootId = root.getId();

    function visit(folder) {
      const id = folder.getId();
      if (id === draftsId) throw new Error("The private contribution folder must be outside the cookbook.");
      if (seen.has(id)) return;
      seen.add(id);
      for (const file of live(folder.getFiles())) {
        const type = file.getMimeType();
        const name = file.getName();
        if ((id === rootId && name === "cookbook-settings.json") ||
            (type !== "application/json" && !(jsonTypes.has(type) && /\.json$/i.test(name)))) continue;
        const recipe = readJson(file);
        if (!isObject(recipe) || !validRecipeId(recipe.id) || typeof recipe.title !== "string") continue;
        if (!publicIds.has(recipe.id)) throw new Error("Drive contains recipe IDs outside the saved public snapshot. Republish and retry.");
        if (result.has(recipe.id)) throw new Error("Multiple live Drive files share a published recipe ID. Resolve the duplicate before exporting.");
        result.set(recipe.id, {recipe, fileId:file.getId(), folder});
      }
      for (const child of live(folder.getFolders())) {
        if (id !== rootId || child.getName() !== "backgrounds") visit(child);
      }
    }

    visit(root);
    if (result.size !== publicIds.size || publicIds.size !== recipes.length) {
      throw new Error("Published recipe IDs differ between Drive and the saved snapshot. Republish and retry.");
    }
    return result;
  }

  function readContributions(drafts) {
    const result = new Map();
    for (const folder of live(drafts.getFolders())) {
      if (!/^recipe-[A-Za-z0-9_-]{43}$/.test(folder.getName())) continue;
      const file = only(live(folder.getFilesByName("contribution.json")), "A private contribution has duplicate records.");
      if (!file) continue;
      const record = readJson(file);
      if (!validRecipeId(record?.id) || !validSubject(record.owner) || result.has(record.id) ||
          folder.getName() !== `recipe-${sha(record.id)}`) {
        throw new Error("An invalid private contribution record needs the owner's review.");
      }
      result.set(record.id, {record, folder});
    }
    return result;
  }

  function includeOwnership(publicRecipe, {recipe, fileId}, contribution) {
    const sourcePhotos = Array.isArray(recipe.image_paths) ? recipe.image_paths : [];
    if (recipe.title !== publicRecipe.title || publicRecipe.image_paths.some(path => !sourcePhotos.includes(path))) {
      throw new Error("A Drive recipe differs from the saved public snapshot. Republish and retry.");
    }
    const exported = {...publicRecipe};
    const author = cookbookMembershipEmail_(recipe.author);
    if (author) exported.author = author;
    if (has(recipe, "creatorSub")) {
      exported.creatorSub = validSubject(recipe.creatorSub) ? recipe.creatorSub : null;
    } else if (contribution?.record.publishedFileId) {
      const {owner, publishedFileId} = contribution.record;
      // Only a private approval record for this exact public file establishes a legacy subject.
      exported.creatorSub = author && publishedFileId === fileId ? owner : null;
    }
    const stars = Object.entries(isObject(recipe.ratings) ? recipe.ratings : {})
      .filter(([, vote]) => Number.isInteger(vote) && vote >= 1 && vote <= 5);
    if (stars.some(([voter]) => !validSubject(voter))) throw new Error("A published rating has an invalid Google account ID.");
    if (stars.length) {
      const average = Math.round(2 * stars.reduce((sum, [, vote]) => sum + vote, 0) / stars.length) / 2;
      if (stars.length !== publicRecipe.ratingCount || average !== Number(publicRecipe.rating)) {
        throw new Error("Published ratings differ between Drive and the saved snapshot. Republish and retry.");
      }
      exported.ratings = Object.fromEntries(stars);
    } else if (publicRecipe.ratingCount) {
      throw new Error("Published ratings are missing from the source Drive recipe. Republish and retry.");
    }
    return exported;
  }

  function readContributors(properties) {
    const members = Object.entries(properties).filter(([key]) => key.startsWith(cookbookMemberPrefix)).map(([key, value]) => {
      const record = cookbookMembershipRecord_(value);
      const email = cookbookMembershipEmail_(record?.email);
      if (!validSubject(record?.sub) || !email || key !== cookbookMemberPrefix + cookbookMemberId_(record.sub)) {
        throw new Error("An invalid contributor record needs the owner's review.");
      }
      return {sub:record.sub, email, authoritative:record.authoritative === true, joinedAt:record.joinedAt};
    });
    return members.sort((left, right) => left.sub.localeCompare(right.sub));
  }

  function readPreferences(drafts) {
    const result = new Map();
    for (const file of live(drafts.getFiles())) {
      const match = /^account-preferences-([A-Za-z0-9_-]{43})\.json$/.exec(file.getName());
      if (!match) continue;
      const subjectDigest = match[1];
      const preferences = readJson(file, maxPreferences);
      if (result.has(subjectDigest) || !isObject(preferences) ||
          Object.keys(preferences).some(name => !allowedPreferenceNames.has(name))) {
        throw new Error("A duplicate or invalid preferences document needs the owner's review.");
      }
      result.set(subjectDigest, {subjectDigest, preferences});
    }
    return [...result.values()];
  }

  function readVisitors(drafts) {
    const folder = only(live(drafts.getFoldersByName("visitor-analytics")), "The cookbook has duplicate visitor ledgers.");
    if (!folder) return [];
    const shards = new Set();
    const ids = new Set();
    for (const file of live(folder.getFiles())) {
      const match = visitorFile.exec(file.getName());
      if (!match) continue;
      const shard = match[1];
      const values = readJson(file);
      if (shards.has(shard) || !Array.isArray(values)) throw new Error("A duplicate or invalid visitor shard needs review.");
      shards.add(shard);
      for (const id of values) {
        if (typeof id !== "string" || !uuid.test(id) || id[0] !== shard || ids.has(id)) {
          throw new Error("A visitor shard contains a duplicate or invalid identifier.");
        }
        ids.add(id);
      }
    }
    return [...ids];
  }

  function draftAsset(name, folder, published) {
    if (/^https?:\/\//i.test(name)) return {name, source:"external"};
    if (!photoName.test(name)) return null;
    const candidates = location => live(location.getFilesByName(name))
      .filter(file => photoTypes.has(file.getMimeType()) && file.getSize() <= maxDraftPhoto);
    const duplicate = "A draft references duplicate matching image files.";
    const privateFile = only(candidates(folder), duplicate);
    const sourcePhotos = published?.recipe.image_paths;
    if (!privateFile && !(Array.isArray(sourcePhotos) && sourcePhotos.includes(name))) return null;
    const file = privateFile ?? only(candidates(published.folder), duplicate);
    if (!file) return null;
    const fileId = file.getId();
    let bytes = draftPhotos.get(fileId);
    if (!bytes) {
      const size = file.getSize();
      if (draftBytes + size > maxDraftBytes) throw new Error("Draft photos exceed the export budget; archive the draft folders separately.");
      bytes = file.getBlob().getBytes();
      if (bytes.length !== size) throw new Error("A draft photo changed during export. Retry.");
      draftBytes += size;
      draftPhotos.set(fileId, bytes);
    }
    return {name, fileId, source:privateFile ? "private" : "published", mimeType:file.getMimeType(),
      size:bytes.length, base64:Utilities.base64Encode(bytes)};
  }

  function readPending(contributions, published) {
    const result = [];
    for (const [id, {record, folder}] of contributions) {
      if (!record.pending) continue;
      const {recipe, base} = record.pending;
      const validBase = base == null || typeof base === "string" && digest.test(base);
      if (!isObject(recipe) || recipe.id !== id || typeof recipe.title !== "string" || !validBase ||
          (recipe.image_paths !== undefined && !Array.isArray(recipe.image_paths))) {
        throw new Error("An invalid unpublished draft needs the owner's review.");
      }
      const assets = [], missingAssets = [];
      for (const name of new Set(recipe.image_paths ?? [])) {
        if (typeof name !== "string") throw new Error("A draft photo reference is invalid.");
        const asset = draftAsset(name, folder, published.get(id));
        if (asset) assets.push(asset);
        else missingAssets.push(name);
      }
      const {saveReceipts, ...content} = recipe;
      result.push({id, owner:record.owner, sourceFolderId:folder.getId(), publishedFileId:record.publishedFileId ?? null,
        base:base ?? null, recipe:content, assets, missingAssets});
    }
    return result;
  }

  function requireIdle(properties) {
    if (Object.entries(properties).some(([key, value]) => key.startsWith("cookbook-drive-write:") && Number(value) > Date.now())) {
      throw new Error("A cookbook write is in progress. Wait for it to finish and retry the export.");
    }
  }

  function checkUploadUrl(url) {
    const match = /^https:\/\/[a-z\d][a-z\d.-]*\.neon\.tech\/cookbook-cutover-private\/[A-Za-z\d._-]+\.json\?([^#\s]+)$/i.exec(url);
    if (url.length > 2082 || !match || !/(?:^|&)X-Amz-Algorithm=AWS4-HMAC-SHA256(?:&|$)/.test(match[1]) ||
        !/(?:^|&)X-Amz-Signature=[a-f\d]{64}(?:&|$)/i.test(match[1])) {
      throw new Error("Configure a signed JSON upload to the private Neon cutover bucket.");
    }
  }

  function upload(url, blob) {
    let status;
    try {
      status = UrlFetchApp.fetch(url, {method:"put", contentType:"application/json", payload:blob.getBytes(),
        followRedirects:false, validateHttpsCertificates:true, muteHttpExceptions:true, escaping:false, timeoutSeconds:45})
        .getResponseCode();
    } catch { /* Do not include an exception that may print the signed URL. */ }
    if (status !== 200 && status !== 204) throw new Error("The private Drive archive was saved. Its optional Neon upload failed.");
  }

  const config = cookbookConfig_();
  const root = DriveApp.getFolderById(config.driveFolderId);
  const drafts = DriveApp.getFolderById(config.draftsFolderId);
  const operator = ownerEmail(DriveApp.getRootFolder());
  if (root.isTrashed() || drafts.isTrashed() || root.getId() === drafts.getId() || !isPrivate(drafts, operator)) {
    throw new Error("Run this export from the owner account of the private Drive contributions folder.");
  }
  const properties = PropertiesService.getScriptProperties();
  const before = properties.getProperties();
  const uploadUrl = before.COOKBOOK_CUTOVER_UPLOAD_URL?.trim();
  if (uploadUrl) checkUploadUrl(uploadUrl);
  requireIdle(before);
  const saved = snapshot(config);
  const published = readPublished(root, drafts.getId(), saved.catalog.recipes);
  const contributions = readContributions(drafts);
  const recipes = saved.catalog.recipes.map(recipe =>
    includeOwnership(recipe, published.get(recipe.id), contributions.get(recipe.id)));
  const contributors = readContributors(before);
  const legacyPreferences = readPreferences(drafts);
  const visitors = readVisitors(drafts);
  const pendingDrafts = readPending(contributions, published);
  const latestConfig = cookbookConfig_();
  const latest = snapshot(latestConfig);
  const after = properties.getProperties();
  requireIdle(after);
  if (latest.snapshotVersion !== saved.snapshotVersion || latest.revision !== saved.revision ||
      config.driveFolderId !== latestConfig.driveFolderId || config.draftsFolderId !== latestConfig.draftsFolderId ||
      JSON.stringify(config.adminEmails) !== JSON.stringify(latestConfig.adminEmails) ||
      JSON.stringify(config.adminSubjects) !== JSON.stringify(latestConfig.adminSubjects) ||
      JSON.stringify(contributors) !== JSON.stringify(readContributors(after))) {
    throw new Error("The cookbook configuration, contributor roster, or published snapshot changed. Retry the export.");
  }

  const counts = {recipes:recipes.length, publicAssets:saved.catalog.assets.length,
    votes:recipes.reduce((count, recipe) => count + Object.keys(recipe.ratings ?? {}).length, 0),
    contributors:contributors.length, preferences:legacyPreferences.length, visitors:visitors.length,
    pendingDrafts:pendingDrafts.length, draftPhotos:draftPhotos.size,
    missingDraftAssets:pendingDrafts.reduce((count, draft) => count + draft.missingAssets.length, 0)};
  const exportedAt = new Date().toISOString();
  const archive = {
    formatVersion:1, exportedAt, snapshotVersion:saved.snapshotVersion, catalogRevision:saved.revision,
    recipes, settings:saved.catalog.settings, assets:saved.catalog.assets, contributors, legacyPreferences, visitors,
    pendingDrafts, adminEmails:config.adminEmails, adminSubjects:config.adminSubjects, counts
  };
  const filename = `cookbook-neon-cutover-${exportedAt.replace(/[:.]/g, "-")}.json`;
  const blob = Utilities.newBlob(JSON.stringify(archive), "application/json", filename);
  if (blob.getBytes().length > maxArchive) throw new Error("The archive exceeds the export size limit.");
  const file = drafts.createFile(blob);
  if (!isPrivate(file, operator)) {
    file.setTrashed(true);
    throw new Error("The export file did not have owner-only Drive permissions.");
  }
  console.info("Private cookbook export saved", {fileId:file.getId(), ...counts});
  if (uploadUrl) upload(uploadUrl, blob);
}
