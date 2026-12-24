import {createHash, randomBytes} from "node:crypto";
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
const stLuciaRecipeIds = `(SELECT COALESCE(jsonb_agg(id ORDER BY id), '[]'::jsonb) FROM cookbook_recipes WHERE st_lucia)`;
const stLuciaKeyPattern = /^[A-Za-z0-9_-]{43}$/;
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
const memberId = subject => digest("cookbook-contributor:" + subject);
const defaultSettings = CookbookSettings.defaults();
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

function mayModify(actor, row) {
  if (actor?.role === "admin") return true;
  if (actor?.role !== "writer") return false;
  if (row.creator_sub !== null) return row.creator_sub === actor.sub;
  return row.legacy_author_fallback === true && actor.authoritative === true &&
    row.author_email === actor.email.toLowerCase();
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

function normalizeSettings(input) {
  try {
    const {schema_version, meatTypeColors} = CookbookSettings.normalize(input);
    return {schema_version, meatTypeColors};
  } catch (error) {
    throw failure(400, "invalidCookbookSettings", error.message);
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
  const fields = {
    ...pickFields(input, ["category", "cuisine", "origin", "meat_type", "imageEmoji", "advance_prep_note"], text),
    ...pickFields(input, ["schema_version", "cook_time", "servings", "pot_count"], numeric),
    ...pickFields(input, ["advance_prep", "cook_time_excludes_advance_wait", "spicy", "human", "experimental"], flag),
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
  if (Buffer.byteLength(json(normalized)) > maximumRecipeBytes) {
    throw failure(413, "recipeTooLarge", "This recipe is too large to save.");
  }
  return normalized;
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
    ...(actor?.role === "admin" && row.author_email && {author: row.author_email}),
    ...(star(myRating) && {myRating})
  };
}

const percent = (value, limit) => value === null || (Number.isInteger(value) && value >= 0 && value <= limit);
const preferenceFields = {
  theme: value => ["system", "light", "dark"].includes(value),
  backgroundFile: value => [null, "", "default.png", "easter.png", "christmas.png"].includes(value),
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

function validatePreferences(input) {
  if (!object(input) || !Object.entries(input).every(([key, value]) => Object.hasOwn(preferenceFields, key) && preferenceFields[key](value))) {
    throw failure(400, "invalidPreferences", "The account preferences have invalid values.");
  }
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

async function catalogRow(queryable, lock = false) {
  const {rows: [row]} = await queryable.query(lock
    ? "SELECT revision::text, settings FROM cookbook_catalog WHERE singleton FOR UPDATE"
    : "SELECT revision::text, settings FROM cookbook_catalog WHERE singleton");
  if (!row) throw failure(503, "catalogUnavailable", "The published cookbook is temporarily unavailable.");
  return {...row, settings: normalizeSettings(row.settings)};
}

async function advanceCatalog(client, settings) {
  const {rows: [row]} = settings === undefined
    ? await client.query("UPDATE cookbook_catalog SET revision = revision + 1 WHERE singleton RETURNING revision::text")
    : await client.query("UPDATE cookbook_catalog SET revision = revision + 1, settings = $1 WHERE singleton RETURNING revision::text",
      [json(settings)]);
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
    [id, actor.sub, saveId ?? null, actor.role !== "admin"]
  );
  const {contributor_subject, recipe_id, recipe_generation, operation, request_digest, ...row} = result;
  if (actor.role !== "admin" && contributor_subject === null) {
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
    (identity.authoritative === true && adminEmails.some(email => email.toLowerCase() === identity.email.toLowerCase()));
}

async function activeReaders(queryable) {
  const {rows} = await queryable.query(
    `SELECT DISTINCT ON (value->'identity'->>'sub') value
     FROM cookbook_auth_records
     WHERE kind = 'session' AND expires_at > now() AND value->'identity' ? 'sub'
     ORDER BY value->'identity'->>'sub', (value->>'signedInAt')::bigint DESC`
  );
  return rows.map(({value}) => value).filter(({identity}) => subjectId(identity?.sub) && emailAddress(identity.email));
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
  async function stLuciaCatalog(inviteKey) {
    const invalidInvite = () => failure(401, "guestInviteInvalid", "This St Lucia link is no longer valid. Ask your host for the current link.");
    if (typeof inviteKey !== "string" || !stLuciaKeyPattern.test(inviteKey)) throw invalidInvite();
    const {rows: [row]} = await pool.query(
      `SELECT c.settings,
          (SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb)
           FROM (SELECT ${publicRecipeColumns} FROM cookbook_recipes WHERE st_lucia) r) AS recipes
       FROM cookbook_st_lucia i CROSS JOIN cookbook_catalog c
       WHERE i.singleton AND c.singleton AND i.invite_key = $1`,
      [inviteKey]
    );
    if (!row) throw invalidInvite();
    return {recipes:row.recipes.map(recipe => viewRecipe(recipe)), settings:normalizeSettings(row.settings)};
  }

  async function getStLuciaAccess(actor) {
    requireAdmin(actor);
    const {rows: [row]} = await pool.query(
      `SELECT invite_key AS "inviteKey", ${stLuciaRecipeIds} AS "recipeIds" FROM cookbook_st_lucia WHERE singleton`
    );
    return row;
  }

  async function updateStLuciaInvite(actor, action) {
    requireAdmin(actor);
    if (action !== "rotate" && action !== "revoke") {
      throw failure(400, "invalidGuestInviteAction", "Choose whether to replace or revoke the St Lucia link.");
    }
    const inviteKey = action === "rotate" ? randomBytes(32).toString("base64url") : null;
    const {rows: [row]} = await pool.query(
      `UPDATE cookbook_st_lucia SET invite_key = $1 WHERE singleton
       RETURNING invite_key AS "inviteKey", ${stLuciaRecipeIds} AS "recipeIds"`,
      [inviteKey]
    );
    return row;
  }

  async function setStLuciaRecipe(actor, id, enabled) {
    requireAdmin(actor);
    if (!validId(id)) throw invalidRecipe("A recipe needs a valid ID.");
    if (!flag(enabled)) throw failure(400, "invalidGuestRecipeAccess", "Choose whether to share this recipe with St Lucia guests.");
    const {rows: [row]} = await pool.query(
      "UPDATE cookbook_recipes SET st_lucia = $2 WHERE id = $1 RETURNING st_lucia AS enabled",
      [id, enabled]
    );
    if (!row) throw missingRecipe();
    return row;
  }

  async function manifest(knownRevision = null, {includeRecipes = false} = {}) {
    const {rows: [row]} = await pool.query(
      `WITH catalog AS (
         SELECT revision::text, settings, (revision::text IS NOT DISTINCT FROM $1) AS unchanged
         FROM cookbook_catalog WHERE singleton
       )
       SELECT revision, unchanged, CASE WHEN NOT unchanged THEN settings END AS settings,
         CASE WHEN NOT unchanged THEN
           (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'version', ${publicRecipeVersion}) ORDER BY id),
                            '[]'::jsonb) FROM cookbook_recipes) END AS entries,
         CASE WHEN $2 AND NOT unchanged THEN (
           WITH candidates AS MATERIALIZED (
             SELECT ${publicRecipeColumns} FROM cookbook_recipes LIMIT ($3::integer + 1)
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
    return {revision: row.revision, settings: normalizeSettings(row.settings), entries: row.entries,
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
                  FROM cookbook_recipes WHERE c.revision::text = $1 AND id = ANY($2::text[])) r) AS recipes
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
          CASE WHEN c.settings_version > $1 THEN c.settings END AS settings,
          CASE WHEN c.revision > $1 AND $1 >= c.delta_floor AND c.revision - $1 <= $2::integer THEN (
            WITH changed AS MATERIALIZED (
              SELECT id, content_version::text, ${publicRecipeVersion} AS catalog_version,
                     CASE WHEN content_version > $1 THEN content END AS content,
                     legacy_rating, legacy_rating_count, vote_sum, vote_count
              FROM cookbook_recipes WHERE ${recipeVersionSql} > $1 LIMIT ($3::integer + 1)
            ), deleted AS MATERIALIZED (
              SELECT id FROM cookbook_recipe_deletions d WHERE d.revision > $1 AND d.revision <= c.revision
                AND NOT EXISTS (SELECT 1 FROM cookbook_recipes r WHERE r.id = d.id)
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
    const {revision, delta, settings} = row;
    if (revision === since) return {revision, unchanged: true};
    if (delta === null) return {revision, reset: true};
    const result = {
      revision,
      recipes: delta.recipes.map(recipe => viewRecipe(recipe)),
      ratings: delta.ratings.map(recipe => ({id:recipe.id, version:recipe.catalog_version,
        contentVersion:recipe.content_version, ...ratingFields(recipe)})),
      removed: delta.removed,
      ...(settings && {settings: normalizeSettings(settings)})
    };
    return Buffer.byteLength(json(result)) <= maximumCatalogSnapshotBytes ? result : {revision, reset: true};
  }

  async function accountSnapshot(actor, {includePreferences = false} = {}) {
    requireActor(actor);
    const {rows: [row]} = await pool.query(
      `SELECT c.revision::text AS "catalogRevision",
          CASE WHEN $3 = 'reader' THEN '[]'::jsonb ELSE
            (SELECT COALESCE(jsonb_agg(id ORDER BY id), '[]'::jsonb)
             FROM cookbook_recipes
             WHERE $3 = 'admin' OR creator_sub = $1 OR
               ($4 AND creator_sub IS NULL AND legacy_author_fallback AND author_email = $5)) END AS "editableIds",
          (SELECT COALESCE(jsonb_object_agg(recipe_id, stars), '{}'::jsonb)
           FROM cookbook_ratings WHERE voter_sub = $1) AS ratings,
          CASE WHEN $3 = 'admin' THEN
            (SELECT COALESCE(jsonb_object_agg(id, author_email), '{}'::jsonb)
             FROM cookbook_recipes WHERE author_email IS NOT NULL) END AS authors,
          CASE WHEN $2::text IS NOT NULL THEN ${preferencesLookup} END AS preferences
       FROM cookbook_catalog c WHERE c.singleton`,
      [actor.sub, includePreferences ? digest(actor.sub) : null, actor.role, actor.authoritative === true, actor.email.toLowerCase()]
    );
    if (!row) throw failure(503, "catalogUnavailable", "The published cookbook is temporarily unavailable.");
    const {authors, preferences, ...result} = row;
    return {overlay:{...result, drafts:[], ...(authors && {authors})}, ...(includePreferences && {preferences:{preferences}})};
  }

  const overlay = async actor => (await accountSnapshot(actor)).overlay;
  const bootstrap = actor => accountSnapshot(actor, {includePreferences:true});

  async function assertRecipeWritable(actor, id, {contentVersion, creating = false, saveId, requestInput} = {}) {
    requireWriter(actor);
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
    requireWriter(actor);
    if (!validId(id)) throw invalidRecipe("A recipe needs a valid ID.");
    validateSaveId(saveId);
    const requestDigest = saveId ? uploadDigest ?? recipeRequestDigest(input, contentVersion) : null;
    return transaction(pool, async client => {
      // Take the catalog lock before reading recipe and receipt state from a fresh statement snapshot.
      await catalogRow(client, true);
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
      const content = recipeContent(id, input, {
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

  async function confirmSave(actor, id, saveId) {
    requireWriter(actor);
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
      await catalogRow(client, true);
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
      await catalogRow(client, true);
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

  async function getSettings() {
    return (await catalogRow(pool)).settings;
  }

  async function saveSettings(actor, {draft, baseline}) {
    requireAdmin(actor);
    const next = normalizeSettings(draft);
    const before = normalizeSettings(baseline);
    return transaction(pool, async client => {
      const current = (await catalogRow(client, true)).settings;
      if (isDeepStrictEqual(current, next)) return current;
      if (!isDeepStrictEqual(current, before)) {
        throw failure(409, "cookbookSettingsConflict", "The cookbook settings changed. Reload them before saving.");
      }
      await advanceCatalog(client, next);
      return next;
    });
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
    validatePreferences(patch);
    if (initial !== undefined) validatePreferences(initial);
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
    const [{rows: members}, readers] = await Promise.all([
      pool.query("SELECT subject, email, authoritative, joined_at FROM cookbook_contributors"),
      activeReaders(pool)
    ]);
    const adminEmails = new Set([actor.email, ...(admins.adminEmails ?? [])]);
    const contributors = members.map(({subject, email, authoritative, joined_at}) => {
      const role = configuredAdmin({sub: subject, email, authoritative}, admins) || subject === actor.sub ? "admin" : "writer";
      if (role === "admin") adminEmails.delete(email);
      return {id: memberId(subject), email, joinedAt: new Date(joined_at).getTime(), role};
    });
    for (const email of adminEmails) contributors.push({email, role: "admin"});
    contributors.sort((left, right) => left.email.localeCompare(right.email));
    const memberSubjects = new Set(members.map(({subject}) => subject));
    const signedInReaders = readers
      .filter(({identity}) => identity.sub !== actor.sub && !memberSubjects.has(identity.sub) && !configuredAdmin(identity, admins))
      .map(({identity, signedInAt}) => ({id: memberId(identity.sub), email: identity.email, signedInAt}))
      .sort((left, right) => right.signedInAt - left.signedInAt || left.email.localeCompare(right.email));
    return {contributors, signedInReaders};
  }

  async function setContributor(actor, id, enabled, admins = {}) {
    requireAdmin(actor);
    const missing = () => enabled
      ? failure(404, "signedInReaderMissing", "This signed-in reader is no longer available. Refresh the list.")
      : failure(404, "contributorMissing", "This contributor is no longer available.");
    if (!token(id)) throw missing();
    return transaction(pool, async client => {
      await client.query("LOCK TABLE cookbook_contributors IN SHARE ROW EXCLUSIVE MODE");
      const {rows: members} = await client.query("SELECT subject, email, authoritative FROM cookbook_contributors");
      const member = members.find(({subject}) => memberId(subject) === id);
      if (!enabled) {
        if (!member) throw missing();
        if (member.subject === actor.sub || configuredAdmin({...member, sub: member.subject}, admins)) {
          throw failure(403, "configuredCookbookAdmin", "Manage configured cookbook admins in the backend.");
        }
        await client.query("DELETE FROM cookbook_contributors WHERE subject = $1", [member.subject]);
        return {removed: true};
      }
      if (member) return {added: true};
      const candidate = (await activeReaders(client)).find(({identity}) => memberId(identity.sub) === id)?.identity;
      if (!candidate || candidate.sub === actor.sub || configuredAdmin(candidate, admins)) throw missing();
      if (members.some(({email}) => email.toLowerCase() === candidate.email.toLowerCase())) {
        throw failure(409, "contributorExists", "This email already belongs to a contributor.");
      }
      if (members.length >= maximumContributors) throw failure(409, "contributorCapacity", "The cookbook is at its contributor limit.");
      await client.query("INSERT INTO cookbook_contributors (subject, email, authoritative) VALUES ($1, $2, $3)",
        [candidate.sub, candidate.email, candidate.authoritative === true]);
      return {added: true};
    });
  }

  async function recordVisitor(id) {
    if (!uuid(id)) {
      throw failure(400, "invalidVisitor", "The visitor identifier is invalid.");
    }
    await pool.query("INSERT INTO cookbook_visitors (id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
    return {recorded: true};
  }

  async function visitorStats(actor) {
    requireAdmin(actor);
    const {rows: [row]} = await pool.query("SELECT count(*)::text AS count FROM cookbook_visitors");
    return {uniqueVisitors: Number(row.count)};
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

  async function importCatalog({recipes, settings, contributors = [], preferences = [],
    legacyPreferences = [], visitors = [], pendingDrafts = []}, {replace = false, dryRun = false} = {}) {
    if (![recipes, contributors, preferences, legacyPreferences, visitors, pendingDrafts].every(Array.isArray)) {
      throw failure(400, "invalidImport", "The import contains an invalid data list.");
    }
    if (pendingDrafts.length) {
      throw failure(409, "pendingDraftImportRequired", "Resolve unpublished drafts on the source cookbook before switching storage.");
    }
    const importedSettings = settings === undefined ? defaultSettings : normalizeSettings(settings);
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
      const current = await catalogRow(client, true);
      const {rows: saved} = await client.query("SELECT id FROM cookbook_recipes WHERE id = ANY($1::text[])", [ids]);
      const existing = new Set(saved.map(({id}) => id));
      const selected = entries.filter(({recipe}) => replace || !existing.has(recipe.id));
      const nextSettings = settings !== undefined && (replace || current.revision === "1") ? importedSettings : current.settings;
      const catalogChanged = selected.length || !isDeepStrictEqual(current.settings, nextSettings);
      const revision = catalogChanged ? await advanceCatalog(client, nextSettings) : current.revision;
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
    manifest, batch, changes, overlay, bootstrap, getSettings, saveSettings, getPreferences, savePreferences,
    stLuciaCatalog, getStLuciaAccess, updateStLuciaInvite, setStLuciaRecipe,
    assertRecipeWritable, createRecipe, updateRecipe, removeRecipe, confirmSave, rateRecipe,
    putAuthRecord, getAuthRecord, getSessionIdentity, consumeAuthRecord, deleteAuthRecord, isContributor, listContributors, setContributor,
    recordVisitor, visitorStats, databaseUsage, importCatalog
  };
}
