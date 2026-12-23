const AppsScriptDrive = (() => {
  const maxDocument = 2 * 1024 * 1024;
  const maxPhoto = 8 * 1024 * 1024;
  const compactRecipePhotoBytes = 128 * 1024; // Matches the upload budget in frontend/recipePhotos.js.
  const settingsName = "cookbook-settings.json";
  const recordName = "contribution.json";
  const recipeIdCacheSeconds = 15 * 60;
  const maxSaveReceipts = 10;
  const visitorFolderName = "visitor-analytics";
  const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const visitorShardName = /^visitors-([0-9a-f])\.json$/;
  const driveWritePrefix = "cookbook-drive-write:";
  // An Apps Script web app execution times out after six minutes.
  const driveWriteDuration = 10 * 60 * 1000;
  const sharedDriveWriteWait = 10000;
  const publicCatalogWriteWait = 45000;
  const folderId = /^[a-zA-Z0-9_-]+$/;
  const assetName = /^[^/:\\\x00-\x1f\x7f]+\.(?:png|webp|jpe?g|gif|avif)$/i;
  const formats = Object.freeze({"image/png":"png", "image/jpeg":"jpg", "image/gif":"gif", "image/webp":"webp", "image/avif":"avif"});
  const jsonTextTypes = new Set(["text/plain", "application/octet-stream"]);
  const recipeText = ["title", "category", "origin", "cuisine", "meat_type", "imageEmoji", "advance_prep_note"];
  const recipeNumbers = ["schema_version", "cook_time", "servings", "pot_count"];
  const recipeFlags = ["advance_prep", "cook_time_excludes_advance_wait", "spicy", "human"];
  const ingredientText = ["id", "name", "prep", "section"];
  const stepText = ["action", "stage", "heat", "section"];
  const stepNumbers = ["duration", "duration_seconds"];
  const defaultCategories = ["Dinner", "Breakfast", "Starter", "Dessert", "Drink", "Sauce", "Bread"];
  const defaultMeatTypeColors = {
    Poultry:"#B45309", Beef:"#B91C1C", Pork:"#BE185D", Fish:"#0369A1", Vegetarian:"#4D7C0F", Vegan:"#047857"
  };
  const maxPreferencesBytes = 65536;
  const colorRoles = ["instructions", "ingredients", "temperature", "time"];
  const colorModes = ["light", "dark"];
  const text = value => typeof value === "string";
  const number = value => Number.isFinite(value) || (text(value) && value.trim() !== "" && Number.isFinite(Number(value)));
  const starScore = value => Number.isInteger(value) && value >= 1 && value <= 5;
  const flag = value => typeof value === "boolean";
  const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const textList = value => Array.isArray(value) && value.every(text);
  const tagList = value => text(value) || textList(value);
  const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  const validId = id => text(id) && Boolean(id.trim()) && !/[\x00-\x1f\x7f]/.test(id) && id.length <= 512;
  const isUuidV4 = id => text(id) && id.length === 36 && uuidV4Pattern.test(id);
  const isRecipe = value => object(value) && validId(value.id) && text(value.title);
  const isPreparedComponent = value => object(value) && validId(value.id) && text(value.name) && Boolean(value.name.trim());
  const externalPhoto = path => !/[\\\x00-\x1f\x7f]/.test(path) && /^https?:\/\/[^\s/@:]+(?::\d+)?(?:[/?#][^\s]*)?$/i.test(path);
  const slug = value => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 100) || "recipe";

  function failure(status, reason, message) {
    return Object.assign(new Error(message), {status, reason});
  }

  function invalid(message) { return failure(400, "invalidRecipe", message); }
  function missing() { return failure(404, "recipeNotFound", "This recipe is no longer available."); }
  function missingPhoto() { return failure(404, "assetNotFound", "This photo is no longer available."); }
  function conflict(message) { return failure(409, "recipeConflict", message); }
  function creatorRequired() {
    return failure(403, "recipeOwnedByAnotherAuthor", "Only the recipe creator or a cookbook admin can change this recipe.");
  }

  function requireActor(actor) {
    if (!text(actor?.sub) || !actor.sub || !text(actor.email) || !actor.email || !["reader", "writer", "admin"].includes(actor.role)) {
      throw failure(401, "sessionRequired", "Sign in to open contributor tools.");
    }
  }

  function requireWriter(actor) {
    requireActor(actor);
    if (actor.role === "reader") throw failure(403, "readerOnly", "Only approved contributors can save recipe changes.");
  }

  function requireAdmin(actor) {
    requireActor(actor);
    if (actor.role !== "admin") throw failure(403, "cookbookAdminRequired", "Only a cookbook admin can complete this action.");
  }

  function locked(operation) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) throw failure(503, "busy", "The cookbook is busy. Wait a moment and try again.");
    try { return operation(); }
    finally { lock.releaseLock(); }
  }

  function sweepDriveWrites(props, now) {
    const sweepKey = "cookbook-drive-write-cleanup-day";
    const day = String(Math.floor(now / 86400000));
    if (props.getProperty(sweepKey) === day) return;
    for (const [key, expiresAt] of Object.entries(props.getProperties())) {
      if (key.startsWith(driveWritePrefix) && Number(expiresAt) <= now) props.deleteProperty(key);
    }
    props.setProperty(sweepKey, day);
  }

  function driveWriteKey(kind, id) { return `${driveWritePrefix}${kind}:${keyed(id)}`; }

  function withDriveWrite(kind, id, operation, message, wait = 0) {
    const key = driveWriteKey(kind, id);
    const props = PropertiesService.getScriptProperties();
    const deadline = Date.now() + wait;
    const reserve = () => locked(() => {
      const now = Date.now();
      sweepDriveWrites(props, now);
      if (Number(props.getProperty(key)) > now) return false;
      props.setProperty(key, String(now + driveWriteDuration));
      return true;
    });
    while (!reserve()) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw failure(503, "busy", message);
      Utilities.sleep(Math.min(500, remaining));
    }
    try { return operation(); }
    finally {
      // The reservation outlives this execution, so it cannot be reassigned before this cleanup.
      try { props.deleteProperty(key); }
      catch { /* The reservation expires if Properties Service is unavailable. */ }
    }
  }

  function recipeWrite(id, operation, afterWrite) {
    return withDriveWrite("recipe", id, () => {
      const result = operation();
      afterWrite?.(result);
      return result;
    }, "This recipe is already being changed. Wait a moment and try again.");
  }

  function all(iterator) {
    const results = [];
    while (iterator.hasNext()) results.push(iterator.next());
    return results;
  }

  function live(iterator) { return all(iterator).filter(item => !item.isTrashed()); }

  function under(item, rootId, visited = new Set()) {
    const id = item.getId();
    if (id === rootId) return !item.isTrashed();
    if (item.isTrashed() || visited.has(id)) return false;
    visited.add(id);
    return all(item.getParents()).some(parent => under(parent, rootId, visited));
  }

  function openFolder(id) {
    try {
      const folder = DriveApp.getFolderById(id);
      if (folder.isTrashed()) throw new Error("Missing folder");
      return folder;
    } catch { throw failure(503, "driveUnavailable", "The cookbook's Drive folder is unavailable."); }
  }

  function cookbookFolder(config) {
    const id = config?.driveFolderId;
    if (!folderId.test(id || "") || id === "root") {
      throw failure(503, "storageNotConfigured", "Configure the cookbook's Drive folder.");
    }
    return openFolder(id);
  }

  function isPrivateDriveItem(item) {
    const ownerEmail = item.getOwner()?.getEmail();
    return Boolean(ownerEmail) && item.getSharingAccess() === DriveApp.Access.PRIVATE &&
      !item.getViewers().length && item.getEditors().every(editor => editor.getEmail() === ownerEmail);
  }

  function targets(config) {
    const id = config?.draftsFolderId;
    if (!folderId.test(id || "") || id === "root") {
      throw failure(503, "storageNotConfigured", "Configure the private contribution folder.");
    }
    const root = cookbookFolder(config);
    const drafts = openFolder(id);
    if (under(drafts, root.getId()) || under(root, drafts.getId())) {
      throw failure(503, "storageNotConfigured", "Use a separate private folder outside the cookbook for contributions.");
    }
    if (!isPrivateDriveItem(drafts)) {
      throw failure(503, "draftsNotPrivate", "Remove sharing from the private contributions folder.");
    }
    return {root, drafts};
  }

  function keyed(text) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
    return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, "");
  }

  function jsonFile(file, mimeType = file.getMimeType(), name) {
    return mimeType === "application/json" || (jsonTextTypes.has(mimeType) && /\.json$/i.test(name ?? file.getName()));
  }

  function readJson(file, size = file.getSize()) {
    if (size > maxDocument) return null;
    try { return JSON.parse(file.getBlob().getDataAsString("UTF-8")); }
    catch (error) {
      if (error instanceof SyntaxError) return null;
      throw error;
    }
  }

  function writeJson(folder, file, name, value) {
    const contents = JSON.stringify(value);
    const blob = Utilities.newBlob(contents, "application/json", name);
    if (blob.getBytes().length > maxDocument) throw failure(413, "recipeTooLarge", "This cookbook document is too large to save.");
    return file ? file.setContent(contents) : folder.createFile(blob);
  }

  function unique(iterator, message) {
    const items = live(iterator);
    if (items.length > 1) throw conflict(message);
    return items[0] || null;
  }

  function publicSnapshotTarget(config, slot) {
    if (slot !== "a" && slot !== "b") {
      throw failure(503, "invalidCatalogSlot", "The public catalog snapshot slot is invalid.");
    }
    const {root, drafts} = targets(config);
    const name = `published-catalog-${keyed(root.getId())}-${slot}.json`;
    const file = unique(drafts.getFilesByName(name), "The cookbook has duplicate public catalog snapshots.");
    if (file && !isPrivateDriveItem(file)) {
      throw failure(503, "catalogSnapshotNotPrivate", "Remove sharing from the public catalog snapshot file.");
    }
    return {drafts, file, name};
  }

  function validPublicSnapshot(snapshot) {
    if (!object(snapshot) || Object.keys(snapshot).length !== 3 || !validId(snapshot.revision) ||
        !text(snapshot.snapshotVersion) || !/^[\w-]{43}$/.test(snapshot.snapshotVersion)) return false;
    const {catalog} = snapshot;
    return object(catalog) && Object.keys(catalog).length === 3 && object(catalog.settings) &&
      Array.isArray(catalog.assets) && Array.isArray(catalog.recipes) &&
      catalog.recipes.every(recipe => isRecipe(recipe) && recipe.canModify === false &&
        Array.isArray(recipe.image_paths) &&
        !["author", "creatorSub", "pending", "pendingRevision", "ratings", "myRating"].some(key => has(recipe, key))) &&
      catalog.assets.every(asset => object(asset) && Object.keys(asset).length === 4 &&
        validId(asset.recipeId) && text(asset.name) && assetName.test(asset.name) &&
        text(asset.key) && /^[\w-]{43}$/.test(asset.key) && has(formats, asset.mimeType));
  }

  function readPublicSnapshot(config, slot) {
    try {
      const {file} = publicSnapshotTarget(config, slot);
      const envelope = file && readJson(file);
      if (!text(envelope?.payload) || !envelope.payload) return null;
      const bytes = Utilities.base64Decode(envelope.payload);
      const contents = Utilities.ungzip(Utilities.newBlob(bytes, "application/gzip")).getDataAsString("UTF-8");
      const snapshot = JSON.parse(contents);
      return validPublicSnapshot(snapshot) ? snapshot : null;
    } catch { return null; }
  }

  function writePublicSnapshot(config, slot, snapshot) {
    if (!validPublicSnapshot(snapshot)) {
      throw failure(503, "invalidCatalogSnapshot", "The public catalog snapshot could not be cached.");
    }
    const {drafts, file, name} = publicSnapshotTarget(config, slot);
    const compressed = Utilities.gzip(Utilities.newBlob(JSON.stringify(snapshot), "application/json"));
    writeJson(drafts, file, name, {payload:Utilities.base64Encode(compressed.getBytes())});
  }

  function withPublicSnapshotWrite(config, operation) {
    const id = JSON.stringify([config.driveFolderId, config.draftsFolderId]);
    return withDriveWrite("public-catalog", id, operation, "The public catalog is being updated.", publicCatalogWriteWait);
  }

  function* recipeFiles(root, privateFolderId, {indexPhotos = false} = {}) {
    const rootId = root.getId();
    const seen = new Set();
    function* visit(folder, id) {
      if (id === privateFolderId) {
        throw failure(503, "storageNotConfigured", "Move the private contributions folder outside the cookbook.");
      }
      if (seen.has(id)) return;
      seen.add(id);
      const recipes = [];
      const photoFiles = indexPhotos ? new Map() : null;
      for (const file of live(folder.getFiles())) {
        const mimeType = file.getMimeType();
        if (mimeType === "application/json" || jsonTextTypes.has(mimeType)) {
          const name = file.getName();
          if (jsonFile(file, mimeType, name) && (id !== rootId || name !== settingsName)) recipes.push({file, name});
        } else if (photoFiles && has(formats, mimeType)) {
          const name = file.getName();
          if (assetName.test(name)) {
            const matches = photoFiles.get(name) ?? [];
            matches.push({file, mimeType});
            photoFiles.set(name, matches);
          }
        }
      }
      recipes.sort((a, b) => Number(b.name === "recipe.json") - Number(a.name === "recipe.json")
        || a.name.localeCompare(b.name) || a.file.getId().localeCompare(b.file.getId()));
      for (const {file} of recipes) {
        yield {folder, folderId:id, file, photoFiles};
      }
      const subfolders = live(folder.getFolders()).map(child => ({child, name:child.getName(), id:child.getId()}));
      subfolders.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
      for (const child of subfolders) {
        if (id !== rootId || child.name !== "backgrounds") yield* visit(child.child, child.id);
      }
    }
    yield* visit(root, rootId);
  }

  function cacheRecipeIds(root, entries) {
    try { CacheService.getScriptCache().put(`cookbook-recipe-ids:${root.getId()}`, JSON.stringify(entries), recipeIdCacheSeconds); }
    catch { /* Create can still inspect the current recipe documents. */ }
  }

  function readRecipeIds(root) {
    try {
      const entries = JSON.parse(CacheService.getScriptCache().get(`cookbook-recipe-ids:${root.getId()}`) || "null");
      return object(entries) ? entries : {};
    } catch { return {}; }
  }

  function inspectRecipeId(file, entries, cached) {
    const fileId = file.getId();
    let updated;
    try { updated = file.getLastUpdated().getTime(); }
    catch { /* The contents can still identify a file whose timestamp is unavailable. */ }
    const cacheable = Number.isFinite(updated);
    const size = file.getSize();
    const prior = cacheable && cached && has(cached, fileId) ? cached[fileId] : null;
    if (Array.isArray(prior) && prior[0] === updated && prior[1] === size) {
      entries[fileId] = prior;
      return {id:prior[2], fileId};
    }
    const recipe = readJson(file, size);
    const id = isRecipe(recipe) ? recipe.id : null;
    if (cacheable) entries[fileId] = [updated, size, id];
    return {id, recipe, fileId};
  }

  function recipeIdLocations(root, id, privateFolderId) {
    const cached = readRecipeIds(root);
    const entries = Object.create(null);
    const matches = [];
    // Enumerate current files. Reuse an ID only when its file still matches the cached metadata.
    for (const {file, folder} of recipeFiles(root, privateFolderId)) {
      const {id:found, recipe} = inspectRecipeId(file, entries, cached);
      if (found === id) matches.push({file, folder, recipe});
    }
    const fileIds = Object.keys(entries);
    if (fileIds.length !== Object.keys(cached).length || fileIds.some(fileId => entries[fileId] !== cached[fileId])) {
      cacheRecipeIds(root, entries);
    }
    return matches;
  }

  function scan(root, privateFolderId, {rememberIds = false, indexPhotos = false} = {}) {
    const records = new Map();
    const entries = rememberIds ? Object.create(null) : null;
    for (const {folder, folderId, file, photoFiles} of recipeFiles(root, privateFolderId, {indexPhotos})) {
      const {recipe, fileId} = entries ? inspectRecipeId(file, entries) : {recipe:readJson(file)};
      if (!isRecipe(recipe)) continue;
      const locations = records.get(recipe.id) || [];
      locations.push({recipe, folder, folderId, file, fileId, photoFiles});
      records.set(recipe.id, locations);
    }
    if (entries) cacheRecipeIds(root, entries);
    return records;
  }

  function select(entry, strings, numbers = [], flags = [], strict = false) {
    const result = {};
    for (const [fields, check] of [[strings, text], [numbers, number], [flags, flag]]) {
      for (const key of fields) {
        if (check(entry[key])) result[key] = entry[key];
        else if (strict && entry[key] != null) throw invalid(`The recipe has an invalid ${key} field.`);
      }
    }
    return result;
  }

  function rows(value, mapper, strict) {
    if (strict && (!Array.isArray(value) || !value.every(object))) throw invalid("Use a list of ingredient or step rows.");
    return Array.isArray(value) ? value.filter(object).map(mapper) : [];
  }

  function recipeFields(input, strict = false) {
    const fields = select(input, recipeText, recipeNumbers, recipeFlags, strict);
    if (!strict || input.ingredients !== undefined) fields.ingredients = rows(input.ingredients, ingredient => {
      const row = select(ingredient, ingredientText, [], [], strict);
      const tags = ingredient.tags ?? ingredient.ingredient?.tags;
      if (text(ingredient.quantity) || number(ingredient.quantity)) row.quantity = ingredient.quantity;
      else if (strict && ingredient.quantity != null) throw invalid("An ingredient quantity must be text or a number.");
      if (tagList(tags)) row.tags = tags;
      else if (strict && tags != null) throw invalid("Ingredient tags must be names.");
      if (strict && !row.name?.trim()) throw invalid("Give each ingredient a name.");
      return row;
    }, strict);
    if (!strict || input.steps !== undefined) {
      const prepared = new Set();
      fields.steps = rows(input.steps, step => {
        const row = select(step, stepText, stepNumbers, [], strict);
        if (textList(step.ingredient_ids)) row.ingredient_ids = step.ingredient_ids;
        else if (strict && step.ingredient_ids != null) throw invalid("Step ingredient links must be ingredient IDs.");
        if (textList(step.prepared_ids)) {
          if (strict && step.prepared_ids.some(id => !prepared.has(id))) {
            throw invalid("A step can only use prepared components from earlier steps.");
          }
          row.prepared_ids = step.prepared_ids;
        } else if (strict && step.prepared_ids != null) throw invalid("Prepared component links must be prepared component IDs.");
        if (isPreparedComponent(step.produces)) {
          if (strict && prepared.has(step.produces.id)) throw invalid("Each prepared component needs a unique ID.");
          prepared.add(step.produces.id);
          row.produces = {id:step.produces.id, name:step.produces.name};
        } else if (strict && step.produces != null) throw invalid("A prepared component needs an ID and a name.");
        return row;
      }, strict);
    }
    return fields;
  }

  function personalRating(ratings, actor) {
    const score = actor && has(ratings, actor.sub) && ratings[actor.sub];
    return starScore(score) ? score : undefined;
  }

  function ratingFields(recipe, actor) {
    const ratings = object(recipe.ratings) ? recipe.ratings : {};
    const scores = Object.values(ratings).filter(starScore);
    const ratingCount = scores.length;
    if (!ratingCount) return number(recipe.rating) ? {rating:recipe.rating} : {};
    const total = scores.reduce((sum, score) => sum + score, 0);
    const rating = Math.round(2 * total / ratingCount) / 2;
    const myRating = personalRating(ratings, actor);
    return {rating, ratingCount, ...(myRating !== undefined && {myRating})};
  }

  function visiblePhotoPaths(recipe) {
    return Array.isArray(recipe.image_paths)
      ? recipe.image_paths.filter(path => text(path) && (assetName.test(path) || externalPhoto(path))) : [];
  }

  function visibleAuthor(recipe, actor) {
    return actor?.role === "admin" && text(recipe.author) && recipe.author.trim();
  }

  function visible(recipe, {actor, canModify = false, pendingRevision} = {}) {
    const author = visibleAuthor(recipe, actor);
    return {id:recipe.id, ...recipeFields(recipe), ...ratingFields(recipe, actor), image_paths:visiblePhotoPaths(recipe), canModify,
      ...(author && {author}), ...(pendingRevision && {pending:true, pendingRevision})};
  }

  function pendingView(actor, pending, canModify = true) {
    return visible(pending.recipe, {actor, canModify, pendingRevision:keyed(JSON.stringify(pending))});
  }

  function settingShape(value, strict = false) {
    const invalidSettings = () => failure(strict ? 400 : 502, "invalidCookbookSettings", "Use valid category names and meat type colors.");
    if (!object(value) || (value.schema_version !== undefined && value.schema_version !== 1)) throw invalidSettings();
    const categories = value.categories === undefined ? defaultCategories : value.categories;
    const overrides = value.meatTypeColors === undefined ? {} : value.meatTypeColors;
    if (!textList(categories) || !object(overrides)) throw invalidSettings();
    const names = new Map();
    for (const item of categories) {
      const label = item.normalize("NFKC").trim().replace(/\s+/g, " ");
      if (!label || label.length > 80 || /[\/\\\x00-\x1f\x7f]/.test(label)) throw invalidSettings();
      const key = label.toLowerCase();
      if (key !== "uncategorized" && !names.has(key)) names.set(key, label);
    }
    const meatTypeColors = {...defaultMeatTypeColors};
    for (const [name, color] of Object.entries(overrides)) {
      if (!has(defaultMeatTypeColors, name) || !text(color) || !/^#[a-f0-9]{6}$/i.test(color)) throw invalidSettings();
      meatTypeColors[name] = color.toUpperCase();
    }
    return {schema_version:1, categories:[...names.values()], meatTypeColors};
  }

  function readSettings(root) {
    const file = unique(root.getFilesByName(settingsName), "The cookbook has duplicate settings files.");
    const raw = file ? readJson(file) : {};
    return {file, raw, value:settingShape(raw)};
  }

  function recordFor(drafts, id) {
    const name = `recipe-${keyed(id)}`;
    const folder = unique(drafts.getFoldersByName(name), "There are duplicate private contributions for this recipe.");
    if (!folder) return null;
    const file = unique(folder.getFilesByName(recordName), "There are duplicate private contribution records.");
    const record = file && readJson(file);
    if (file && (record?.id !== id || !text(record.owner))) {
      throw failure(502, "invalidDraft", "A private contribution record is invalid. Ask the cookbook administrator to review it.");
    }
    return {folder, file, record};
  }

  function privateRecords(drafts) {
    const records = new Map();
    for (const folder of live(drafts.getFolders()).filter(item => /^recipe-[\w-]{43}$/.test(item.getName()))) {
      const file = unique(folder.getFilesByName(recordName), "There are duplicate private contribution records.");
      if (!file) continue;
      const record = readJson(file);
      if (!validId(record?.id) || !text(record.owner) || folder.getName() !== `recipe-${keyed(record.id)}` || records.has(record.id)) {
        throw failure(502, "invalidDraft", "A private contribution record is invalid. Ask the cookbook administrator to review it.");
      }
      records.set(record.id, {record, file, folder});
    }
    return records;
  }

  function seesPending(actor, entry) {
    return entry?.record?.pending && (actor.role === "admin" || (actor.role === "writer" && actor.sub === entry.record.owner));
  }

  function canModifyPublished(actor, {recipe, file, fileId}, entry) {
    if (actor.role === "admin") return true;
    if (actor.role !== "writer") return false;
    if (has(recipe, "creatorSub")) return recipe.creatorSub === actor.sub;
    if (!text(recipe.author) || recipe.author.trim().toLowerCase() !== actor.email.toLowerCase()) return false;
    const record = entry?.record;
    // Older contributions lack a creator subject in the recipe itself. Without
    // a linked approval record, Google must be authoritative for the email address.
    return record && record.publishedFileId === (fileId ?? file.getId())
      ? record.owner === actor.sub : actor.authoritative === true;
  }

  function publishedView(actor, current, entry, isUnique = true) {
    return visible(current.recipe, {actor, canModify:isUnique && canModifyPublished(actor, current, entry)});
  }

  function saveReceiptMatches(recipe, id, actor, saveId) {
    return recipe?.id === id && Array.isArray(recipe.saveReceipts) &&
      recipe.saveReceipts.some(receipt => receipt?.id === saveId && receipt.actor === actor.sub);
  }

  function confirmedRecipe(actor, id, saveId, location, entry) {
    if (seesPending(actor, entry)) {
      const {pending} = entry.record;
      return saveReceiptMatches(pending.recipe, id, actor, saveId) ? pendingView(actor, pending) : null;
    }
    if (saveReceiptMatches(location?.recipe, id, actor, saveId) && canModifyPublished(actor, location, entry)) {
      return visible(location.recipe, {actor, canModify:true});
    }
    return null;
  }

  function savedLocationKey(root, id) { return `cookbook-saved-recipe:${root.getId()}:${keyed(id)}`; }

  function rememberSavedLocation(root, id, file) {
    try { CacheService.getScriptCache().put(savedLocationKey(root, id), file.getId(), recipeIdCacheSeconds); }
    catch { /* Confirmation can still locate the saved recipe in Drive. */ }
  }

  function savedLocation(root, id, privateFolderId) {
    try {
      const fileId = CacheService.getScriptCache().get(savedLocationKey(root, id));
      if (!fileId) return null;
      const file = DriveApp.getFileById(fileId);
      if (file.isTrashed() || !jsonFile(file)) return null;
      const rootId = root.getId();
      const folder = all(file.getParents()).find(parent => publicPhotoFolder(parent, rootId, privateFolderId));
      if (!folder) return null;
      const recipe = readJson(file);
      return recipe?.id === id ? {file, folder, recipe} : null;
    } catch { return null; }
  }

  function readLocation(location) {
    return location && {...location, recipe:location.recipe ?? readJson(location.file)};
  }

  function publishConfirmedRecipe(saved, location, root, drafts, afterWrite) {
    if (!saved || saved.pending || !afterWrite) return saved;
    const names = new Set(saved.image_paths.filter(name => assetName.test(name)));
    let assets = [];
    if (names.size) {
      try {
        const photos = new Map([...names].map(name => [name, namedImage(location.folder, name)]));
        assets = savedPhotoAssets(saved.id, location.file, location.folder, photos, root, drafts);
      } catch { /* Publication can recover asset metadata from Drive. */ }
    }
    afterWrite(saved, assets, true);
    return saved;
  }

  function confirmSave(actor, id, saveId, config, afterWrite) {
    requireWriter(actor);
    if (!validId(id) || !isUuidV4(saveId)) throw invalid("Use a valid recipe ID and save ID.");
    const check = () => {
      const {root, drafts} = targets(config);
      const entry = recordFor(drafts, id);
      const pending = seesPending(actor, entry);
      const location = pending ? null : savedLocation(root, id, config.draftsFolderId);
      const confirmed = confirmedRecipe(actor, id, saveId, location, entry);
      if (confirmed) return publishConfirmedRecipe(confirmed, location, root, drafts, afterWrite);

      if (!afterWrite) {
        const reservation = PropertiesService.getScriptProperties().getProperty(driveWriteKey("recipe", id));
        if (Number(reservation) > Date.now()) throw failure(503, "busy", "This recipe is still being saved.");
      }
      if (location || pending) return null;
      const matches = recipeIdLocations(root, id, config.draftsFolderId);
      if (matches.length !== 1) return null;
      const found = readLocation(matches[0]);
      return publishConfirmedRecipe(confirmedRecipe(actor, id, saveId, found, entry), found, root, drafts, afterWrite);
    };
    // Publication needs the same reservation as a normal save, so it uses the current recipe.
    return afterWrite ? recipeWrite(id, check) : check();
  }

  function list(actor, config) {
    requireActor(actor);
    const {root, drafts} = targets(config);
    const files = scan(root, config.draftsFolderId, {rememberIds:true});
    const records = actor.role === "reader" ? new Map() : privateRecords(drafts);
    const recipes = [];
    for (const id of new Set([...files.keys(), ...records.keys()])) {
      const matches = files.get(id) || [];
      const current = matches[0];
      const entry = records.get(id);
      if (seesPending(actor, entry)) recipes.push(pendingView(actor, entry.record.pending, matches.length <= 1));
      else if (current) recipes.push(publishedView(actor, current, entry, matches.length === 1));
    }
    return {recipes, settings:readSettings(root).value};
  }

  function contributorMetadata(records) {
    return [...records.values()].map(([{recipe, file, fileId}, duplicate]) => ({
      fileId:fileId ?? file.getId(),
      unique:!duplicate,
      recipe:{
        id:recipe.id,
        ...(text(recipe.author) && {author:recipe.author}),
        ...(has(recipe, "creatorSub") && {creatorSub:text(recipe.creatorSub) ? recipe.creatorSub : null}),
        ratings:Object.fromEntries(Object.entries(object(recipe.ratings) ? recipe.ratings : {})
          .filter(([, score]) => starScore(score))),
        image_paths:visiblePhotoPaths(recipe)
      }
    }));
  }

  function contributorCacheKey(config) {
    return `cookbook-contributor-metadata:v1:${config.driveFolderId}:${config.draftsFolderId}:${config.publicRevision || "initial"}`;
  }

  function cacheContributorMetadata(config, entries, scannedAt) {
    try {
      const secondsLeft = cookbookCatalogCacheSeconds - Math.ceil((Date.now() - scannedAt) / 1000);
      if (secondsLeft > 0) CacheService.getScriptCache().put(contributorCacheKey(config), JSON.stringify({entries, scannedAt}), secondsLeft);
    } catch { /* Contributors can reconstruct the metadata from Drive. */ }
  }

  function readContributorMetadata(root, config) {
    try {
      const {entries, scannedAt} = JSON.parse(CacheService.getScriptCache().get(contributorCacheKey(config)) || "{}");
      if (Array.isArray(entries) && Number.isFinite(scannedAt) && Date.now() < scannedAt + cookbookCatalogCacheSeconds * 1000) {
        return entries;
      }
    } catch { /* Drive is authoritative if the cache is unavailable. */ }
    const scannedAt = Date.now();
    const entries = contributorMetadata(scan(root, config.draftsFolderId, {rememberIds:true}));
    cacheContributorMetadata(config, entries, scannedAt);
    return entries;
  }

  function contributorOverlay(actor, config, folders = null) {
    requireWriter(actor);
    const {root, drafts} = folders ?? targets(config);
    const published = readContributorMetadata(root, config);
    const records = privateRecords(drafts);
    const duplicates = new Set(published.filter(({unique}) => !unique).map(({recipe}) => recipe.id));
    const recipes = published.map(location => {
      const {recipe, unique} = location;
      const canModify = unique && canModifyPublished(actor, location, records.get(recipe.id));
      const author = visibleAuthor(recipe, actor);
      const myRating = personalRating(recipe.ratings, actor);
      return {id:recipe.id, canModify, ...(author && {author}), ...(myRating !== undefined && {myRating}),
        ...(canModify && {image_paths:recipe.image_paths})};
    });
    const visibleDrafts = [...records].filter(([, entry]) => seesPending(actor, entry))
      .map(([id, entry]) => pendingView(actor, entry.record.pending, !duplicates.has(id)));
    return {recipes, drafts:visibleDrafts};
  }

  function rateLimit(actor) {
    if (actor.role !== "writer") return;
    locked(() => {
      const props = PropertiesService.getScriptProperties();
      const key = `contribution-limit-${keyed(actor.sub)}`;
      const now = Date.now();
      const hour = Math.floor(now / 3600000);
      const day = Math.floor(now / 86400000);
      sweepContributionLimits(props, day);
      const saved = readContributionLimit(props, key) || {};
      const hourly = saved.hour === hour ? saved.hourly : 0;
      const daily = saved.day === day ? saved.daily : 0;
      if (hourly >= 20 || daily >= 50) throw failure(429, "contributionRateLimited", "You have reached the contribution limit. Try again later.");
      props.setProperty(key, JSON.stringify({hour, day, hourly:hourly + 1, daily:daily + 1}));
    });
  }

  function readContributionLimit(props, key) {
    try { return JSON.parse(props.getProperty(key) || "{}"); }
    catch (error) {
      if (error instanceof SyntaxError) return {};
      throw error;
    }
  }

  function sweepContributionLimits(props, day) {
    const sweepKey = "contribution-limit-cleanup-day";
    if (props.getProperty(sweepKey) === String(day)) return;
    for (const key of props.getKeys()) {
      if (!/^contribution-limit-[\w-]{43}$/.test(key)) continue;
      const {day:storedDay} = readContributionLimit(props, key) || {};
      if (!Number.isInteger(storedDay) || storedDay < day) props.deleteProperty(key);
    }
    props.setProperty(sweepKey, String(day));
  }

  function photoFromData(path) {
    const match = /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(path);
    if (!match || match[2].length % 4) throw invalid("Use a valid PNG, JPEG, GIF, WebP or AVIF photo.");
    if (match[2].length > Math.ceil(maxPhoto / 3) * 4) throw failure(413, "photoTooLarge", "A recipe photo is larger than 8 MB.");
    const bytes = Utilities.base64Decode(match[2]);
    if (bytes.length > maxPhoto) throw failure(413, "photoTooLarge", "A recipe photo is larger than 8 MB.");
    const mime = match[1].toLowerCase();
    return {bytes, mime, name:`image-${keyed(match[2])}.${formats[mime]}`};
  }

  function imagesFor(input, previous) {
    if (input === undefined) return {paths:previous || [], uploads:[]};
    if (!Array.isArray(input)) throw invalid("Recipe photos must be a list.");
    const uploads = [];
    const paths = input.map(path => {
      if (!text(path)) throw invalid("A recipe photo has an invalid address.");
      if (path.startsWith("data:")) {
        const image = photoFromData(path);
        uploads.push(image);
        return image.name;
      }
      if (!path || externalPhoto(path) || (assetName.test(path) && previous?.includes(path))) return path;
      throw invalid("Upload a photo or provide an HTTP or HTTPS image URL.");
    });
    return {paths, uploads};
  }

  function namedImages(folder, name) {
    if (!folder || !text(name) || !assetName.test(name)) return [];
    return live(folder.getFilesByName(name)).filter(file => has(formats, file.getMimeType()) && file.getSize() <= maxPhoto);
  }

  function namedImage(folder, name) {
    const files = namedImages(folder, name);
    return files.length === 1 ? files[0] : null;
  }

  function writeNewImage(folder, name, create) {
    const existing = namedImages(folder, name);
    if (existing.length) return existing.length === 1 ? existing[0] : null;
    // Older recipes can share a folder and reference the same photo name.
    return withDriveWrite("photo", JSON.stringify([folder.getId(), name]), () => {
      const current = namedImages(folder, name);
      if (current.length) return current.length === 1 ? current[0] : null;
      return create();
    }, "Another save is uploading this photo. Wait a moment and try again.", sharedDriveWriteWait);
  }

  function recipeForSave(actor, id, input, previous) {
    if (!isRecipe(input) || input.id !== id || !input.title.trim()) throw invalid("A recipe needs its original ID and a title.");
    const fields = recipeFields(input, true);
    const recipe = {...previous, ...fields, id, title:fields.title.trim()};
    recipe.ingredients = recipe.ingredients ?? [];
    recipe.steps = recipe.steps ?? [];
    if (!recipe.category?.trim()) recipe.category = "Uncategorized";
    if (!previous) {
      recipe.author = actor.email;
      recipe.creatorSub = actor.sub;
    }
    if (!recipe.advance_prep || !recipe.advance_prep_note?.trim()) delete recipe.advance_prep_note;
    if (recipe.advance_prep !== true) delete recipe.cook_time_excludes_advance_wait;
    delete recipe.canModify;
    delete recipe.pending;
    return recipe;
  }

  function writePendingRecipe(actor, entry, recipe) {
    const pending = {...entry.record.pending, recipe};
    writeJson(entry.folder, entry.file, recordName, {...entry.record, pending});
    return pendingView(actor, pending);
  }

  function writeRecipeVersion(actor, id, input, root, drafts, location, entry, saveId) {
    const pending = seesPending(actor, entry) ? entry.record.pending : null;
    const original = pending?.recipe || location?.recipe;
    const recipe = recipeForSave(actor, id, input, original);
    if (saveId) {
      const recent = Array.isArray(recipe.saveReceipts) ? recipe.saveReceipts.slice(0, maxSaveReceipts - 1) : [];
      recipe.saveReceipts = [{id:saveId, actor:actor.sub}, ...recent];
    }
    const {paths, uploads} = imagesFor(input.image_paths, original?.image_paths);
    recipe.image_paths = paths;
    const folder = pending ? entry.folder : location?.folder || updatedLocation(root, recipe);
    const photos = new Map();
    for (const {name, bytes, mime} of uploads) {
      if (!photos.has(name)) photos.set(name, writeNewImage(folder, name, () => folder.createFile(Utilities.newBlob(bytes, mime, name))));
    }
    if (pending) return {saved:writePendingRecipe(actor, entry, recipe)};
    const file = writeJson(folder, location?.file, `${slug(recipe.title)}.json`, recipe);
    if (saveId) rememberSavedLocation(root, id, file);
    const saved = visible(recipe, {actor, canModify:true});
    return {saved, assets:savedPhotoAssets(recipe.id, file, folder, photos, root, drafts)};
  }

  function sharedFolder(parent, name, message, busyMessage = "Another save is setting up this recipe folder. Wait a moment and try again.") {
    const found = () => unique(parent.getFoldersByName(name), message);
    return found() || withDriveWrite("folder", JSON.stringify([parent.getId(), name]), () =>
      found() || parent.createFolder(name), busyMessage, sharedDriveWriteWait);
  }

  function updatedLocation(root, recipe) {
    const recipes = sharedFolder(root, "recipes", "The cookbook has duplicate recipes folders.");
    const categoryName = slug(recipe.category);
    const category = sharedFolder(recipes, categoryName, "The cookbook has duplicate category folders.");
    // Use a recipe-specific folder so a retry can find uploads left behind by a failed save.
    const name = `recipe-${keyed(recipe.id).slice(0, 22)}`;
    return unique(category.getFoldersByName(name), "The cookbook has duplicate folders for this recipe.") || category.createFolder(name);
  }

  function publishEntry(actor, root, entry, current) {
    const {pending, owner, id} = entry.record;
    if (!pending) throw missing();
    const {recipe, base} = pending;
    const targetVersion = keyed(JSON.stringify(recipe));
    const currentVersion = current && keyed(JSON.stringify(current.recipe));
    if (currentVersion !== targetVersion && ((current && currentVersion !== base) || (!current && base !== null))) {
      throw conflict("The published recipe changed after submission. Withdraw this draft and submit it again.");
    }
    const folder = current?.folder || updatedLocation(root, recipe);
    for (const name of new Set(recipe.image_paths || [])) {
      if (!assetName.test(name)) continue;
      writeNewImage(folder, name, () => {
        const photo = namedImage(entry.folder, name);
        if (photo) photo.makeCopy(name, folder);
        else if (!current?.recipe.image_paths?.includes(name)) throw missingPhoto();
      });
    }
    const file = currentVersion === targetVersion ? current.file :
      writeJson(folder, current?.file, `${slug(recipe.title)}.json`, recipe);
    writeJson(entry.folder, entry.file, recordName, {id, owner, publishedFileId:file.getId()});
    return visible(recipe, {actor, canModify:true});
  }

  function save(actor, id, input, config, creating, afterWrite, saveId) {
    requireWriter(actor);
    if (!validId(id)) throw invalid("A recipe needs a valid ID.");
    if (saveId !== undefined && !isUuidV4(saveId)) throw invalid("Use a valid recipe save ID.");
    return recipeWrite(id, () => {
      const {root, drafts} = targets(config);
      const prior = recordFor(drafts, id);
      const matches = creating ? recipeIdLocations(root, id, config.draftsFolderId) : (scan(root).get(id) || []);
      if (matches.length > 1) throw conflict("Resolve duplicate recipes before editing this ID.");
      const [location] = matches;
      if (saveId) {
        const current = readLocation(location);
        const confirmed = confirmedRecipe(actor, id, saveId, current, prior);
        if (confirmed) return publishConfirmedRecipe(confirmed, current, root, drafts, afterWrite);
      }
      if (creating && (location || prior?.record?.pending)) {
        throw failure(409, "recipeAlreadyExists", "A recipe with this ID already exists.");
      }
      if (!creating && !seesPending(actor, prior)) {
        if (!location) throw missing();
        if (!canModifyPublished(actor, location, prior)) throw creatorRequired();
      }
      rateLimit(actor);
      const {saved, assets} = writeRecipeVersion(actor, id, input, root, drafts, location, prior, saveId);
      afterWrite?.(saved, assets);
      return saved;
    });
  }

  function publish(actor, id, config, revision, afterWrite) {
    requireAdmin(actor);
    if (!validId(id)) throw missing();
    return recipeWrite(id, () => {
      const {root, drafts} = targets(config);
      const entry = recordFor(drafts, id);
      const matches = scan(root).get(id) || [];
      if (!entry?.record?.pending) throw missing();
      if (matches.length > 1) throw conflict("Resolve duplicate recipes before publishing this ID.");
      if (revision !== keyed(JSON.stringify(entry.record.pending))) {
        throw conflict("This draft changed after you opened it. Reload and review it again.");
      }
      return publishEntry(actor, root, entry, matches[0]);
    }, afterWrite);
  }

  function rate(actor, id, rating, config, afterWrite) {
    requireWriter(actor);
    if (!validId(id) || !starScore(rating)) throw invalid("Choose a whole number from 1 to 5 stars.");
    return recipeWrite(id, () => {
      const {root, drafts} = targets(config);
      const matches = scan(root).get(id) || [];
      if (matches.length > 1) throw conflict("Resolve duplicate recipes before rating this ID.");
      const location = matches[0];
      const prior = recordFor(drafts, id);
      const pending = seesPending(actor, prior) ? prior.record.pending : null;
      if (!location && !pending) throw missing();
      rateLimit(actor);
      const previous = pending?.recipe || location.recipe;
      const ratings = object(previous.ratings) ? previous.ratings : {};
      const recipe = {...previous, ratings:{...ratings, [actor.sub]:rating}};
      delete recipe.rating;
      if (pending) return writePendingRecipe(actor, prior, recipe);
      writeJson(location.folder, location.file, location.file.getName(), recipe);
      return publishedView(actor, {...location, recipe}, prior);
    }, afterWrite);
  }

  function trashForRemoval(item, message) {
    try { item.setTrashed(true); }
    catch { throw failure(503, "driveTrashFailed", message); }
  }

  function remove(actor, id, config, afterWrite, pendingRevision) {
    requireWriter(actor);
    if (!validId(id)) throw missing();
    return recipeWrite(id, () => {
      const {root, drafts} = targets(config);
      const entry = recordFor(drafts, id);
      const pending = seesPending(actor, entry) ? entry.record.pending : null;
      if (pendingRevision === null && pending) {
        throw conflict("This recipe now has a draft. Reload before deleting it.");
      }
      if (pendingRevision != null && (!pending || pendingRevision !== keyed(JSON.stringify(pending)))) {
        throw conflict("This draft changed or was already withdrawn. Reload the cookbook.");
      }
      const matches = recipeIdLocations(root, id, config.draftsFolderId);
      if (!pending && matches.length > 1) throw conflict("Resolve duplicate recipes before deleting this ID.");
      const location = readLocation(matches[0]);
      if (location && (!isRecipe(location.recipe) || location.recipe.id !== id)) {
        throw conflict("This recipe changed during deletion. Reload the cookbook.");
      }
      if (pending) {
        rateLimit(actor);
        const revision = location && keyed(JSON.stringify(location.recipe));
        if (revision !== pending.base && revision === keyed(JSON.stringify(pending.recipe))) {
          throw conflict("This draft has already been written to the cookbook. Finish its approval before discarding it.");
        }
        if (!entry.record.publishedFileId) {
          trashForRemoval(entry.folder, "Google Drive could not confirm that this draft was moved to Trash. Check that the account running the cookbook owns the draft folder, then try again.");
        } else {
          writeJson(entry.folder, entry.file, recordName, {id, owner:entry.record.owner, publishedFileId:entry.record.publishedFileId});
        }
        const result = {publishedChanged:false, recipe:location ? publishedView(actor, location, entry, matches.length === 1) : null};
        afterWrite?.(result);
        return result;
      }
      const properties = PropertiesService.getScriptProperties();
      const key = `cookbook-removal:${keyed(JSON.stringify([config.driveFolderId, config.draftsFolderId, id]))}`;
      if (location) {
        if (!canModifyPublished(actor, location, entry)) throw creatorRequired();
        rateLimit(actor);
        properties.setProperty(key, actor.sub);
        trashForRemoval(location.file, "Google Drive could not confirm that this recipe was moved to Trash. Check that the account running the cookbook owns the recipe file, then try again.");
      } else {
        const remover = properties.getProperty(key);
        if (!remover || (actor.role !== "admin" && actor.sub !== remover)) throw missing();
      }

      const result = {publishedChanged:true, recipe:null};
      afterWrite?.(result);
      // An inactive legacy record cannot publish a recipe. Its cleanup must not block removal.
      if (entry && !entry.record?.pending) {
        try { entry.folder.setTrashed(true); }
        catch { console.warn("Could not trash an inactive legacy contribution folder after deleting its recipe."); }
      }
      try { properties.deleteProperty(key); }
      catch { /* Repeating this authorized removal is safe. */ }
      return result;
    });
  }

  function readPhoto(file) {
    if (!file) throw missingPhoto();
    const bytes = file.getBlob().getBytes();
    if (bytes.length > maxPhoto) throw missingPhoto();
    return {mimeType:file.getMimeType(), base64:Utilities.base64Encode(bytes)};
  }

  function readRecipePhoto(file) {
    if (!file) throw missingPhoto();
    const size = file.getSize();
    if (size > compactRecipePhotoBytes) {
      try {
        const thumbnail = file.getThumbnail();
        const mimeType = thumbnail?.getContentType();
        if (has(formats, mimeType)) {
          const bytes = thumbnail.getBytes();
          if (bytes.length && bytes.length < size && bytes.length <= maxPhoto) {
            return {mimeType, base64:Utilities.base64Encode(bytes)};
          }
        }
      } catch { /* Drive can serve the original if its thumbnail is unavailable. */ }
    }
    if (size > maxPhoto) throw missingPhoto();
    return readPhoto(file);
  }

  function image(actor, id, name, config) {
    requireActor(actor);
    if (!validId(id) || !text(name) || !assetName.test(name)) throw missingPhoto();
    const {root, drafts} = targets(config);
    const entry = actor.role === "reader" ? null : recordFor(drafts, id);
    const current = scan(root).get(id)?.[0];
    const pending = seesPending(actor, entry);
    const recipe = pending ? entry.record.pending.recipe : current?.recipe;
    if (!Array.isArray(recipe?.image_paths) || !recipe.image_paths.includes(name)) throw missingPhoto();
    return readRecipePhoto((pending ? namedImage(entry.folder, name) : null) || namedImage(current?.folder, name));
  }

  function background(actor, name, config) {
    requireActor(actor);
    const {root} = targets(config);
    const folder = unique(root.getFoldersByName("backgrounds"), "The cookbook has duplicate backgrounds folders.");
    return readPhoto(namedImage(folder, name));
  }

  function getSettings(actor, config) {
    requireActor(actor);
    return readSettings(targets(config).root).value;
  }

  function settings(actor, draft, baseline, config) {
    requireAdmin(actor);
    const next = settingShape(draft, true);
    const before = settingShape(baseline, true);
    return locked(() => {
      const {root} = targets(config);
      const {file, raw, value} = readSettings(root);
      if (JSON.stringify(value) !== JSON.stringify(before)) {
        throw failure(409, "cookbookSettingsConflict", "The cookbook settings changed. Reload them before saving.");
      }
      writeJson(root, file, settingsName, {...raw, ...next});
      return next;
    });
  }

  function validPreferenceColors(value) {
    return object(value) && Object.entries(value).every(([mode, colors]) => colorModes.includes(mode) &&
      (colors === null || (object(colors) && Object.entries(colors).every(([role, color]) =>
        colorRoles.includes(role) && text(color) && /^#[\da-f]{6}$/i.test(color)))));
  }

  function validPreferences(value) {
    const percent = (number, limit) => number === null || (Number.isInteger(number) && number >= 0 && number <= limit);
    const validators = {
      theme:theme => ["system", "light", "dark"].includes(theme),
      backgroundFile:name => [null, "", "default.png", "easter.png", "christmas.png"].includes(name),
      backgroundOpacity:opacity => percent(opacity, 100),
      backgroundSaturation:saturation => percent(saturation, 150),
      cookingTextColors:validPreferenceColors,
      permanentIngredients:names => Array.isArray(names) && names.length <= 100 && names.every(name =>
        text(name) && name.trim() && name.length <= 160 && !/[\x00-\x1f\x7f]/.test(name)),
      defaultUnitSystem:units => ["original", "metric", "imperial"].includes(units),
      defaultServings:servings => servings === null || (Number.isSafeInteger(servings) && servings > 0),
      favouriteRecipes:favourites => object(favourites) && Object.entries(favourites).every(([id, selected]) =>
        validId(id) && flag(selected))
    };
    return object(value) && Object.entries(value).every(([key, entry]) => has(validators, key) && validators[key](entry));
  }

  function readPreferences(actor, drafts) {
    const name = `account-preferences-${keyed(actor.sub)}.json`;
    const file = unique(drafts.getFilesByName(name), "There are duplicate files for these account preferences.");
    const preferences = file && file.getSize() <= maxPreferencesBytes ? readJson(file) : null;
    if (file && !validPreferences(preferences)) {
      throw failure(503, "preferencesUnavailable", "Could not read the saved account preferences.");
    }
    return {folder:drafts, file, name, preferences};
  }

  function getPreferences(actor, config) {
    requireActor(actor);
    return {preferences:readPreferences(actor, targets(config).drafts).preferences};
  }

  function sessionDetails(actor, config) {
    requireActor(actor);
    const folders = targets(config);
    let preferences = null;
    let overlay = null;
    try { preferences = {preferences:readPreferences(actor, folders.drafts).preferences}; }
    catch { /* The browser still has the device preferences. */ }
    if (actor.role !== "reader") {
      try { overlay = contributorOverlay(actor, config, folders); }
      catch { /* The public cookbook can still load independently. */ }
    }
    return {preferences, overlay};
  }

  function savePreferences(actor, patch, initial, config) {
    requireActor(actor);
    if (!validPreferences(patch) || (initial !== undefined && !validPreferences(initial))) {
      throw failure(400, "invalidPreferences", "The account preferences have invalid values.");
    }
    return locked(() => {
      const {folder, file, name, preferences} = readPreferences(actor, targets(config).drafts);
      if (file && !Object.keys(patch).length) return {preferences};
      const base = preferences ?? initial;
      const updated = {...base, ...patch};
      if (has(updated, "cookingTextColors")) {
        updated.cookingTextColors = {...base?.cookingTextColors, ...patch.cookingTextColors};
        for (const mode of colorModes) {
          if (updated.cookingTextColors[mode] === null) delete updated.cookingTextColors[mode];
        }
      }
      if (has(updated, "favouriteRecipes")) {
        const favourites = {...base?.favouriteRecipes, ...patch.favouriteRecipes};
        updated.favouriteRecipes = Object.fromEntries(Object.entries(favourites).filter(([, selected]) => selected));
      }
      if (Utilities.newBlob(JSON.stringify(updated)).getBytes().length > maxPreferencesBytes) {
        throw failure(413, "preferencesTooLarge", "The account preferences are too large to save.");
      }
      writeJson(folder, file, name, updated);
      return {preferences:updated};
    });
  }

  function visitorLedger(config, create = false) {
    const {drafts} = targets(config);
    const message = "The cookbook has duplicate visitor analytics folders.";
    return create
      ? sharedFolder(drafts, visitorFolderName, message, "Visitor analytics is being set up. Try again shortly.")
      : unique(drafts.getFoldersByName(visitorFolderName), message);
  }

  function readVisitorIds(file, shard) {
    if (!file) return new Set();
    const values = readJson(file);
    if (Array.isArray(values) && values.every(id => isUuidV4(id) && id[0] === shard)) {
      const ids = new Set(values);
      if (ids.size === values.length) return ids;
    }
    throw failure(503, "visitorStatsUnavailable", "Could not read the cookbook's visitor records.");
  }

  function recordVisitor(id, config) {
    if (!isUuidV4(id)) throw failure(400, "invalidVisitorId", "The visitor ID is invalid.");
    const folder = visitorLedger(config, true);
    const shard = id[0];
    const name = `visitors-${shard}.json`;
    return withDriveWrite("visitors", JSON.stringify([folder.getId(), shard]), () => {
      const file = unique(folder.getFilesByName(name), "The cookbook has duplicate visitor records.");
      const ids = readVisitorIds(file, shard);
      if (!ids.has(id)) {
        ids.add(id);
        writeJson(folder, file, name, [...ids]);
      }
      return {recorded:true};
    }, "Visitor analytics is busy. Try again shortly.", sharedDriveWriteWait);
  }

  function visitorStats(actor, config) {
    requireAdmin(actor);
    const folder = visitorLedger(config);
    if (!folder) return {uniqueVisitors:0};
    const shards = new Set();
    let uniqueVisitors = 0;
    for (const file of live(folder.getFiles())) {
      const match = visitorShardName.exec(file.getName());
      if (!match) continue;
      const shard = match[1];
      if (shards.has(shard)) throw conflict("The cookbook has duplicate visitor records.");
      shards.add(shard);
      uniqueVisitors += readVisitorIds(file, shard).size;
    }
    return {uniqueVisitors};
  }

  function assetKey(file, fileId = file.getId(), size = file.getSize()) {
    return keyed(`${fileId}:${file.getLastUpdated().getTime()}:${size}`);
  }

  function photoCacheKey(id, name, key) { return `export-${keyed(JSON.stringify([id, name, key]))}`; }

  function recipePhotoLocation(file, folder) {
    return {recipeFileId:file.getId(), folderId:folder.getId()};
  }

  function indexRecipePhoto(id, location, name, photo, index, {mimeType = photo.getMimeType(), size, fileId = photo.getId()} = {}) {
    const key = assetKey(photo, fileId, size);
    index[photoCacheKey(id, name, key)] = JSON.stringify({...location, fileId});
    return {key, recipeId:id, name, mimeType};
  }

  function catalogPhoto(photoFiles, name) {
    let photo = null;
    let matches = 0;
    for (const candidate of photoFiles.get(name) ?? []) {
      if (candidate.size === undefined) candidate.size = candidate.file.getSize();
      if (candidate.size <= maxPhoto) {
        matches++;
        photo = candidate;
      }
    }
    if (matches !== 1) return null;
    if (photo.fileId === undefined) photo.fileId = photo.file.getId();
    return photo;
  }

  function cachePhotoIndex(index) {
    try { CacheService.getScriptCache().putAll(index, cookbookCatalogCacheSeconds); }
    catch { /* Assets can still be located using the private index in Drive. */ }
  }

  function readPhotoLocations(rootId, drafts) {
    const name = `published-photo-locations-${keyed(rootId)}.json`;
    const file = unique(drafts.getFilesByName(name), "The cookbook has duplicate photo indexes.");
    const index = file && readJson(file);
    return {name, file, locations:object(index?.locations) ? index.locations : {}};
  }

  function samePhotoLocation(first, second) {
    return first?.recipeFileId === second?.recipeFileId && first?.folderId === second?.folderId;
  }

  function rememberPhotoLocations(rootId, drafts, entries, scannedAt = null) {
    const indexId = JSON.stringify([rootId, drafts.getId()]);
    withDriveWrite("photo-index", indexId, () => {
      const scanKey = `cookbook-photo-scan:${keyed(indexId)}`;
      const props = PropertiesService.getScriptProperties();
      if (scannedAt !== null && scannedAt <= Number(props.getProperty(scanKey))) return;
      const current = readPhotoLocations(rootId, drafts);
      const next = scannedAt === null ? {...current.locations} : {...entries};
      if (scannedAt === null) {
        const savedAt = Date.now();
        for (const [id, location] of Object.entries(entries)) {
          next[id] = {...location, savedAt};
        }
      } else {
        // A save may finish while the public scan is walking other recipe folders.
        for (const [id, location] of Object.entries(current.locations)) {
          if (location?.savedAt >= scannedAt) next[id] = location;
        }
      }
      const ids = Object.keys(next);
      const unchanged = ids.length === Object.keys(current.locations).length && ids.every(id => {
        const previous = current.locations[id];
        return samePhotoLocation(previous, next[id]) && (scannedAt !== null || previous?.savedAt === next[id]?.savedAt);
      });
      if (!unchanged) writeJson(drafts, current.file, current.name, {locations:next});
      // Record the generation even when the location file contents were unchanged.
      if (scannedAt !== null) props.setProperty(scanKey, String(scannedAt));
    }, "The cookbook photo index is being updated.", sharedDriveWriteWait);
  }

  function savedPhotoAssets(id, file, folder, photos, root, drafts) {
    if (!photos.size) return [];
    try {
      const index = {};
      const location = recipePhotoLocation(file, folder);
      const assets = [...photos].filter(([, photo]) => photo).map(([name, photo]) => indexRecipePhoto(id, location, name, photo, index));
      cachePhotoIndex(index);
      if (assets.length) rememberPhotoLocations(root.getId(), drafts, {[keyed(id)]:location});
      return assets;
    } catch { return []; }
  }

  function exportCatalog(config) {
    const root = cookbookFolder(config);
    const assets = [];
    const index = {};
    const locations = {};
    const scannedAt = Date.now();
    const records = scan(root, config.draftsFolderId, {rememberIds:true, indexPhotos:true});
    const recipesReadAt = Date.now();
    cacheContributorMetadata(config, contributorMetadata(records), scannedAt);
    const recipes = [...records.values()].map(([{recipe, fileId, folderId, photoFiles}]) => {
      const publicCopy = visible(recipe);
      let location;
      for (const name of new Set(publicCopy.image_paths.filter(path => assetName.test(path)))) {
        const photo = catalogPhoto(photoFiles, name);
        if (!photo) continue;
        if (!location) location = {recipeFileId:fileId, folderId};
        assets.push(indexRecipePhoto(recipe.id, location, name, photo.file, index, photo));
      }
      if (location) locations[keyed(recipe.id)] = location;
      return publicCopy;
    });
    const photosIndexedAt = Date.now();
    cachePhotoIndex(index);
    if (config.draftsFolderId) {
      try { rememberPhotoLocations(root.getId(), targets(config).drafts, locations, scannedAt); }
      catch { /* The in-memory photo index can still serve photo requests until the next scan. */ }
    }
    const settings = readSettings(root);
    console.info("Cookbook catalog rebuild", {
      recipes:recipes.length, photos:assets.length,
      folderAndRecipeReadsMs:recipesReadAt - scannedAt,
      projectionAndPhotoMetadataMs:photosIndexedAt - recipesReadAt,
      indexWritesAndSettingsMs:Date.now() - photosIndexedAt
    });
    return {recipes, settings:settings.value, assets};
  }

  function findPhotoLocation(config, rootId, recipeId, cacheKey) {
    try {
      const cached = JSON.parse(CacheService.getScriptCache().get(cacheKey) || "null");
      if (cached) return cached;
    } catch { /* Try the durable index if the cache cannot be read. */ }
    if (!config.draftsFolderId) return null;
    try {
      const {locations} = readPhotoLocations(rootId, targets(config).drafts);
      return locations[keyed(recipeId)] || null;
    } catch { return null; }
  }

  function underPublishedRecipes(folder, rootId, visited = new Set()) {
    const id = folder.getId();
    if (folder.isTrashed() || visited.has(id)) return false;
    if (id === rootId) return true;
    visited.add(id);
    return all(folder.getParents()).some(parent => {
      if (parent.getId() === rootId && folder.getName() === "backgrounds") return false;
      return underPublishedRecipes(parent, rootId, visited);
    });
  }

  function publicPhotoFolder(folder, rootId, privateFolderId) {
    return underPublishedRecipes(folder, rootId) && !(privateFolderId && under(folder, privateFolderId));
  }

  function photoRecipeFolder(location, rootId, privateFolderId, recipeId, name) {
    if (!location) return null;
    try {
      const folder = DriveApp.getFolderById(location.folderId);
      if (!publicPhotoFolder(folder, rootId, privateFolderId)) return null;
      const file = DriveApp.getFileById(location.recipeFileId);
      if (file.isTrashed() || !all(file.getParents()).some(parent => parent.getId() === folder.getId()) || !jsonFile(file)) return null;
      const recipe = readJson(file);
      return recipe?.id === recipeId && Array.isArray(recipe.image_paths) && recipe.image_paths.includes(name) ? folder : null;
    } catch { return null; }
  }

  function exportPhoto(config, recipeId, name, key) {
    if (!validId(recipeId) || !text(name) || !assetName.test(name) || !/^[\w-]{43}$/.test(key || "")) throw missingPhoto();
    const rootId = cookbookFolder(config).getId();
    const privateFolderId = config.draftsFolderId;
    const cacheKey = photoCacheKey(recipeId, name, key);
    const location = findPhotoLocation(config, rootId, recipeId, cacheKey);
    const folder = photoRecipeFolder(location, rootId, privateFolderId, recipeId, name);
    if (!folder) throw missingPhoto();
    const photo = namedImage(folder, name);
    const changed = () => failure(409, "photoChanged", "A recipe photo changed during export. Start the export again.");
    if (!photo || (location.fileId && photo.getId() !== location.fileId) || assetKey(photo) !== key) throw changed();
    const result = readRecipePhoto(photo);
    let latest;
    try { latest = DriveApp.getFileById(photo.getId()); }
    catch { throw changed(); }
    if (latest.isTrashed() || latest.getName() !== name || assetKey(latest) !== key) throw changed();
    const parent = all(latest.getParents()).find(item => item.getId() === location.folderId);
    if (!parent || !publicPhotoFolder(parent, rootId, privateFolderId)) throw changed();
    if (!location.fileId) cachePhotoIndex({[cacheKey]:JSON.stringify({...location, fileId:photo.getId()})});
    return result;
  }

  return {
    list, contributorOverlay, create:(actor, recipe, config, afterWrite, saveId) => save(actor, recipe?.id, recipe, config, true, afterWrite, saveId),
    update:(actor, id, recipe, config, afterWrite, saveId) => save(actor, id, recipe, config, false, afterWrite, saveId),
    confirmSave, rate, remove,
    image, background, getSettings, settings, sessionDetails, getPreferences, savePreferences, recordVisitor, visitorStats, publish, exportCatalog, exportPhoto,
    readPublicSnapshot, writePublicSnapshot, withPublicSnapshotWrite
  };
})();
