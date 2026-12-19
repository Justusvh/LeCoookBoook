const ProofDrive = (() => {
  const fileName = "lecoookboook-apps-script-proof.json";
  const fixture = "lecoookboook-apps-script-v1";
  const maxBytes = 128000;
  const maxRecipes = 30;
  const roles = new Set(["reader", "writer", "admin"]);
  const fileTypes = new Set(["application/json", "text/plain"]);
  const driveId = /^[a-zA-Z0-9_-]+$/;
  const recipeId = /^[a-z0-9-]{36}$/i;

  function failure(code, message) {
    return Object.assign(new Error(message), { code });
  }

  function invalidFixture() {
    return failure("invalidFixture", "The configured proof file is not the expected disposable JSON fixture.");
  }

  function requireActor(actor) {
    if (!actor || typeof actor.sub !== "string" || !actor.sub || !roles.has(actor.role)) {
      throw failure("sessionRequired", "Sign in to open the proof cookbook.");
    }
  }

  function requireWriter(actor) {
    requireActor(actor);
    if (actor.role === "reader") throw failure("readOnly", "This account has Reader access.");
  }

  function editable(actor, recipe) {
    return actor.role === "admin" || (actor.role === "writer" && recipe.creator === actor.sub);
  }

  function visibleRecipe(actor, recipe) {
    const { id, title, note } = recipe;
    return { id, title, note, canEdit:editable(actor, recipe) };
  }

  function locked(operation) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) throw failure("busy", "Another proof save is running. Please retry.");
    try { return operation(); }
    finally { lock.releaseLock(); }
  }

  function configuredTarget() {
    const props = PropertiesService.getScriptProperties();
    const folderId = props.getProperty("PROOF_FOLDER_ID");
    const fileId = props.getProperty("PROOF_FILE_ID");
    if (!folderId || !fileId || !driveId.test(folderId) || !driveId.test(fileId) || folderId === fileId || folderId === "root") {
      throw failure("proofNotConfigured", "Configure the disposable Drive folder and fixture IDs in Apps Script.");
    }
    return { folderId, fileId };
  }

  function checkedFile({ folderId, fileId }) {
    try {
      const folder = DriveApp.getFolderById(folderId);
      const file = DriveApp.getFileById(fileId);
      if (folder.getId() !== folderId || folder.isTrashed() || file.getId() !== fileId || file.isTrashed() ||
          file.getName() !== fileName || !fileTypes.has(file.getMimeType()) || file.getSize() > maxBytes) {
        throw invalidFixture();
      }
      const parents = file.getParents();
      if (!parents.hasNext() || parents.next().getId() !== folderId || parents.hasNext()) throw invalidFixture();
      return file;
    } catch (error) {
      if (error?.code === "invalidFixture") throw error;
      throw failure("driveUnavailable", "Apps Script could not open the disposable Drive folder and file. Check the IDs and owner permissions.");
    }
  }

  function goodFields(recipe) {
    return typeof recipe.title === "string" && recipe.title.trim().length > 0 && recipe.title.length <= 120 &&
      typeof recipe.note === "string" && recipe.note.length <= 1000;
  }

  function read(target) {
    const file = checkedFile(target);
    let text;
    try { text = file.getBlob().getDataAsString("UTF-8"); }
    catch { throw failure("driveUnavailable", "Apps Script could not read the disposable Drive fixture."); }
    let document;
    try { document = JSON.parse(text); }
    catch { throw invalidFixture(); }
    if (document?.proof !== fixture || !Array.isArray(document.recipes) || document.recipes.length > maxRecipes) throw invalidFixture();
    const ids = new Set();
    for (const recipe of document.recipes) {
      if (!recipe || typeof recipe.id !== "string" || !recipeId.test(recipe.id) || ids.has(recipe.id) ||
          typeof recipe.creator !== "string" || !recipe.creator || !goodFields(recipe)) throw invalidFixture();
      ids.add(recipe.id);
    }
    return document.recipes;
  }

  function save(target, recipes) {
    const text = JSON.stringify({ proof:fixture, recipes }, null, 2);
    if (Utilities.newBlob(text).getBytes().length > maxBytes) throw failure("fixtureFull", "This disposable proof file is full.");
    const file = checkedFile(target);
    try { file.setContent(text); }
    catch { throw failure("driveUnavailable", "Apps Script could not save the disposable Drive fixture."); }
  }

  function fields(input) {
    if (!input || !goodFields(input)) throw failure("invalidRecipe", "Enter a title of 1–120 characters and a note of up to 1000 characters.");
    return { title:input.title.trim(), note:input.note.trim() };
  }

  function list(actor) {
    requireActor(actor);
    return { recipes:read(configuredTarget()).map(recipe => visibleRecipe(actor, recipe)) };
  }

  function create(actor, input) {
    requireWriter(actor);
    const data = fields(input);
    return locked(() => {
      const target = configuredTarget();
      const recipes = read(target);
      if (recipes.length >= maxRecipes) throw failure("fixtureFull", "This disposable proof is limited to 30 recipes.");
      const recipe = { id:Utilities.getUuid(), creator:actor.sub, ...data };
      if (recipes.some(item => item.id === recipe.id)) throw failure("busy", "Could not assign a recipe ID. Please retry.");
      save(target, [...recipes, recipe]);
      return visibleRecipe(actor, recipe);
    });
  }

  function update(actor, input) {
    requireWriter(actor);
    const data = fields(input);
    if (typeof input.id !== "string" || !recipeId.test(input.id)) throw failure("invalidRecipe", "Select a recipe from the proof cookbook.");
    return locked(() => {
      const target = configuredTarget();
      const recipes = read(target);
      const original = recipes.find(recipe => recipe.id === input.id);
      if (!original) throw failure("recipeMissing", "This proof recipe is no longer available.");
      if (!editable(actor, original)) throw failure("recipeOwnerRequired", "Only the verified recipe creator or an Admin can edit this recipe.");
      const recipe = { id:original.id, creator:original.creator, ...data };
      save(target, recipes.map(item => item.id === recipe.id ? recipe : item));
      return visibleRecipe(actor, recipe);
    });
  }

  return { list, create, update };
})();
