import {createHash} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import CookbookSettings from "../frontend/cookbookSettings.js";
import RecipeSchedule from "../frontend/recipeSchedule.js";

const maximumRecipeBytes = 512 * 1024;
const maximumPreferencesBytes = 64 * 1024;
const maximumBatchSize = 250;
const maximumCatalogSnapshotBytes = 768 * 1024;
const catalogDeltaRevisions = 250;
const maximumRevision = 9223372036854775807n;
const recipeVersionSql = "GREATEST(content_version, catalog_version)";
const publicRecipeVersion = `${recipeVersionSql}::text`;
const publicRecipeColumns = `id, content_version::text, ${publicRecipeVersion} AS catalog_version,
  content, legacy_rating, legacy_rating_count, vote_sum, vote_count`;
const visibleToGuests = "st_lucia AND content->>'ghosted' IS DISTINCT FROM 'true'";
const accountGhostQuery = `SELECT ${publicRecipeColumns}, creator_sub, legacy_author_fallback, author_email, created_at,
         vote.stars AS my_rating
  FROM cookbook_recipes r
  LEFT JOIN cookbook_ratings vote ON vote.recipe_id = r.id AND vote.voter_sub = $1
  WHERE content->>'ghosted' = 'true'`;
const maximumContributors = 100;
const digest = value => createHash("sha256").update(value).digest("base64url");
const json = JSON.stringify;
const object = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
const text = value => typeof value === "string" && value.isWellFormed() && !value.includes("\0");
const textList = value => Array.isArray(value) && value.every(text);
const flag = value => typeof value === "boolean";
const numeric = value => Number.isFinite(value) || (text(value) && value.trim() !== "" && Number.isFinite(Number(value)));
const star = value => Number.isInteger(value) && value >= 1 && value <= 5;
const validId = value => text(value) && value.length <= 512 && Boolean(value.trim()) && !/[\x00-\x1f\x7f]/.test(value);
const subjectId = value => validId(value) && value.length <= 255;
const version = value => typeof value === "string" && /^[1-9]\d{0,18}$/.test(value);
const token = value => typeof value === "string" && /^[\w-]{20,128}$/.test(value);
const uuid = value => typeof value === "string" && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(value);
const emailAddress = value => text(value) && value.length <= 254 && /^[^@\s]+@[^@\s]+$/.test(value);
const preferencesLookup = `COALESCE((SELECT preferences FROM cookbook_preferences WHERE subject = $1),
                                   (SELECT preferences FROM cookbook_legacy_preferences WHERE subject_digest = $2))`;

function failure(status, reason, message) {
  return Object.assign(new Error(message), {status, reason});
}

function invalidRecipe(message) {
  return failure(400, "invalidRecipe", message);
}

function missingRecipe() {
  return failure(404, "recipeNotFound", "This recipe is no longer in the shared cookbook.");
}

function staleRecipe() {
  return failure(409, "recipeConflict", "The shared recipe changed. Reload it before saving or removing it.");
}

function requireActor(actor) {
  if (!subjectId(actor?.sub) || !emailAddress(actor.email) || !["reader", "writer", "admin"].includes(actor.role)) {
    throw failure(401, "sessionRequired", "Sign in to the shared cookbook.");
  }
}

function requireWriter(actor) {
  requireActor(actor);
  if (actor.role === "reader") {
    throw failure(403, "contributorRequired", "Ask a cookbook admin for contributor access.");
  }
}

function requireAdmin(actor, reason = "cookbookAdminRequired") {
  requireActor(actor);
  if (actor.role !== "admin") throw failure(403, reason, "Only a cookbook admin can make this change.");
}

function ownsRecipe(actor, row) {
  if (!actor) return false;
  if (row.creator_sub !== null) return row.creator_sub === actor.sub;
  return row.legacy_author_fallback === true && actor.authoritative === true &&
    row.author_email === actor.email.toLowerCase();
}

function mayModify(actor, row) {
  return actor?.role === "admin" || ownsRecipe(actor, row);
}

function requireOwner(actor, row) {
  if (!mayModify(actor, row)) {
    throw failure(403, "recipeOwnedByAnotherAuthor", "Only the recipe's verified creator or a cookbook admin can change it.");
  }
}

function expectVersion(row, expected) {
  if (!version(expected) || String(row.content_version) !== expected) throw staleRecipe();
}

function checkExperimentalStatus(actor, row, input) {
  const experimental = input?.experimental;
  if (experimental === undefined) return;
  if (!flag(experimental)) throw invalidRecipe("Check the value for experimental.");
  if (row && experimental !== (row.content.experimental === true)) {
    requireAdmin(actor, "recipeApprovalAdminRequired");
  }
}

function pickFields(input, fields, valid) {
  const result = {};
  for (const field of fields) {
    if (input[field] == null) continue;
    if (!valid(input[field])) throw invalidRecipe("Check the value for " + field + ".");
    result[field] = input[field];
  }
  return result;
}

function mapRows(input, transform) {
  if (!Array.isArray(input) || !input.every(object)) throw invalidRecipe("Use a list of ingredient or step rows.");
  return input.map(transform);
}

function ingredientFields(ingredient) {
  const row = pickFields(ingredient, ["id", "name", "prep", "section"], text);
  if (!row.name?.trim()) throw invalidRecipe("Give each ingredient a name.");
  const tags = ingredient.tags ?? ingredient.ingredient?.tags;
  return {
    ...row,
    ...pickFields(ingredient, ["quantity"], value => text(value) || numeric(value)),
    ...pickFields({tags}, ["tags"], value => text(value) || textList(value))
  };
}

function stepFields(step, prepared, {importing, scheduled}) {
  const row = {
    ...pickFields(step, ["action", "stage", "heat", "section"], text),
    ...pickFields(step, ["duration", "duration_seconds"], numeric),
    ...(Object.hasOwn(step, "batch_size") && {batch_size: step.batch_size}),
    ...pickFields(step, ["ingredient_ids", "prepared_ids"], textList)
  };
  if (scheduled) {
    delete row.duration;
    for (const field of ["id", "after", "timing"]) {
      if (Object.hasOwn(step, field)) row[field] = step[field];
    }
    if (object(step.meanwhile)) {
      const {step_id, minimum_seconds} = step.meanwhile;
      row.meanwhile = {step_id, minimum_seconds};
    } else if (Object.hasOwn(step, "meanwhile")) row.meanwhile = step.meanwhile;
  }
  if (!importing && row.prepared_ids?.some(id => !prepared.has(id))) {
    throw invalidRecipe("A step can only use prepared components from earlier steps.");
  }
  if (step.produces != null) {
    const {id, name} = step.produces;
    if (!object(step.produces) || !validId(id) || !text(name) || !name.trim()) {
      throw invalidRecipe("A prepared component needs an ID and a name.");
    }
    if (!importing && prepared.has(id)) throw invalidRecipe("Each prepared component needs a unique ID.");
    prepared.add(id);
    row.produces = {id, name};
  }
  return row;
}

function imageURL(value) {
  if (!text(value)) return false;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function recipeContent(id, input, {previous = {}, importing = false, creating = false, mayMarkHuman = true} = {}) {
  if (!object(input) || input.id !== id || !validId(id) || !text(input.title) || !input.title.trim()) {
    throw invalidRecipe("A recipe needs its original ID and a title.");
  }
  if ((creating || Object.hasOwn(input, "servings")) && (!Number.isSafeInteger(input.servings) || input.servings < 1)) {
    throw invalidRecipe("Servings must be a whole number of at least 1.");
  }
  const fields = {
    ...pickFields(input, ["category", "cuisine", "origin", "meat_type", "imageEmoji", "advance_prep_note"], text),
    ...pickFields(input, ["schema_version", "cook_time", "servings", "pot_count"], numeric),
    ...pickFields(input, ["advance_prep", "cook_time_excludes_advance_wait", "spicy", "human", "experimental"], flag),
    // Editors may send an old flag. Only the admin visibility action can change it.
    ...(importing && pickFields(input, ["ghosted"], flag)),
    ...(creating && {experimental: true}),
    id,
    title: input.title.trim()
  };
  if (!mayMarkHuman && Object.hasOwn(fields, "human") && fields.human !== (previous.human === true)) {
    throw failure(403, "humanMarkerOwnerRequired", "Only a cookbook admin can change the Human marker.");
  }
  const scheduled = (fields.schema_version ?? previous.schema_version) === RecipeSchedule.scheduleVersion;
  if (!scheduled && previous.schema_version === RecipeSchedule.scheduleVersion) {
    throw invalidRecipe("Reload the cookbook before editing this recipe's schedule.");
  }
  const prepared = new Set();
  const content = {
    ...previous,
    ...fields,
    ingredients: input.ingredients === undefined ? previous.ingredients ?? [] : mapRows(input.ingredients, ingredientFields),
    steps: input.steps === undefined ? previous.steps ?? [] : mapRows(input.steps, step => stepFields(step, prepared, {importing, scheduled})),
    image_paths: input.image_paths === undefined ? previous.image_paths ?? [] : input.image_paths
  };
  if (input.yield_count === null) delete content.yield_count;
  else if (Object.hasOwn(input, "yield_count")) content.yield_count = input.yield_count;
  if (!Array.isArray(content.image_paths) || !content.image_paths.every(imageURL)) {
    throw invalidRecipe("Use uploaded photos or valid image URLs.");
  }
  if (input.coverThumbnail === null || input.coverThumbnail === "") delete content.coverThumbnail;
  else if (input.coverThumbnail !== undefined) {
    if (!imageURL(input.coverThumbnail)) throw invalidRecipe("Use a valid cover image URL.");
    content.coverThumbnail = input.coverThumbnail;
  } else if (previous.image_paths?.[0] !== content.image_paths[0]) delete content.coverThumbnail;
  if (!content.advance_prep || input.advance_prep_note === null || !content.advance_prep_note?.trim()) delete content.advance_prep_note;
  if (scheduled || content.advance_prep !== true) delete content.cook_time_excludes_advance_wait;
  let normalized;
  try {
    RecipeSchedule.validate(content);
    normalized = CookbookSettings.normalizeRecipe(content);
  }
  catch (error) { throw invalidRecipe(error.message); }
  return limitRecipeSize(normalized);
}

function limitRecipeSize(content) {
  if (Buffer.byteLength(json(content)) > maximumRecipeBytes) {
    throw failure(413, "recipeTooLarge", "This recipe is too large to save.");
  }
  return content;
}

function ratingFields(row) {
  const votes = Number(row.vote_count);
  const legacyCount = Number(row.legacy_rating_count);
  const count = votes + legacyCount;
  if (count) {
    const total = Number(row.vote_sum) + Number(row.legacy_rating) * legacyCount;
    return {rating: Math.round(total * 2 / count) / 2, ratingCount: count};
  }
  return row.legacy_rating === null ? {} : {rating: Number(row.legacy_rating)};
}

function viewRecipe(row, actor = null, myRating = undefined) {
  const contentVersion = String(row.content_version);
  // Ratings change the public representation while leaving the editor's baseline intact.
  const publicVersion = row.catalog_version != null && BigInt(row.catalog_version) > BigInt(contentVersion)
    ? String(row.catalog_version) : contentVersion;
  return {
    ...row.content,
    ...ratingFields(row),
    contentVersion,
    version: publicVersion,
    canModify: mayModify(actor, row),
    ...(actor && row.content.ghosted === true && {isOwner: ownsRecipe(actor, row)}),
    ...(actor?.role === "admin" && {author: row.author_email ?? null,
      createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at ?? null}),
    ...(star(myRating) && {myRating})
  };
}

const percent = (value, limit) => value === null || (Number.isInteger(value) && value >= 0 && value <= limit);
function requirePlanCollection(collection) {
  if (collection !== "family" && collection !== "st-lucia") {
    throw failure(400, "invalidCollection", "Choose a cookbook collection.");
  }
}

function validatedPlan({name, start, days, id, version, dayServings}, draft = false) {
  const count = value => Number.isSafeInteger(value) && value >= 1 && value <= 1000000;
  if (!uuid(id) || !Number.isSafeInteger(version) || version < 0 ||
      !(draft ? text(name) : validId(name)) || name.length > 100 ||
      !text(start) || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(Date.parse(start)) ||
      new Date(start).toISOString().slice(0, 10) !== start ||
      !Array.isArray(days) || !days.length || days.length > 90 || !days.every(day => day === null || validId(day))) {
    throw failure(400, "invalidPlan", "Check the plan name, start date and days.");
  }
  if (dayServings !== undefined && (!object(dayServings) || !Object.entries(dayServings).every(([index, value]) =>
      /^(0|[1-9]\d*)$/.test(index) && Number(index) < days.length && count(value)))) {
    throw failure(400, "invalidPlan", "Check the serving counts for this plan.");
  }
  return {name:draft ? name : name.trim(), start, days, ...(dayServings && {dayServings})};
}

function validatedFilters({source, maxCookMinutes, meat, category, ingredients}) {
  const validOptions = (values, options) => textList(values) && values.length <= options.length &&
    values.every(value => options.includes(value)) && new Set(values).size === values.length;
  if (!["all", "favourites"].includes(source) ||
      (maxCookMinutes !== undefined && (!Number.isSafeInteger(maxCookMinutes) || maxCookMinutes < 1)) ||
      !validOptions(meat, CookbookSettings.meatTypes) || !validOptions(category, CookbookSettings.categories()) ||
      !text(ingredients) || ingredients.length > 500) {
    throw failure(400, "invalidPlanningState", "Check the recipe filters.");
  }
  const filters = {source, meat, category, ingredients};
  if (maxCookMinutes !== undefined) filters.maxCookMinutes = maxCookMinutes;
  return filters;
}

function requirePlanningSlot(actor, collection, slot) {
  requireActor(actor);
  requirePlanCollection(collection);
  if (slot !== "planner" && slot !== "filters" && slot !== "shopping" && !uuid(slot)) {
    throw failure(400, "invalidPlanningSlot", "Choose a planner or shopping list.");
  }
}

function validatedPlanningState(slot, input) {
  const invalid = () => failure(400, "invalidPlanningState", "Check the planner or shopping list settings.");
  if (!object(input)) throw invalid();
  if (slot === "filters") return validatedFilters(input);
  if (slot === "planner") {
    const {planId, draft, shopping, checklist} = input;
    if (!uuid(planId) || !flag(shopping) || (checklist !== undefined && draft?.version !== 0)) throw invalid();
    if (draft === null) return {planId, draft, shopping};
    if (!object(draft) || draft.id !== planId) throw invalid();
    const state = {planId, shopping, draft:{...validatedPlan(draft, true), id:planId, version:draft.version}};
    // Until the first named save the checklist shares the draft's lifetime.
    if (checklist !== undefined) state.checklist = checklist === null ? null : validatedPlanningState(planId, checklist);
    return state;
  }

  const {unitSystem, defaultUnitSystem, showRecipes, items, sortBy, showDays, selections} = input;
  const validItem = item => object(item) && text(item.id) && item.id.length > 0 && text(item.quantity) &&
    (item.removed === undefined || item.removed === true) &&
    (item.note === undefined || (text(item.note) && item.note.length <= 250 && flag(item.checked)));
  if (!["metric", "imperial"].includes(unitSystem) || !["original", "metric", "imperial"].includes(defaultUnitSystem) ||
      !flag(showRecipes) || !Array.isArray(items) || !items.every(validItem)) throw invalid();
  const state = {unitSystem, defaultUnitSystem, showRecipes, items:items.map(({id, quantity, removed, note, checked}) =>
    ({id, quantity, ...(removed && {removed}), ...(note && {note, checked})}))};
  if (slot !== "shopping") {
    if (!flag(showDays) || !["name", "date"].includes(sortBy)) throw invalid();
    for (const field of ["extras", "notes"]) {
      if (!Object.hasOwn(input, field)) continue;
      if (!text(input[field])) throw invalid();
      state[field] = input[field];
    }
    return {...state, showDays, sortBy};
  }
  const servings = count => count === null || (Number.isSafeInteger(count) && count > 0);
  if (!Array.isArray(selections) || !selections.every(recipe => object(recipe) && validId(recipe.id) && text(recipe.title) &&
      servings(recipe.baseServings) && servings(recipe.servings) && Array.isArray(recipe.ingredients) &&
      recipe.ingredients.every(item => object(item) && text(item.name) && (text(item.quantity) || Number.isFinite(item.quantity)))) ||
      new Set(selections.map(recipe => recipe.id)).size !== selections.length) throw invalid();
  return {...state, selections:selections.map(({id, title, servings, baseServings, ingredients}) =>
    ({id, title, servings, baseServings, ingredients:ingredients.map(({name, quantity}) => ({name, quantity}))}))};
}

const preferenceFields = {
  theme: value => ["system", "light", "dark"].includes(value),
  backgroundFile: value => value === null || value === "" || CookbookSettings.backgrounds.some(({file}) => file === value),
  backgroundOpacity: value => percent(value, 100),
  backgroundSaturation: value => percent(value, 150),
  cookingTextColors: value => object(value) && Object.entries(value).every(([mode, colors]) =>
    ["light", "dark"].includes(mode) && (colors === null || (object(colors) && Object.entries(colors).every(([role, color]) =>
      ["instructions", "ingredients", "temperature", "time"].includes(role) && text(color) && /^#[\da-f]{6}$/i.test(color))))),
  permanentIngredients: value => Array.isArray(value) && value.length <= 100 && value.every(name =>
    validId(name) && name.length <= 160),
  defaultUnitSystem: value => ["original", "metric", "imperial"].includes(value),
  defaultServings: value => value === null || (Number.isSafeInteger(value) && value > 0),
  favouriteRecipes: value => object(value) && Object.entries(value).every(([id, selected]) => validId(id) && flag(selected))
};

function validatePreferences(input, initial = {}) {
  const invalid = () => failure(400, "invalidPreferences", "The account preferences have invalid values.");
  if (!object(input) || !object(initial)) throw invalid();
  const invalidFields = new Set();
  for (const [key, value] of [...Object.entries(input), ...Object.entries(initial)]) {
    if (!Object.hasOwn(preferenceFields, key) || !preferenceFields[key](value)) invalidFields.add(key);
  }
  if (invalidFields.size) throw Object.assign(invalid(), {invalidFields:[...invalidFields]});
}

function mergePreferences(current, patch) {
  const preferences = {...current, ...patch};
  if (Object.hasOwn(preferences, "cookingTextColors")) {
    const colors = {...current?.cookingTextColors, ...patch.cookingTextColors};
    preferences.cookingTextColors = Object.fromEntries(Object.entries(colors).filter(([, color]) => color !== null));
  }
  if (Object.hasOwn(preferences, "favouriteRecipes")) {
    const favourites = {...current?.favouriteRecipes, ...patch.favouriteRecipes};
    preferences.favouriteRecipes = Object.fromEntries(Object.entries(favourites).filter(([, selected]) => selected));
  }
  if (Buffer.byteLength(json(preferences)) > maximumPreferencesBytes) {
    throw failure(413, "preferencesTooLarge", "The account preferences are too large to save.");
  }
  return preferences;
}

async function transaction(pool, operation) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = await operation(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function lockCatalog(client) {
  const {rows: [row]} = await client.query("SELECT revision::text FROM cookbook_catalog WHERE singleton FOR UPDATE");
  if (!row) throw failure(503, "catalogUnavailable", "The published cookbook is temporarily unavailable.");
  return row.revision;
}

async function recipeWriteContext(queryable, actor, id, saveId = null) {
  const {rows: [result]} = await queryable.query(
    `SELECT r.*, vote.stars AS my_rating, member.subject AS contributor_subject,
            receipt.recipe_id, receipt.recipe_generation, receipt.operation, receipt.request_digest
     FROM (VALUES (1)) AS request(singleton)
     LEFT JOIN LATERAL (
       SELECT subject FROM cookbook_contributors WHERE $4 AND subject = $2 FOR SHARE
     ) member ON true
     LEFT JOIN cookbook_recipes r ON r.id = $1
     LEFT JOIN cookbook_ratings vote ON vote.recipe_id = r.id AND vote.voter_sub = $2
     LEFT JOIN cookbook_write_receipts receipt ON receipt.actor_sub = $2 AND receipt.save_id = $3`,
    [id, actor.sub, saveId ?? null, actor.role === "writer"]
  );
  const {contributor_subject, recipe_id, recipe_generation, operation, request_digest, ...row} = result;
  if (actor.role === "writer" && contributor_subject === null) {
    throw failure(403, "contributorRequired", "Ask a cookbook admin for contributor access.");
  }
  const receipt = recipe_id === null ? null : {recipe_id, recipe_generation, operation, request_digest};
  return {row: row.id === null ? null : row, receipt};
}

function validateSaveId(saveId) {
  if (saveId != null && !token(saveId)) throw failure(400, "invalidSaveId", "The recipe request ID is invalid.");
}

function validateReceipt(receipt, id, operation, requestDigest) {
  if (receipt.recipe_id !== id || receipt.operation !== operation ||
      (requestDigest !== undefined && receipt.request_digest !== requestDigest)) {
    throw failure(409, "saveIdConflict", "This request ID already belongs to a different recipe change.");
  }
}

function recipeRequestDigest(input, contentVersion) {
  return digest(json([input, contentVersion]));
}

function receivedRecipe(actor, row, receipt) {
  if (!row || row.creation_version !== receipt.recipe_generation) throw missingRecipe();
  requireOwner(actor, row);
  return viewRecipe(row, actor, row.my_rating);
}

const expiredReceipts = "DELETE FROM cookbook_write_receipts WHERE created_at < now() - interval '30 days'";

async function saveReceipt(client, actor, row, operation, saveId, requestDigest) {
  if (!saveId) return;
  await client.query(
    `WITH expired AS (${expiredReceipts})
     INSERT INTO cookbook_write_receipts
       (actor_sub, save_id, recipe_id, recipe_generation, operation, request_digest) VALUES ($1, $2, $3, $4, $5, $6)`,
    [actor.sub, saveId, row.id, row.creation_version, operation, requestDigest]
  );
}

function configuredAdmin(identity, {adminSubjects = [], adminEmails = []} = {}) {
  return adminSubjects.includes(identity.sub) ||
    (identity.authoritative === true && adminEmails.some(email => email.trim().toLowerCase() === identity.email.toLowerCase()));
}

function importRecipe(input) {
  if (!object(input)) throw invalidRecipe("Each imported recipe needs an ID and title.");
  const recipe = recipeContent(input.id, input, {importing: true});
  const votes = Object.entries(object(input.ratings) ? input.ratings : {}).filter(([sub, stars]) => subjectId(sub) && star(stars));
  const score = numeric(input.rating) && Number(input.rating) >= 0 && Number(input.rating) <= 5 ? Number(input.rating) : null;
  const rawAuthor = text(input.author) ? input.author.trim().toLowerCase() : null;
  const author = emailAddress(rawAuthor) ? rawAuthor : null;
  return {
    recipe,
    creator: subjectId(input.creatorSub) ? input.creatorSub : null,
    author,
    legacyAuthorFallback: author !== null && !Object.hasOwn(input, "creatorSub") && input.allowLegacyAuthor !== false,
    ownerSpecified: Object.hasOwn(input, "creatorSub") || Object.hasOwn(input, "author") || Object.hasOwn(input, "allowLegacyAuthor"),
    votesSpecified: object(input.ratings),
    votes,
    legacyRating: votes.length ? null : score,
    legacyCount: votes.length || score === null || !Number.isInteger(input.ratingCount) || input.ratingCount < 1 ||
      input.ratingCount > 2147483647 ? 0 : input.ratingCount
  };
}

export function createNeonStore(pool) {
  async function stLuciaCatalog(since = null) {
    // Sharing changes leave the family revision untouched. Compare visible IDs and
    // display versions, then fetch changed snapshots in the same SQL statement.
    const {rows: [row]} = await pool.query(
      `WITH visible AS MATERIALIZED (
         SELECT id, ${publicRecipeVersion} AS version FROM cookbook_recipes WHERE ${visibleToGuests}
       ), catalog AS (
         SELECT encode(sha256(convert_to(
           COALESCE(jsonb_agg(jsonb_build_array(id, version) ORDER BY id), '[]'::jsonb)::text,
           'UTF8')), 'hex') AS revision
         FROM visible
       )
       SELECT revision, CASE WHEN revision IS DISTINCT FROM $1 THEN
         (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY id), '[]'::jsonb)
          FROM (SELECT ${publicRecipeColumns} FROM cookbook_recipes JOIN visible USING (id)) r)
       END AS recipes FROM catalog`,
      [token(since) ? since : null]
    );
    if (row.recipes === null) return {revision:row.revision, unchanged:true};
    return {revision:row.revision, recipes:row.recipes.map(recipe => viewRecipe(recipe))};
  }

  async function getStLuciaAccess(actor) {
    requireAdmin(actor);
    const {rows: [row]} = await pool.query(
      `SELECT COALESCE(jsonb_agg(id ORDER BY id) FILTER (WHERE ${visibleToGuests}), '[]'::jsonb) AS "recipeIds",
              COALESCE(jsonb_agg(id ORDER BY id), '[]'::jsonb) AS "enabledRecipeIds"
       FROM cookbook_recipes WHERE st_lucia`
    );
    return row;
  }

  async function setStLuciaRecipe(actor, id, enabled) {
    requireAdmin(actor);
    if (!validId(id)) throw invalidRecipe("A recipe needs a valid ID.");
    if (!flag(enabled)) throw failure(400, "invalidGuestRecipeAccess", "Choose whether to share this recipe with St Lucia guests.");
    const {rows: [row]} = await pool.query(
      `UPDATE cookbook_recipes SET st_lucia = $2 WHERE id = $1
       RETURNING st_lucia AS enabled, (${visibleToGuests}) AS visible`,
      [id, enabled]
    );
    if (!row) throw missingRecipe();
    return row;
  }

  async function ghostRecipes(actor) {
    requireAdmin(actor);
    const {rows} = await pool.query(`${accountGhostQuery} ORDER BY lower(content->>'title'), id`, [actor.sub]);
    return {recipes:rows.map(row => viewRecipe(row, actor, row.my_rating))};
  }

  async function myGhostRecipes(actor) {
    requireActor(actor);
    const {rows} = await pool.query(`${accountGhostQuery}
      AND (creator_sub = $1 OR ($2 AND creator_sub IS NULL AND legacy_author_fallback AND author_email = $3))
      ORDER BY lower(content->>'title'), id`, [actor.sub, actor.authoritative === true, actor.email.toLowerCase()]);
    return {recipes:rows.map(row => viewRecipe(row, actor, row.my_rating))};
  }

  async function directGhostRecipe(id, actor = null) {
    if (!validId(id)) return null;
    if (actor) requireActor(actor);
    const {rows:[row]} = actor
      ? await pool.query(`${accountGhostQuery} AND r.id = $2`, [actor.sub, id])
      : await pool.query(`SELECT ${publicRecipeColumns} FROM cookbook_recipes
                         WHERE id = $1 AND content->>'ghosted' = 'true'`, [id]);
    return row ? viewRecipe(row, actor, row.my_rating) : null;
  }

  async function manifest(knownRevision = null, {includeRecipes = false} = {}) {
    const {rows: [row]} = await pool.query(
      `WITH catalog AS (
         SELECT revision::text, (revision::text IS NOT DISTINCT FROM $1) AS unchanged
         FROM cookbook_catalog WHERE singleton
       )
       SELECT revision, unchanged,
         CASE WHEN NOT unchanged THEN
           (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'version', ${publicRecipeVersion}) ORDER BY id),
                            '[]'::jsonb) FROM cookbook_recipes WHERE content->>'ghosted' IS DISTINCT FROM 'true') END AS entries,
         CASE WHEN $2 AND NOT unchanged THEN (
           WITH candidates AS MATERIALIZED (
             SELECT ${publicRecipeColumns} FROM cookbook_recipes WHERE content->>'ghosted' IS DISTINCT FROM 'true' LIMIT ($3::integer + 1)
           )
           SELECT CASE WHEN (SELECT count(*) FROM candidates) <= $3 THEN
             CASE WHEN (SELECT COALESCE(sum(octet_length(content::text)), 0) FROM candidates) <= $4::integer THEN
               (SELECT COALESCE(jsonb_agg(to_jsonb(candidates) ORDER BY id), '[]'::jsonb) FROM candidates)
             END
           END
         ) END AS recipes
       FROM catalog`,
      [version(knownRevision) ? knownRevision : null, includeRecipes, maximumBatchSize, maximumCatalogSnapshotBytes]
    );
    if (!row) throw failure(503, "catalogUnavailable", "The published cookbook is temporarily unavailable.");
    if (row.unchanged) return {revision: row.revision, unchanged: true};
    return {revision: row.revision, entries: row.entries,
      ...(row.recipes !== null && {recipes: row.recipes.map(recipe => viewRecipe(recipe))})};
  }

  async function batch({revision, ids}) {
    if (!version(revision) || !Array.isArray(ids) || ids.length > maximumBatchSize || !ids.every(validId)) {
      throw failure(400, "invalidCatalogBatch", "Request up to 250 recipe IDs from a published cookbook manifest.");
    }
    const requested = [...new Set(ids)];
    const {rows: [row]} = await pool.query(
      `SELECT c.revision::text,
           (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb)
            FROM (SELECT ${publicRecipeColumns}
                  FROM cookbook_recipes WHERE c.revision::text = $1 AND id = ANY($2::text[]) AND content->>'ghosted' IS DISTINCT FROM 'true') r) AS recipes
       FROM cookbook_catalog c WHERE c.singleton`,
      [revision, requested]
    );
    if (!row || row.revision !== revision || row.recipes.length !== requested.length) {
      throw failure(409, "catalogChanged", "The published cookbook changed. Load its manifest again.");
    }
    return {revision: row.revision, recipes: row.recipes.map(recipe => viewRecipe(recipe))};
  }

  async function changes(since) {
    if (!version(since) || BigInt(since) > maximumRevision) {
      throw failure(400, "invalidCatalogRevision", "Provide a published cookbook revision.");
    }
    const {rows: [row]} = await pool.query(
      `SELECT c.revision::text,
          CASE WHEN c.revision > $1 AND $1 >= c.delta_floor AND c.revision - $1 <= $2::integer THEN (
            WITH changed AS MATERIALIZED (
              SELECT id, content_version::text, ${publicRecipeVersion} AS catalog_version,
                     CASE WHEN content_version > $1 THEN content END AS content,
                     legacy_rating, legacy_rating_count, vote_sum, vote_count
              FROM cookbook_recipes WHERE ${recipeVersionSql} > $1 AND content->>'ghosted' IS DISTINCT FROM 'true' LIMIT ($3::integer + 1)
            ), deleted AS MATERIALIZED (
              SELECT id FROM cookbook_recipe_deletions d WHERE d.revision > $1 AND d.revision <= c.revision
                AND NOT EXISTS (SELECT 1 FROM cookbook_recipes r WHERE r.id = d.id)
              UNION
              SELECT id FROM cookbook_recipes WHERE ${recipeVersionSql} > $1 AND content->>'ghosted' = 'true'
              LIMIT ($3::integer + 1)
            )
            SELECT CASE WHEN (SELECT count(*) FROM changed) + (SELECT count(*) FROM deleted) <= $3
                        AND (SELECT COALESCE(sum(octet_length(content::text)), 0) FROM changed) <= $4::integer THEN
              jsonb_build_object(
                'recipes', (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb)
                            FROM changed r WHERE r.content IS NOT NULL),
                'ratings', (SELECT COALESCE(jsonb_agg((to_jsonb(r) - 'content') ORDER BY r.id), '[]'::jsonb)
                            FROM changed r WHERE r.content IS NULL),
                'removed', (SELECT COALESCE(jsonb_agg(id ORDER BY id), '[]'::jsonb) FROM deleted)
              ) END
          ) END AS delta
       FROM cookbook_catalog c WHERE c.singleton`,
      [since, catalogDeltaRevisions, maximumBatchSize, maximumCatalogSnapshotBytes]
    );
    if (!row) throw failure(503, "catalogUnavailable", "The published cookbook is temporarily unavailable.");
    const {revision, delta} = row;
    if (revision === since) return {revision, unchanged: true};
    if (delta === null) return {revision, reset: true};
    const result = {
      revision,
      recipes: delta.recipes.map(recipe => viewRecipe(recipe)),
      ratings: delta.ratings.map(recipe => ({id:recipe.id, version:recipe.catalog_version,
        contentVersion:recipe.content_version, ...ratingFields(recipe)})),
      removed: delta.removed
    };
    return Buffer.byteLength(json(result)) <= maximumCatalogSnapshotBytes ? result : {revision, reset: true};
  }

  async function accountSnapshot(actor, {includePreferences = false} = {}) {
    requireActor(actor);
    const {rows: [row]} = await pool.query(
      `SELECT c.revision::text AS "catalogRevision",
          (SELECT COALESCE(jsonb_agg(id ORDER BY id), '[]'::jsonb)
           FROM cookbook_recipes
           WHERE $3 = 'admin' OR creator_sub = $1 OR
             ($4 AND creator_sub IS NULL AND legacy_author_fallback AND author_email = $5)) AS "editableIds",
          (SELECT COALESCE(jsonb_object_agg(recipe_id, stars), '{}'::jsonb)
           FROM cookbook_ratings WHERE voter_sub = $1) AS ratings,
          CASE WHEN $3 = 'admin' THEN
            (SELECT COALESCE(jsonb_object_agg(id, author_email), '{}'::jsonb)
             FROM cookbook_recipes WHERE author_email IS NOT NULL) END AS authors,
          CASE WHEN $3 = 'admin' THEN
            (SELECT COALESCE(jsonb_object_agg(id, created_at), '{}'::jsonb)
             FROM cookbook_recipes WHERE created_at IS NOT NULL) END AS "createdAt",
          CASE WHEN $2::text IS NOT NULL THEN ${preferencesLookup} END AS preferences
       FROM cookbook_catalog c WHERE c.singleton`,
      [actor.sub, includePreferences ? digest(actor.sub) : null, actor.role, actor.authoritative === true, actor.email.toLowerCase()]
    );
    if (!row) throw failure(503, "catalogUnavailable", "The published cookbook is temporarily unavailable.");
    const {authors, createdAt, preferences, ...result} = row;
    return {overlay:{...result, drafts:[], ...(authors && {authors}), ...(createdAt && {createdAt})}, ...(includePreferences && {preferences:{preferences}})};
  }

  const overlay = async actor => (await accountSnapshot(actor)).overlay;
  const bootstrap = actor => accountSnapshot(actor, {includePreferences:true});

  async function assertRecipeWritable(actor, id, {contentVersion, creating = false, saveId, requestInput} = {}) {
    requireActor(actor);
    if (!validId(id) || requestInput?.id !== id || !text(requestInput.title) || !requestInput.title.trim()) {
      throw invalidRecipe("A recipe needs its original ID and a title.");
    }
    validateSaveId(saveId);
    const {row, receipt} = await recipeWriteContext(pool, actor, id, saveId);
    if (receipt) {
      const requestDigest = receipt.request_digest.startsWith("upload:")
        ? "upload:" + recipeRequestDigest(requestInput, contentVersion) : undefined;
      validateReceipt(receipt, id, creating ? "create" : "update", requestDigest);
      const recipe = receivedRecipe(actor, row, receipt);
      if (requestDigest) return {recipe};
    } else if (creating) {
      if (row) throw failure(409, "recipeAlreadyExists", "A recipe with this ID is already in the cookbook.");
    } else {
      if (!row) throw missingRecipe();
      requireOwner(actor, row);
      expectVersion(row, contentVersion);
    }
    if (!receipt) checkExperimentalStatus(actor, row, requestInput);
    return {requestDigest: saveId ? "upload:" + recipeRequestDigest(requestInput, contentVersion) : null};
  }

  async function writeRecipe(actor, id, input, {contentVersion = input?.contentVersion, saveId, requestDigest: uploadDigest} = {}, operation) {
    requireActor(actor);
    if (!validId(id)) throw invalidRecipe("A recipe needs a valid ID.");
    validateSaveId(saveId);
    const requestDigest = saveId ? uploadDigest ?? recipeRequestDigest(input, contentVersion) : null;
    return transaction(pool, async client => {
      // Take the catalog lock before reading recipe and receipt state from a fresh statement snapshot.
      await lockCatalog(client);
      const {row, receipt} = await recipeWriteContext(client, actor, id, saveId);
      if (receipt) {
        // Earlier functions recorded a digest of the recipe after photo normalization.
        const digestToCheck = uploadDigest && !receipt.request_digest.startsWith("upload:")
          ? recipeRequestDigest(input, contentVersion) : requestDigest;
        validateReceipt(receipt, id, operation, digestToCheck);
        return {recipe: receivedRecipe(actor, row, receipt)};
      }
      if (operation === "create") {
        if (row) throw failure(409, "recipeAlreadyExists", "A recipe with this ID is already in the cookbook.");
      } else {
        if (!row) throw missingRecipe();
        requireOwner(actor, row);
        expectVersion(row, contentVersion);
      }
      checkExperimentalStatus(actor, row, input);
      const content = operation === "ghost" ? limitRecipeSize({...row.content, ghosted:input.ghosted}) : recipeContent(id, input, {
        previous: row?.content, creating: operation === "create", mayMarkHuman: actor.role === "admin"
      });
      if (row && isDeepStrictEqual(row.content, content)) {
        await saveReceipt(client, actor, row, operation, saveId, requestDigest);
        return {recipe: viewRecipe(row, actor, row.my_rating)};
      }
      const {rows: [saved]} = await client.query(
        `WITH latest AS (
           UPDATE cookbook_catalog SET revision = revision + 1 WHERE singleton RETURNING revision
         ), saved AS (
           INSERT INTO cookbook_recipes (id, content, creation_version, content_version, creator_sub, author_email)
           SELECT $1, $2, revision, revision, $3, $4 FROM latest
           ON CONFLICT (id) DO UPDATE SET content = EXCLUDED.content, content_version = EXCLUDED.content_version
           RETURNING *
         )${saveId ? `, expired AS (${expiredReceipts}), recorded AS (
           INSERT INTO cookbook_write_receipts
             (actor_sub, save_id, recipe_id, recipe_generation, operation, request_digest)
           SELECT $3, $5, id, creation_version, $6, $7 FROM saved
         )` : ""} SELECT * FROM saved`,
        saveId ? [id, json(content), actor.sub, actor.email, saveId, operation, requestDigest]
          : [id, json(content), actor.sub, actor.email]
      );
      return {recipe: viewRecipe(saved, actor, row?.my_rating)};
    });
  }

  const createRecipe = (actor, input, options) => writeRecipe(actor, input?.id, input, options, "create");
  const updateRecipe = (actor, id, input, options) => writeRecipe(actor, id, input, options, "update");
  async function setRecipeGhosted(actor, id, ghosted, contentVersion) {
    requireAdmin(actor);
    if (!flag(ghosted)) throw invalidRecipe("Check the value for ghosted.");
    const {recipe} = await writeRecipe(actor, id, {ghosted}, {contentVersion}, "ghost");
    return recipe;
  }

  async function confirmSave(actor, id, saveId) {
    requireActor(actor);
    if (!validId(id)) throw invalidRecipe("A recipe needs a valid ID.");
    validateSaveId(saveId);
    if (!saveId) return {recipe: null};
    const {row, receipt} = await recipeWriteContext(pool, actor, id, saveId);
    if (!receipt || receipt.recipe_id !== id || receipt.operation === "remove") return {recipe: null};
    return {recipe: row?.creation_version === receipt.recipe_generation && mayModify(actor, row)
      ? viewRecipe(row, actor, row.my_rating) : null};
  }

  async function removeRecipe(actor, id, {contentVersion, saveId} = {}) {
    requireWriter(actor);
    if (!validId(id)) throw invalidRecipe("A recipe needs a valid ID.");
    validateSaveId(saveId);
    const requestDigest = saveId ? digest(json([contentVersion])) : null;
    return transaction(pool, async client => {
      await lockCatalog(client);
      const {row, receipt} = await recipeWriteContext(client, actor, id, saveId);
      if (receipt) {
        validateReceipt(receipt, id, "remove", requestDigest);
        if (row) return {recipe: viewRecipe(row, actor, row.my_rating), publishedChanged: false};
      } else {
        if (!row) throw missingRecipe();
        requireOwner(actor, row);
        expectVersion(row, contentVersion);
        await client.query(
          `WITH removed AS (
             DELETE FROM cookbook_recipes WHERE id = $1 RETURNING id, creation_version
           ), latest AS (
             UPDATE cookbook_catalog SET revision = revision + 1 FROM removed WHERE singleton
           )${saveId ? `, expired AS (${expiredReceipts}), recorded AS (
             INSERT INTO cookbook_write_receipts
               (actor_sub, save_id, recipe_id, recipe_generation, operation, request_digest)
             SELECT $2, $3, id, creation_version, 'remove', $4 FROM removed
           )` : ""} SELECT 1`,
          saveId ? [id, actor.sub, saveId, requestDigest] : [id]
        );
      }
      return {recipe: null, publishedChanged: true};
    });
  }

  async function rateRecipe(actor, id, rating) {
    requireWriter(actor);
    if (!validId(id)) throw invalidRecipe("A recipe needs a valid ID.");
    if (!star(rating)) throw invalidRecipe("Choose a whole number from 1 to 5 stars.");
    return transaction(pool, async client => {
      await lockCatalog(client);
      const {row} = await recipeWriteContext(client, actor, id);
      if (!row) throw missingRecipe();
      if (row.my_rating === rating) return {recipe: viewRecipe(row, actor, rating)};
      const {rows: [saved]} = await client.query(
        `WITH latest AS (
           UPDATE cookbook_catalog SET revision = revision + 1 WHERE singleton RETURNING revision
         ), vote AS (
           INSERT INTO cookbook_ratings (recipe_id, voter_sub, stars) VALUES ($1, $2, $3)
           ON CONFLICT (recipe_id, voter_sub) DO UPDATE SET stars = EXCLUDED.stars RETURNING recipe_id
         )
         UPDATE cookbook_recipes SET vote_count = vote_count + $4, vote_sum = vote_sum + $5, catalog_version = latest.revision
         FROM latest, vote WHERE id = vote.recipe_id RETURNING cookbook_recipes.*`,
        [id, actor.sub, rating, row.my_rating == null ? 1 : 0, rating - (row.my_rating ?? 0)]
      );
      return {recipe: viewRecipe(saved, actor, rating)};
    });
  }

  async function recordRecipeCook(actor, id) {
    requireActor(actor);
    if (!validId(id)) throw missingRecipe();
    const {rows:[recipe]} = await pool.query("SELECT id FROM cookbook_recipes WHERE id = $1", [id]);
    if (!recipe) throw missingRecipe();
    await pool.query(`INSERT INTO cookbook_recipe_cooks (recipe_id, subject) VALUES ($1, $2)
      ON CONFLICT (recipe_id, subject) DO NOTHING`, [id, actor.sub]);
    const {rows:[row]} = await pool.query(
      "SELECT count(*)::integer AS \"peopleCooked\" FROM cookbook_recipe_cooks WHERE recipe_id = $1", [id]);
    return row;
  }

  async function recipeCookCount(actor, id) {
    requireAdmin(actor);
    if (!validId(id)) throw missingRecipe();
    const {rows:[row]} = await pool.query(
      "SELECT count(*)::integer AS \"peopleCooked\" FROM cookbook_recipe_cooks WHERE recipe_id = $1", [id]);
    return row;
  }

  async function getPlanCalendar(actor) {
    requireActor(actor);
    const {rows:[row]} = await pool.query(
      "SELECT calendar_id FROM cookbook_plan_calendars WHERE subject = $1", [actor.sub]);
    return row?.calendar_id ?? null;
  }

  async function savePlanCalendar(actor, {calendarId, previousId}) {
    requireActor(actor);
    if (!text(calendarId) || calendarId.length > 512 || !/^[a-z0-9._-]+@group\.calendar\.google\.com$/i.test(calendarId) ||
        (previousId !== null && !text(previousId))) {
      throw failure(400, "invalidCalendar", "Expected a Google secondary calendar.");
    }
    // Another device may already have linked a calendar while Google was open.
    const {rows:[saved]} = await pool.query(
      `INSERT INTO cookbook_plan_calendars (subject, calendar_id) VALUES ($1, $2)
       ON CONFLICT (subject) DO UPDATE SET calendar_id = EXCLUDED.calendar_id
       WHERE cookbook_plan_calendars.calendar_id = $3 RETURNING calendar_id`,
      [actor.sub, calendarId, previousId]);
    return saved?.calendar_id ?? await getPlanCalendar(actor);
  }

  async function getPlanningState(actor, collection, slot) {
    requirePlanningSlot(actor, collection, slot);
    const {rows:[row]} = await pool.query(
      "SELECT version, state FROM cookbook_planning_state WHERE subject = $1 AND collection = $2 AND slot = $3",
      [actor.sub, collection, slot]);
    return row ?? {version:0, state:null};
  }

  async function savePlanningState(actor, collection, slot, {version, state}) {
    requirePlanningSlot(actor, collection, slot);
    if (!Number.isSafeInteger(version) || version < 0 || version > 2147483647) {
      throw failure(400, "invalidPlanningVersion", "Check the saved version.");
    }
    const next = validatedPlanningState(slot, state);
    const values = [actor.sub, collection, slot, json(next)];
    const {rows:[saved]} = version === 0
      ? await pool.query(
        `INSERT INTO cookbook_planning_state (subject, collection, slot, state) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING RETURNING version`, values)
      : await pool.query(
        `UPDATE cookbook_planning_state SET state = $4, version = version + 1
         WHERE subject = $1 AND collection = $2 AND slot = $3 AND version = $5 RETURNING version`,
        [...values, version]);
    if (saved) return saved;
    // A retry after a lost response may already have succeeded.
    const current = await getPlanningState(actor, collection, slot);
    if (isDeepStrictEqual(current.state, next)) return {version:current.version};
    throw failure(409, "planningConflict", "Another device has changed this list or planner.");
  }

  async function getPlans(actor, collection) {
    requireActor(actor);
    requirePlanCollection(collection);
    const {rows} = await pool.query(
      `SELECT id, version, plan FROM cookbook_meal_plans
       WHERE subject = $1 AND collection = $2 ORDER BY updated_at DESC, id`,
      [actor.sub, collection]
    );
    return {plans:rows.map(({id, version, plan}) => ({...plan, id, version}))};
  }

  async function savePlan(actor, collection, input) {
    requireActor(actor);
    requirePlanCollection(collection);
    const plan = validatedPlan(input);
    const {id, version} = input;
    const values = [actor.sub, collection, id, json(plan)];
    // A stale edit must never overwrite a plan saved on another device.
    const {rows:[saved]} = version === 0
      ? await pool.query(
        `INSERT INTO cookbook_meal_plans (subject, collection, id, plan) VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING RETURNING version`, values)
      : await pool.query(
        `UPDATE cookbook_meal_plans SET plan = $4, version = version + 1, updated_at = now()
         WHERE subject = $1 AND collection = $2 AND id = $3 AND version = $5 RETURNING version`,
        [...values, version]);
    if (saved) return {plan:{...plan, id, version:saved.version}};
    const {rows:[current]} = await pool.query(
      "SELECT version, plan FROM cookbook_meal_plans WHERE subject = $1 AND collection = $2 AND id = $3",
      values.slice(0, 3));
    if (current && isDeepStrictEqual(current.plan, plan)) return {plan:{...plan, id, version:current.version}};
    throw failure(409, "planConflict", "This plan changed on another device. Reload it or save your edits as a new plan.");
  }

  async function deletePlan(actor, collection, {id, version}) {
    requireActor(actor);
    requirePlanCollection(collection);
    if (!uuid(id) || !Number.isSafeInteger(version) || version < 1 || version > 2147483647) {
      throw failure(400, "invalidPlan", "Choose a saved plan.");
    }
    const {rows} = await pool.query(
      `WITH removed AS (
         DELETE FROM cookbook_meal_plans
         WHERE subject = $1 AND collection = $2 AND id = $3 AND version = $4
         RETURNING subject, collection, id
       ), checklist AS (
         DELETE FROM cookbook_planning_state s USING removed r
         WHERE s.subject = r.subject AND s.collection = r.collection AND s.slot = r.id::text
       )
       SELECT id FROM removed`, [actor.sub, collection, id, version]);
    if (!rows.length) throw failure(409, "planConflict", "This plan changed or was deleted. Reload before deleting it.");
    return {deleted:true};
  }

  async function getPreferences(actor) {
    requireActor(actor);
    const {rows: [row]} = await pool.query(
      `SELECT ${preferencesLookup} AS preferences`,
      [actor.sub, digest(actor.sub)]
    );
    return {preferences: row.preferences};
  }

  async function savePreferences(actor, {patch, initial}) {
    requireActor(actor);
    validatePreferences(patch, initial);
    return transaction(pool, async client => {
      const readPreferences = () => client.query(
        `SELECT account.preferences AS stored_preferences, COALESCE(account.preferences, legacy.preferences) AS preferences
         FROM cookbook_preferences account
         LEFT JOIN cookbook_legacy_preferences legacy ON legacy.subject_digest = $2
         WHERE account.subject = $1 FOR UPDATE OF account`,
        [actor.sub, digest(actor.sub)]
      );
      let {rows: [row]} = await readPreferences();
      if (!row) {
        await client.query("INSERT INTO cookbook_preferences (subject) VALUES ($1) ON CONFLICT DO NOTHING", [actor.sub]);
        ({rows: [row]} = await readPreferences());
      }
      const preferences = mergePreferences(row.preferences ?? initial ?? {}, patch);
      if (!isDeepStrictEqual(row.stored_preferences, preferences)) {
        await client.query("UPDATE cookbook_preferences SET preferences = $2 WHERE subject = $1", [actor.sub, json(preferences)]);
      }
      return {preferences};
    });
  }

  async function putAuthRecord(kind, key, value, expiresAt) {
    await pool.query(
      `WITH expired AS (DELETE FROM cookbook_auth_records WHERE expires_at <= now())
       INSERT INTO cookbook_auth_records (kind, token_digest, value, expires_at) VALUES ($1, $2, $3, $4)`,
      [kind, digest(key), json(value), new Date(expiresAt)]
    );
  }

  async function getAuthRecord(kind, key) {
    const {rows: [row]} = await pool.query(
      "SELECT value FROM cookbook_auth_records WHERE kind = $1 AND token_digest = $2 AND expires_at > now()",
      [kind, digest(key)]
    );
    return row?.value ?? null;
  }

  async function getSessionIdentity(key) {
    const {rows: [row]} = await pool.query(
      `SELECT records.value->'identity' AS identity, (member.subject IS NOT NULL) AS "isContributor"
       FROM cookbook_auth_records records
       LEFT JOIN cookbook_contributors member ON member.subject = records.value->'identity'->>'sub'
       WHERE records.kind = 'session' AND records.token_digest = $1 AND records.expires_at > now()`,
      [digest(key)]
    );
    return row ?? null;
  }

  async function consumeAuthRecord(kind, key) {
    const {rows: [row]} = await pool.query(
      "DELETE FROM cookbook_auth_records WHERE kind = $1 AND token_digest = $2 AND expires_at > now() RETURNING value",
      [kind, digest(key)]
    );
    return row?.value ?? null;
  }

  async function deleteAuthRecord(kind, key) {
    await pool.query("DELETE FROM cookbook_auth_records WHERE kind = $1 AND token_digest = $2", [kind, digest(key)]);
  }

  async function isContributor(subject) {
    const {rowCount} = await pool.query("SELECT 1 FROM cookbook_contributors WHERE subject = $1", [subject]);
    return rowCount > 0;
  }

  async function listContributors(actor, admins = {}) {
    requireAdmin(actor, "contributorRosterAdminRequired");
    const {rows: accounts} = await pool.query(
      `SELECT subject AS sub, cookbook_contributor_id(subject) AS id,
         COALESCE(account.email, member.email) AS email,
         COALESCE(account.authoritative, member.authoritative) AS authoritative,
         account.signed_in_at, member.email AS member_email, member.joined_at
       FROM cookbook_signed_in_accounts account FULL JOIN cookbook_contributors member USING (subject)`
    );
    const adminEmails = new Set([actor.email, ...(admins.adminEmails ?? [])].map(email => email.trim().toLowerCase()));
    const contributors = [];
    const signInHistory = [];
    for (const account of accounts) {
      const {sub, id, email, signed_in_at, member_email, joined_at} = account;
      if (!subjectId(sub) || !emailAddress(email)) continue;
      const admin = sub === actor.sub || configuredAdmin(account, admins);
      const role = admin ? "admin" : joined_at ? "writer" : "reader";
      const rosterEmail = member_email ?? email;
      if (admin) {
        adminEmails.delete(email.toLowerCase());
        adminEmails.delete(rosterEmail.toLowerCase());
      }
      if (role !== "reader") {
        contributors.push({id, email:rosterEmail, role, ...(joined_at && {joinedAt: new Date(joined_at).getTime()})});
      }
      if (signed_in_at) signInHistory.push({id, email, role, signedInAt: new Date(signed_in_at).getTime()});
    }
    for (const email of adminEmails) contributors.push({email, role: "admin"});
    contributors.sort((left, right) => left.email.localeCompare(right.email));
    signInHistory.sort((left, right) => right.signedInAt - left.signedInAt || left.email.localeCompare(right.email));
    return {contributors, signInHistory};
  }

  async function setContributor(actor, id, enabled, admins = {}) {
    requireAdmin(actor);
    const missing = () => enabled
      ? failure(404, "signedInAccountMissing", "This account is no longer available. Refresh the list.")
      : failure(404, "contributorMissing", "This contributor is no longer available.");
    if (!token(id)) throw missing();
    return transaction(pool, async client => {
      await client.query("LOCK TABLE cookbook_contributors IN SHARE ROW EXCLUSIVE MODE");
      const {rows: members} = await client.query(
        "SELECT subject AS sub, email, authoritative, cookbook_contributor_id(subject) AS id FROM cookbook_contributors"
      );
      const member = members.find(entry => entry.id === id);
      if (enabled && member) return {added: true};
      if (!enabled && !member) throw missing();
      const {rows: [account]} = await client.query(
        "SELECT subject AS sub, email, authoritative FROM cookbook_signed_in_accounts WHERE cookbook_contributor_id(subject) = $1",
        [id]
      );
      if (!enabled) {
        if (member.sub === actor.sub || configuredAdmin(account ?? member, admins)) {
          throw failure(403, "configuredCookbookAdmin", "Manage configured cookbook admins in the backend.");
        }
        await client.query("DELETE FROM cookbook_contributors WHERE subject = $1", [member.sub]);
        return {removed: true};
      }
      if (!subjectId(account?.sub) || !emailAddress(account.email) ||
          account.sub === actor.sub || configuredAdmin(account, admins)) throw missing();
      if (members.some(({email}) => email.toLowerCase() === account.email.toLowerCase())) {
        throw failure(409, "contributorExists", "This email already belongs to a contributor.");
      }
      if (members.length >= maximumContributors) throw failure(409, "contributorCapacity", "The cookbook is at its contributor limit.");
      await client.query("INSERT INTO cookbook_contributors (subject, email, authoritative) VALUES ($1, $2, $3)",
        [account.sub, account.email, account.authoritative]);
      return {added: true};
    });
  }

  async function recordVisitor(id) {
    if (!uuid(id)) {
      throw failure(400, "invalidVisitor", "The visitor identifier is invalid.");
    }
    await pool.query("INSERT INTO cookbook_visitors (id) VALUES ($1) ON CONFLICT (id) DO UPDATE SET last_visited = now()", [id]);
    return {recorded: true};
  }

  async function visitorStats(actor) {
    requireAdmin(actor);
    const {rows: [counts]} = await pool.query(
      `SELECT (SELECT count(*)::integer FROM cookbook_visitors) AS "visitorCount",
         (SELECT count(*)::integer FROM cookbook_signed_in_accounts) AS "googleAccountCount",
         (SELECT count(DISTINCT COALESCE(creator_sub, author_email))::integer
          FROM cookbook_recipes WHERE creator_sub IS NOT NULL OR author_email IS NOT NULL) AS "recipeAuthorCount"`
    );
    return counts;
  }

  async function databaseUsage(actor) {
    requireAdmin(actor);
    try {
      const {rows: [row]} = await pool.query("SELECT sum(pg_database_size(datname))::text AS bytes FROM pg_database");
      return {databaseBytes: Number(row.bytes)};
    } catch (error) {
      if (error.code !== "42501") throw error;
      const {rows: [row]} = await pool.query("SELECT pg_database_size(current_database())::text AS bytes");
      return {databaseBytes: Number(row.bytes), databaseScope: "database"};
    }
  }

  async function importCatalog({recipes, contributors = [], preferences = [],
    legacyPreferences = [], visitors = [], pendingDrafts = []}, {replace = false, dryRun = false} = {}) {
    if (![recipes, contributors, preferences, legacyPreferences, visitors, pendingDrafts].every(Array.isArray)) {
      throw failure(400, "invalidImport", "The import contains an invalid data list.");
    }
    if (pendingDrafts.length) {
      throw failure(409, "pendingDraftImportRequired", "Resolve unpublished drafts on the source cookbook before switching storage.");
    }
    const entries = recipes.map(importRecipe);
    const ids = entries.map(({recipe}) => recipe.id);
    if (new Set(ids).size !== ids.length) throw failure(400, "duplicateRecipeId", "The import has duplicate recipe IDs.");
    for (const contributor of contributors) {
      if (!subjectId(contributor?.sub) || !emailAddress(contributor.email)) {
        throw failure(400, "invalidImportContributor", "Each contributor needs a Google subject and email.");
      }
    }
    if (new Set(contributors.map(({sub}) => sub)).size !== contributors.length ||
        new Set(contributors.map(({email}) => email.toLowerCase())).size !== contributors.length) {
      throw failure(400, "duplicateImportContributor", "The import contains a duplicate contributor account or email.");
    }
    const accountPreferences = preferences.map(entry => {
      if (!subjectId(entry?.sub)) throw failure(400, "invalidImportPreferences", "Saved preferences need a Google subject.");
      validatePreferences(entry.preferences);
      return {sub: entry.sub, preferences: mergePreferences({}, entry.preferences)};
    });
    if (new Set(accountPreferences.map(({sub}) => sub)).size !== accountPreferences.length) {
      throw failure(400, "duplicateImportPreferences", "The import contains duplicate account preference files.");
    }
    const digestPreferences = legacyPreferences.map(entry => {
      if (typeof entry?.subjectDigest !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(entry.subjectDigest)) {
        throw failure(400, "invalidImportPreferences", "Saved preferences need a valid account digest.");
      }
      validatePreferences(entry.preferences);
      return {subjectDigest: entry.subjectDigest, preferences: mergePreferences({}, entry.preferences)};
    });
    if (new Set(digestPreferences.map(entry => entry.subjectDigest)).size !== digestPreferences.length) {
      throw failure(400, "duplicateImportPreferences", "The import contains duplicate account preference files.");
    }
    if (!visitors.every(uuid)) throw failure(400, "invalidImportVisitors", "The import contains an invalid visitor ID.");
    const visitorIds = [...new Set(visitors.map(id => id.toLowerCase()))];
    const counts = {recipes: entries.length, contributors: contributors.length, preferences: accountPreferences.length,
      legacyPreferences: digestPreferences.length, visitors: visitorIds.length};
    if (dryRun) return {...counts, dryRun: true};
    return transaction(pool, async client => {
      const currentRevision = await lockCatalog(client);
      const {rows: saved} = await client.query("SELECT id FROM cookbook_recipes WHERE id = ANY($1::text[])", [ids]);
      const existing = new Set(saved.map(({id}) => id));
      const selected = entries.filter(({recipe}) => replace || !existing.has(recipe.id));
      let revision = currentRevision;
      if (selected.length) {
        const {rows: [catalog]} = await client.query(
          "UPDATE cookbook_catalog SET revision = revision + 1 WHERE singleton RETURNING revision::text"
        );
        revision = catalog.revision;
      }
      for (const entry of selected) {
        const {recipe, creator, author, ownerSpecified, legacyAuthorFallback, votesSpecified, votes, legacyRating, legacyCount} = entry;
        const voteSum = votes.reduce((sum, [, stars]) => sum + stars, 0);
        await client.query(
          `INSERT INTO cookbook_recipes
             (id, content, creation_version, content_version, creator_sub, author_email, legacy_author_fallback,
              vote_count, vote_sum, legacy_rating, legacy_rating_count)
           VALUES ($1, $2, $3, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (id) DO UPDATE SET content = EXCLUDED.content, content_version = EXCLUDED.content_version,
             creator_sub = CASE WHEN $11 THEN EXCLUDED.creator_sub ELSE cookbook_recipes.creator_sub END,
             author_email = CASE WHEN $11 THEN EXCLUDED.author_email ELSE cookbook_recipes.author_email END,
             legacy_author_fallback = CASE WHEN $11 THEN EXCLUDED.legacy_author_fallback ELSE cookbook_recipes.legacy_author_fallback END,
             vote_count = CASE WHEN $12 THEN EXCLUDED.vote_count ELSE cookbook_recipes.vote_count END,
             vote_sum = CASE WHEN $12 THEN EXCLUDED.vote_sum ELSE cookbook_recipes.vote_sum END,
             legacy_rating = CASE WHEN $12 OR cookbook_recipes.vote_count = 0
               THEN EXCLUDED.legacy_rating ELSE cookbook_recipes.legacy_rating END,
             legacy_rating_count = CASE WHEN $12 OR cookbook_recipes.vote_count = 0
               THEN EXCLUDED.legacy_rating_count ELSE cookbook_recipes.legacy_rating_count END`,
          [recipe.id, json(recipe), revision, creator, author, legacyAuthorFallback, votes.length, voteSum,
            legacyRating, legacyCount, ownerSpecified, votesSpecified]
        );
        if (votesSpecified) await client.query("DELETE FROM cookbook_ratings WHERE recipe_id = $1", [recipe.id]);
        if (votes.length) {
          await client.query(
            `INSERT INTO cookbook_ratings (recipe_id, voter_sub, stars)
             SELECT $1, voter, stars FROM unnest($2::text[], $3::smallint[]) AS vote(voter, stars)`,
            [recipe.id, votes.map(([voter]) => voter), votes.map(([, stars]) => stars)]
          );
        }
      }
      const contributorConflict = replace
        ? `UPDATE SET email = EXCLUDED.email, authoritative = EXCLUDED.authoritative,
                      joined_at = COALESCE($4, cookbook_contributors.joined_at)`
        : "NOTHING";
      for (const {sub, email, authoritative, joinedAt} of contributors) {
        await client.query(
          `INSERT INTO cookbook_contributors (subject, email, authoritative, joined_at)
           VALUES ($1, $2, $3, COALESCE($4, now())) ON CONFLICT (subject) DO ${contributorConflict}`,
          [sub, email.toLowerCase(), authoritative === true, Number.isFinite(joinedAt) ? new Date(joinedAt) : null]
        );
      }
      for (const {sub, preferences} of accountPreferences) {
        await client.query(
          "INSERT INTO cookbook_preferences (subject, preferences) VALUES ($1, $2) ON CONFLICT DO NOTHING",
          [sub, json(preferences)]
        );
      }
      for (const {subjectDigest, preferences} of digestPreferences) {
        await client.query(
          `INSERT INTO cookbook_legacy_preferences (subject_digest, preferences) VALUES ($1, $2)
           ON CONFLICT (subject_digest) DO ${replace ? "UPDATE SET preferences = EXCLUDED.preferences" : "NOTHING"}`,
          [subjectDigest, json(preferences)]
        );
      }
      if (visitorIds.length) {
        await client.query(
          "INSERT INTO cookbook_visitors (id) SELECT id FROM unnest($1::uuid[]) AS entries(id) ON CONFLICT DO NOTHING",
          [visitorIds]
        );
      }
      const inserted = selected.filter(({recipe}) => !existing.has(recipe.id)).length;
      return {...counts, revision, inserted, updated: selected.length - inserted, dryRun: false};
    });
  }

  return {
    manifest, batch, changes, overlay, bootstrap, getPreferences, savePreferences, getPlans, savePlan, deletePlan,
    getPlanningState, savePlanningState,
    getPlanCalendar, savePlanCalendar,
    stLuciaCatalog, getStLuciaAccess, setStLuciaRecipe, ghostRecipes, myGhostRecipes, directGhostRecipe, setRecipeGhosted,
    assertRecipeWritable, createRecipe, updateRecipe, removeRecipe, confirmSave, rateRecipe,
    recordRecipeCook, recipeCookCount,
    putAuthRecord, getAuthRecord, getSessionIdentity, consumeAuthRecord, deleteAuthRecord, isContributor, listContributors, setContributor,
    recordVisitor, visitorStats, databaseUsage, importCatalog
  };
}
