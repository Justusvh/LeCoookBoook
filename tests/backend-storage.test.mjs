import assert from 'node:assert/strict';
import test from 'node:test';
import { createCatalog } from '../backend/catalog.mjs';
import { createDriveStore, folderMimeType } from '../backend/drive-store.mjs';
import CookbookSettings from '../frontend/cookbookSettings.js';

const reader = {role:'reader', sub:'reader-123', email:'reader@gmail.com'};
const writer = {role:'writer', sub:'writer-123', email:'writer@gmail.com'};
const other = {role:'writer', sub:'other-123', email:'other@gmail.com'};
const admin = {role:'admin', sub:'admin-123', email:'admin@gmail.com'};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64');

function fixture(auth = async () => 'service-token', catalogOptions) {
  const files = new Map();
  const requests = [];
  let serial = 0;
  let inject = () => undefined;
  const meta = ({bytes, ...file}) => ({...file, ...(bytes && {size:String(bytes.length)})});
  function add(id, parent, mimeType, name, content, attributes = {}) {
    const bytes = content === undefined ? undefined : Buffer.isBuffer(content) ? content : Buffer.from(JSON.stringify(content));
    const file = {id, name, mimeType, parents:parent ? [parent] : [], trashed:false, bytes, ...attributes};
    files.set(id, file);
    return file;
  }
  const folder = (id, parent, name = id) => add(id, parent, folderMimeType, name);
  const recipe = (id, parent, value, name = `${id}.json`) => add(id, parent, 'application/json', name, value);
  folder('cookbook-root');
  folder('outside-root');

  function trashed(file) {
    return file.trashed || file.parents.some(parent => files.has(parent) && trashed(files.get(parent)));
  }

  async function fakeFetch(url, options) {
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(url.searchParams.get('supportsAllDrives'), 'true');
    const [, id] = url.pathname.match(/\/files(?:\/([\w-]+))?$/);
    const request = {
      id, method:options.method, token:options.headers.Authorization, media:url.searchParams.has('alt'),
      upload:url.searchParams.has('uploadType'), move:url.searchParams.has('addParents'), url
    };
    requests.push(request);
    const injected = await inject(request);
    if (injected) return injected;
    const file = files.get(id);
    if (id && !file) return new Response(null, {status:404});
    if (request.method === 'GET') {
      if (request.media) return new Response(file.bytes);
      if (file) return Response.json(meta(file));
      const [, parent] = url.searchParams.get('q').match(/^'([\w-]+)' in parents and trashed=false$/);
      const all = [...files.values()].filter(item => item.parents.includes(parent) && !trashed(item)).map(meta);
      const start = Number(url.searchParams.get('pageToken'));
      const next = start + 3;
      const result = all.slice(start, next);
      return Response.json({files:result, ...(next < all.length && {nextPageToken:String(next)})});
    }
    let data;
    let bytes;
    if (request.upload) {
      const boundary = options.headers['Content-Type'].split('boundary=')[1];
      const buffer = options.body;
      const jsonFirst = buffer.indexOf('\r\n\r\n') + 4;
      const jsonEnd = buffer.indexOf(`\r\n--${boundary}`, jsonFirst);
      data = JSON.parse(buffer.subarray(jsonFirst, jsonEnd));
      const mediaFirst = buffer.indexOf('\r\n\r\n', jsonEnd) + 4;
      bytes = buffer.subarray(mediaFirst, buffer.lastIndexOf(`\r\n--${boundary}--`));
    } else data = JSON.parse(options.body);
    request.data = data;
    if (!file) return Response.json(meta(add(`created-${++serial}`, data.parents[0], data.mimeType, data.name, bytes, {appProperties:data.appProperties})));
    Object.assign(file, data);
    if (bytes) file.bytes = bytes;
    if (request.move) {
      assert.deepEqual(file.parents, [url.searchParams.get('removeParents')]);
      file.parents = [url.searchParams.get('addParents')];
    }
    return Response.json(meta(file));
  }

  const store = createDriveStore({rootFolderId:'cookbook-root', auth, fetchImpl:fakeFetch});
  const catalog = createCatalog(store, catalogOptions);
  return {files, requests, folder, recipe, add, catalog, store, inject:handler => { inject = handler; }};
}

function rejects(promise, status, reason) {
  return assert.rejects(promise, error => error.status === status && error.reason === reason);
}

test('ordinary readers can list nested and legacy recipes and load associated images only', async () => {
  const f = fixture();
  f.folder('recipes', 'cookbook-root');
  f.folder('dinner', 'recipes');
  f.folder('soup', 'dinner');
  f.recipe('soup-data', 'soup', {id:'soup', title:'Soup', image_paths:['soup.png']});
  f.add('soup-image', 'soup', 'image/png', 'soup.png', png);
  f.add('unlinked-image', 'soup', 'image/png', 'private.png', png);
  f.add('outside-shortcut', 'soup', 'application/vnd.google-apps.shortcut', 'outside.json', undefined, {shortcutDetails:{targetId:'secret'}});
  f.recipe('secret', 'outside-root', {id:'secret', title:'Outside'});
  f.recipe('legacy-top', 'cookbook-root', {id:'old', title:'Old', author:writer.email});
  f.folder('backgrounds', 'cookbook-root');
  f.add('background-image', 'backgrounds', 'image/png', 'default.png', png);
  const {recipes, settings} = await f.catalog.list(reader);
  assert.deepEqual(recipes.map(result => [result.id,result.canModify]), [['old',false],['soup',false]]);
  assert.equal(Object.hasOwn(recipes.find(recipe => recipe.id === 'old'), 'author'), false);
  assert.ok(settings.categories.includes('Dinner'));
  assert.deepEqual(settings.meatTypeColors, CookbookSettings.defaults().meatTypeColors);
  assert.deepEqual(await f.catalog.recipeImage(reader, 'soup', 'soup.png'), {mimeType:'image/png', bytes:png});
  assert.deepEqual(await f.catalog.background(reader, 'default.png'), {mimeType:'image/png', bytes:png});
  await rejects(f.catalog.recipeImage(reader, 'soup', 'private.png'), 404, 'assetNotFound');
  await rejects(f.catalog.recipeImage(reader, 'soup', '../soup.png'), 404, 'assetNotFound');
  await rejects(f.catalog.list(null), 401, 'sessionRequired');
  assert.equal(f.requests.some(request => ['secret','outside-shortcut'].includes(request.id)), false);
  assert.equal(f.requests.some(request => request.method !== 'GET'), false);
});

test('guests see existing recipes from legacy and categorized folders without private fields', async () => {
  const f = fixture(undefined, {publicCookbook:true});
  f.folder('recipes', 'cookbook-root');
  f.folder('starter', 'recipes');
  f.folder('soup', 'starter');
  f.folder('legacy', 'recipes');
  f.recipe('legacy-data', 'legacy', {id:'old', title:'Old family recipe', author:writer.email});
  const soup = {
    id:'soup', title:'Soup', schema_version:4, category:'Starter', origin:'France', cook_time:'25', servings:4,
    advance_prep:true, advance_prep_note:'Soak overnight', cook_time_excludes_advance_wait:true,
    rating:5, meat_type:'Vegetarian', pot_count:1, imageEmoji:'🍲',
    spicy:false, human:true, canModify:true, author:writer.email, creatorSub:writer.sub, driveFileId:'soup-data',
    ingredients:[{id:'tomato', name:'Tomato', quantity:'200 g', prep:'Chop', section:'Soup', tags:['tomatoes'], driveId:'ingredient-id'}],
    steps:[
      {action:'Simmer the tomatoes', stage:'cook', section:'Soup', heat:'low', ingredient_ids:['tomato'],
        produces:{id:'sauce', name:'Tomato sauce', author:writer.email}, duration_seconds:25, author:writer.email},
      {action:'Pour the sauce into the soup', prepared_ids:['sauce']}
    ],
    image_paths:['soup.png', 'https://photos.example.test/soup.jpg', '../private.png', 'https://user:pass@photos.example.test/private.jpg']
  };
  f.recipe('soup-data', 'soup', soup);
  f.recipe('settings', 'cookbook-root', {schema_version:1, categories:['Starter'],
    meatTypeColors:{Vegetarian:'#a1b2c3'}, originColors:{France:'#123456'}, owner:writer.email}, 'cookbook-settings.json');
  f.add('soup-image', 'soup', 'image/png', 'soup.png', png);
  f.add('private-image', 'soup', 'image/png', 'private.png', png);

  const view = await f.catalog.list(null);
  assert.deepEqual(view, {
    recipes:[{id:'old', title:'Old family recipe', ingredients:[], steps:[], image_paths:[], canModify:false}, {
      id:'soup', title:'Soup', schema_version:4, category:'Starter', origin:'France', cook_time:'25', servings:4,
      advance_prep:true, advance_prep_note:'Soak overnight', cook_time_excludes_advance_wait:true,
      rating:5, meat_type:'Vegetarian', pot_count:1, imageEmoji:'🍲',
      spicy:false, human:true, canModify:false,
      ingredients:[{id:'tomato', name:'Tomato', quantity:'200 g', prep:'Chop', section:'Soup', tags:['tomatoes']}],
      steps:[
        {action:'Simmer the tomatoes', stage:'cook', section:'Soup', heat:'low', ingredient_ids:['tomato'],
          produces:{id:'sauce', name:'Tomato sauce'}, duration_seconds:25},
        {action:'Pour the sauce into the soup', prepared_ids:['sauce']}
      ],
      image_paths:['soup.png', 'https://photos.example.test/soup.jpg']
    }],
    settings:{schema_version:1, categories:['Starter'],
      meatTypeColors:{...CookbookSettings.defaults().meatTypeColors, Vegetarian:'#A1B2C3'}}
  });
  assert.deepEqual(await f.catalog.getSettings(null), view.settings);
  assert.deepEqual(await f.catalog.list(reader), view);
  const {recipes:contributorRecipes} = await f.catalog.list(writer);
  assert.deepEqual(view.recipes.map(recipe => recipe.id), contributorRecipes.map(recipe => recipe.id));
  assert.ok(contributorRecipes.every(recipe => !Object.hasOwn(recipe, 'author') && !Object.hasOwn(recipe, 'creatorSub')));
  const {recipes:adminRecipes} = await f.catalog.list(admin);
  assert.equal(adminRecipes.find(recipe => recipe.id === 'soup').author, writer.email);
  assert.deepEqual(await f.catalog.recipeImage(null, 'soup', 'soup.png'), {mimeType:'image/png', bytes:png});
  await rejects(f.catalog.recipeImage(null, 'soup', 'private.png'), 404, 'assetNotFound');
  await rejects(f.catalog.create(null, {id:'pie', title:'Pie'}), 401, 'sessionRequired');
  await rejects(f.catalog.settings(null, view.settings, view.settings), 401, 'sessionRequired');
  assert.equal(f.requests.some(request => request.method !== 'GET'), false);
});

test('only the verified creator and admins can change a recipe regardless of author or creator claims', async () => {
  const f = fixture();
  const legacy = f.recipe('legacy-data', 'cookbook-root', {id:'old', title:'Old', author:writer.email, creatorSub:writer.sub});
  const draft = {id:'pie', title:'Pie', origin:'Germany', author:other.email, creatorSub:other.sub};
  await rejects(f.catalog.create(reader, draft), 403, 'readerOnly');
  await rejects(f.catalog.update(writer, 'old', {id:'old', title:'Claimed'}), 403, 'recipeOwnedByAnotherAuthor');
  const created = await f.catalog.create(writer, draft);
  assert.equal(Object.hasOwn(created, 'author'), false);
  assert.equal(created.canModify, true);
  assert.equal(created.creatorSub, undefined);
  const createdJson = [...f.files.values()].find(file => file.name === 'pie.json');
  assert.equal(Object.hasOwn(JSON.parse(createdJson.bytes), 'creatorSub'), false);
  assert.equal((await f.catalog.list(admin)).recipes.find(recipe => recipe.id === 'pie').author, writer.email);
  assert.equal((await f.catalog.list(other)).recipes.find(recipe => recipe.id === 'pie').canModify, false);
  await rejects(f.catalog.create(other, {...draft, author:writer.email}), 409, 'recipeAlreadyExists');
  await rejects(f.catalog.update(other, 'pie', {...draft, author:writer.email, creatorSub:writer.sub}), 403, 'recipeOwnedByAnotherAuthor');
  await rejects(f.catalog.remove(other, 'pie'), 403, 'recipeOwnedByAnotherAuthor');
  await rejects(f.catalog.rate(reader, 'pie', 5), 403, 'readerOnly');
  await rejects(f.catalog.rate(other, 'pie', 5), 403, 'recipeOwnedByAnotherAuthor');
  await rejects(f.catalog.rate(writer, 'pie', 6), 400, 'invalidRecipe');
  const rated = await f.catalog.rate(writer, 'pie', 5);
  assert.equal(rated.rating, 5);
  assert.equal(Object.hasOwn(rated, 'author'), false);
  assert.equal((await f.catalog.update(admin, 'pie', {...draft, human:true})).author, writer.email);
  assert.equal((await f.catalog.list(writer)).recipes.find(recipe => recipe.id === 'pie').canModify, true);
  await rejects(f.catalog.update(writer, 'pie', {...draft, human:false}), 403, 'humanMarkerOwnerRequired');
  const renamedWriter = {...writer, email:'newaddress@gmail.com'};
  const updated = await f.catalog.update(renamedWriter, 'pie', {...draft, title:'Updated'});
  assert.equal(updated.human, true);
  assert.equal(Object.hasOwn(updated, 'author'), false);
  const editedLegacy = await f.catalog.update(admin, 'old', {id:'old', title:'Edited by admin', creatorSub:other.sub});
  assert.equal(editedLegacy.author, writer.email);
  assert.equal(Object.hasOwn(editedLegacy, 'creatorSub'), false);
  assert.equal(JSON.parse(legacy.bytes).creatorSub, writer.sub);
  await rejects(f.catalog.update(writer, 'old', {id:'old', title:'Still unverified'}), 403, 'recipeOwnedByAnotherAuthor');
  await f.catalog.remove(admin, 'old');
  await f.catalog.remove(writer, 'pie');
  assert.deepEqual((await f.catalog.list(reader)).recipes, []);
});

test('one vote per Google subject produces a private-safe half-star average and count', async () => {
  const f = fixture(undefined, {publicCookbook:true});
  const anotherAdmin = {...admin, sub:'another-admin', email:'another@gmail.com'};
  const draft = {id:'pie', title:'Pie', rating:5, ratings:{[other.sub]:5}, ratingCount:1, myRating:5};
  const created = await f.catalog.create(writer, draft);
  for (const key of ['rating', 'ratings', 'ratingCount', 'myRating']) assert.equal(Object.hasOwn(created, key), false);

  const first = await f.catalog.rate(writer, 'pie', 3);
  assert.deepEqual([first.rating, first.ratingCount, first.myRating], [3, 1, 3]);
  await Promise.all([f.catalog.rate(admin, 'pie', 4), f.catalog.rate(anotherAdmin, 'pie', 4)]);
  const [guest] = (await f.catalog.list(null)).recipes;
  assert.deepEqual([guest.rating, guest.ratingCount], [3.5, 3]);
  assert.equal(Object.hasOwn(guest, 'ratings'), false);
  assert.equal(Object.hasOwn(guest, 'myRating'), false);
  assert.deepEqual((await f.catalog.list(reader)).recipes, [guest]);

  const renamedWriter = {...writer, email:'newaddress@gmail.com'};
  const updatedVote = await f.catalog.rate(renamedWriter, 'pie', 5);
  assert.deepEqual([updatedVote.rating, updatedVote.ratingCount, updatedVote.myRating], [4.5, 3, 5]);
  const updatedRecipe = await f.catalog.update(writer, 'pie', {...draft, title:'Updated pie', rating:2, myRating:2});
  assert.deepEqual([updatedRecipe.rating, updatedRecipe.ratingCount, updatedRecipe.myRating], [4.5, 3, 5]);
  assert.equal(Object.hasOwn(updatedRecipe, 'ratings'), false);
  const [adminView] = (await f.catalog.list(admin)).recipes;
  assert.equal(adminView.myRating, 4);
  assert.equal(Object.hasOwn(adminView, 'ratings'), false);

  const saved = JSON.parse([...f.files.values()].find(file => file.name === 'updated-pie.json').bytes);
  assert.deepEqual(saved.ratings, {[writer.sub]:5, [admin.sub]:4, [anotherAdmin.sub]:4});
  assert.equal(Object.hasOwn(saved, 'myRating'), false);
});

test('an anonymous legacy score is retained through edits and replaced by the first account vote', async () => {
  const f = fixture(undefined, {publicCookbook:true});
  f.recipe('legacy-data', 'cookbook-root', {id:'old', title:'Old', rating:3});
  const before = await f.catalog.update(admin, 'old', {id:'old', title:'Updated', rating:5});
  assert.equal(before.rating, 3);
  assert.equal(Object.hasOwn(before, 'ratingCount'), false);
  assert.equal(Object.hasOwn(before, 'myRating'), false);
  const rated = await f.catalog.rate(admin, 'old', 4);
  assert.deepEqual([rated.rating, rated.ratingCount, rated.myRating], [4, 1, 4]);
});

test('nested photo upload and move remain recoverable after a failed Drive folder move', async () => {
  const f = fixture();
  const draft = {id:'soup', title:'Soup', category:'Dinner', origin:'Japan', image_paths:[`data:image/png;base64,${png.toString('base64')}`]};
  const saved = await f.catalog.create(writer, draft);
  const [name] = saved.image_paths;
  assert.match(name, /^image-[a-f0-9]+\.png$/);
  assert.equal(saved.origin, 'Japan');
  assert.equal([...f.files.values()].some(file => file.name === 'cookbook-settings.json'), false);
  const savedJson = [...f.files.values()].find(file => file.name === 'soup.json');
  const recipeFolder = f.files.get(savedJson.parents[0]);
  const dinner = recipeFolder.parents[0];
  assert.equal(f.files.get(dinner).name, 'dinner');
  f.inject(request => request.move ? new Response(null, {status:503}) : undefined);
  const resized = {...saved, category:'Starter', title:'Small soup'};
  await assert.rejects(f.catalog.update(writer, saved.id, resized), error => error.recipeSaved && error.savedRecipe.title === resized.title);
  assert.equal(recipeFolder.parents[0], dinner);
  assert.deepEqual(await f.catalog.recipeImage(writer, saved.id, name), {mimeType:'image/png', bytes:png});
  f.inject(() => undefined);
  await f.catalog.update(writer, saved.id, resized);
  assert.equal(recipeFolder.name, 'small-soup');
  assert.equal(f.files.get(recipeFolder.parents[0]).name, 'starter');
  assert.equal(savedJson.name, 'small-soup.json');
  await rejects(f.catalog.update(writer, saved.id, {...saved, image_paths:['someone-elses.png']}), 400, 'invalidRecipe');
  await f.catalog.remove(writer, saved.id);
  assert.equal(recipeFolder.trashed, true);
});

test('an ID collision through concurrent creates leaves a single authorized recipe', async () => {
  const f = fixture();
  const result = await Promise.allSettled([
    f.catalog.create(writer, {id:'collision', title:'First'}),
    f.catalog.create(other, {id:'collision', title:'Second'})
  ]);
  assert.equal(result[0].status, 'fulfilled');
  assert.equal(result[1].reason.reason, 'recipeAlreadyExists');
  assert.deepEqual((await f.catalog.list(admin)).recipes.map(recipe => recipe.title), ['First']);
});

test('a different recipe can finish while a photo upload is pending', {timeout:3000}, async () => {
  const f = fixture();
  const uploadStarted = Promise.withResolvers();
  const finishUpload = Promise.withResolvers();
  f.inject(async request => {
    if (request.method !== 'POST' || !request.upload) return;
    f.inject(() => undefined);
    uploadStarted.resolve();
    await finishUpload.promise;
  });
  const photo = `data:image/png;base64,${png.toString('base64')}`;
  const first = f.catalog.create(writer, {id:'first', title:'Tomato & Onion', category:'Dinner', image_paths:[photo]});
  await uploadStarted.promise;
  try {
    const second = await f.catalog.create(other, {id:'second', title:'Tomato-Onion', category:'Dinner', image_paths:[photo]});
    assert.deepEqual((await f.catalog.list(reader)).recipes.map(recipe => recipe.id), [second.id]);
  } finally {
    finishUpload.resolve();
  }
  await first;
  const folders = [...f.files.values()].filter(file => file.mimeType === folderMimeType);
  const recipesFolder = folders.find(file => file.name === 'recipes');
  const dinner = folders.find(file => file.name === 'dinner');
  assert.equal(folders.filter(file => file.name === 'recipes').length, 1);
  assert.equal(folders.filter(file => file.name === 'dinner').length, 1);
  assert.deepEqual(dinner.parents, [recipesFolder.id]);
  assert.deepEqual(folders.filter(file => file.parents[0] === dinner.id).map(file => file.name), ['tomato-onion', 'tomato-onion']);
  const saved = (await f.catalog.list(reader)).recipes;
  assert.deepEqual(saved.map(recipe => recipe.id).sort(), ['first', 'second']);
  for (const recipe of saved) {
    assert.deepEqual(await f.catalog.recipeImage(reader, recipe.id, recipe.image_paths[0]), {mimeType:'image/png', bytes:png});
  }
});

test('parallel saves keep custom categories with the same folder slug separate', async () => {
  const f = fixture();
  f.folder('recipes', 'cookbook-root');
  f.folder('caf', 'recipes');
  f.inject(request => request.id === 'caf' && request.method === 'PATCH' ? new Response(null, {status:403}) : undefined);
  await Promise.all([
    f.catalog.create(writer, {id:'coffee', title:'Coffee', category:'Café'}),
    f.catalog.create(other, {id:'cake', title:'Cake', category:'Caf?'})
  ]);
  const coffee = [...f.files.values()].find(file => file.name === 'coffee');
  const cake = [...f.files.values()].find(file => file.name === 'cake');
  assert.notDeepEqual(coffee.parents, cake.parents);
  const categories = [coffee, cake].map(file => f.files.get(file.parents[0]).name);
  assert.ok(categories.includes('caf'));
  assert.ok(categories.some(name => /^caf-[a-f0-9]{16}$/.test(name)));
});

test('malformed renderable fields never get saved by a writer or an admin', async () => {
  const f = fixture();
  const valid = {id:'soup', title:'Soup', cook_time:20, ingredients:[{name:'Tomato', quantity:2}],
    steps:[{action:'Chop', ingredient_ids:['tomato'], duration_seconds:10}]};
  await rejects(f.catalog.create(admin, {...valid, cook_time:{minutes:20}}), 400, 'invalidRecipe');
  await rejects(f.catalog.create(writer, {...valid, advance_prep:true, cook_time_excludes_advance_wait:'true'}), 400, 'invalidRecipe');
  await rejects(f.catalog.create(writer, {...valid, ingredients:[{name:['Tomato']}]}), 400, 'invalidRecipe');
  await rejects(f.catalog.create(writer, {...valid, steps:[{action:'Chop', ingredient_ids:'tomato'}]}), 400, 'invalidRecipe');
  assert.equal(f.requests.some(request => request.method !== 'GET'), false);
  await f.catalog.create(writer, valid);
  await rejects(f.catalog.update(admin, valid.id, {...valid, steps:[{action:{text:'Chop'}}]}), 400, 'invalidRecipe');
  assert.equal((await f.catalog.list(reader)).recipes[0].steps[0].action, 'Chop');
});

test('only earlier uniquely identified prepared components can be saved as step links', async () => {
  const f = fixture(undefined, {publicCookbook:true});
  const make = {action:'Mix the dressing', produces:{id:'dressing', name:'Dressing'}};
  const use = {action:'Add the dressing', prepared_ids:['dressing']};
  const input = {id:'salad', title:'Salad', steps:[make, use], cook_time:15,
    advance_prep:true, advance_prep_note:'Chill the dressing overnight.', cook_time_excludes_advance_wait:true};
  const invalidSteps = [
    [use, make],
    [make, make],
    [{...make, ...use}],
    [use],
    [{...make, produces:{id:'dressing', name:' '}}],
    [{...use, prepared_ids:'dressing'}]
  ];
  for (const steps of invalidSteps) {
    await rejects(f.catalog.create(writer, {...input, steps}), 400, 'invalidRecipe');
  }
  const saved = await f.catalog.create(writer, input);
  assert.deepEqual(saved.steps, input.steps);
  assert.equal(saved.cook_time_excludes_advance_wait, true);
  const publicCopy = (await f.catalog.list(reader)).recipes[0];
  assert.deepEqual(publicCopy.steps, input.steps);
  assert.equal(publicCopy.cook_time_excludes_advance_wait, true);
  const updated = await f.catalog.update(writer, input.id, {...input, advance_prep:false});
  assert.equal(Object.hasOwn(updated, 'cook_time_excludes_advance_wait'), false);
  assert.equal(Object.hasOwn((await f.catalog.list(reader)).recipes[0], 'cook_time_excludes_advance_wait'), false);
});

test('deleting a recipe in a mixed legacy folder leaves its other recipes and files in place', async () => {
  const f = fixture();
  const mixed = f.folder('mixed', 'cookbook-root');
  const first = f.recipe('one', 'mixed', {id:'one', title:'One'});
  const second = f.recipe('two', 'mixed', {id:'two', title:'Two'});
  f.add('misc', 'mixed', 'text/plain', 'readme.txt', Buffer.from('notes'));
  await f.catalog.update(admin, 'one', {id:'one', title:'Edited One'});
  await f.catalog.remove(admin, 'one');
  assert.equal(mixed.trashed, false);
  assert.equal(first.trashed, true);
  assert.equal(second.trashed, false);
  assert.equal(f.files.get('misc').trashed, false);
  assert.deepEqual((await f.catalog.list(reader)).recipes.map(recipe => recipe.id), ['two']);
});

test('concurrent updates in a mixed legacy folder reuse the same photo file', async () => {
  const f = fixture();
  const mixed = f.folder('mixed', 'cookbook-root');
  const one = {id:'one', title:'One'};
  const two = {id:'two', title:'Two'};
  f.recipe('one', mixed.id, one);
  f.recipe('two', mixed.id, two);
  const image_paths = [`data:image/png;base64,${png.toString('base64')}`];
  const saved = await Promise.all([
    f.catalog.update(admin, one.id, {...one, image_paths}),
    f.catalog.update(admin, two.id, {...two, image_paths})
  ]);
  assert.equal([...f.files.values()].filter(file => file.mimeType === 'image/png').length, 1);
  for (const recipe of saved) {
    assert.deepEqual(await f.catalog.recipeImage(reader, recipe.id, recipe.image_paths[0]), {mimeType:'image/png', bytes:png});
  }
});

test('a Drive item or subtree moved outside the root cannot be downloaded, modified or trashed', async () => {
  const f = fixture();
  const folder = f.folder('moved-folder', 'cookbook-root');
  const file = f.recipe('moving', folder.id, {id:'moving', title:'Moving'});
  const {bytes, ...old} = file;
  folder.parents = ['outside-root'];
  await rejects(f.store.readJson(old), 404, 'driveFileMissing');
  await rejects(f.store.trash([old]), 404, 'driveFileMissing');
  await rejects(f.store.writeFile({parentId:folder.id, file:old, name:old.name, mimeType:old.mimeType, bytes}), 404, 'driveFileMissing');
  assert.equal(f.requests.some(request => request.media || request.method !== 'GET'), false);
  assert.equal(file.trashed, false);
});

test('delete preflights duplicate recipes and limits trashing when the storage identity lacks Drive ownership', async () => {
  const f = fixture();
  const first = f.recipe('first-copy', 'cookbook-root', {id:'pie', title:'Pie first'});
  const second = f.recipe('second-copy', 'cookbook-root', {id:'pie', title:'Pie second'});
  second.capabilities = {canTrash:false};
  await rejects(f.catalog.remove(admin, 'pie'), 503, 'driveTrashPermission');
  assert.equal(first.trashed, false);
  assert.equal(second.trashed, false);

  const folder = f.folder('third-folder', 'cookbook-root');
  folder.capabilities = {canTrash:false};
  const third = f.recipe('third-copy', folder.id, {id:'soup', title:'Soup'});
  third.capabilities = {canTrash:true};
  await f.catalog.remove(admin, 'soup');
  assert.equal(folder.trashed, false);
  assert.equal(third.trashed, true);
});

test('admin settings preserve nonconflicting changes and reject stale edits to the same field', async () => {
  const f = fixture();
  const baseline = await f.catalog.getSettings(reader);
  const changed = {...baseline, categories:[...baseline.categories, 'Lunch']};
  await rejects(f.catalog.settings(writer, changed, baseline), 403, 'cookbookAdminRequired');
  await f.catalog.settings(admin, changed, baseline);
  const fishColor = {...baseline, meatTypeColors:{...baseline.meatTypeColors, Fish:'#12ab34'}};
  const fishUpdated = await f.catalog.settings(admin, fishColor, baseline);
  assert.deepEqual(fishUpdated, {...changed, meatTypeColors:{...baseline.meatTypeColors, Fish:'#12AB34'}});
  const veganColor = {...baseline, meatTypeColors:{...baseline.meatTypeColors, Vegan:'#654321'}};
  const updated = await f.catalog.settings(admin, veganColor, baseline);
  assert.deepEqual(updated, {...fishUpdated, meatTypeColors:{...fishUpdated.meatTypeColors, Vegan:'#654321'}});
  const conflictingFishColor = {...baseline, meatTypeColors:{...baseline.meatTypeColors, Fish:'#123456'}};
  await rejects(f.catalog.settings(admin, conflictingFishColor, baseline), 409, 'cookbookSettingsConflict');
  await rejects(f.catalog.settings(admin, {...baseline, categories:['Tea']}, baseline), 409, 'cookbookSettingsConflict');
  assert.deepEqual(await f.catalog.getSettings(reader), updated);
});

test('a rejected storage access token refreshes and retries without ending the visitor session', async () => {
  const renewals = [];
  let token = 'expired';
  const f = fixture(async options => {
    if (options?.forceRefresh) {
      renewals.push(options.rejectedToken);
      token = 'refreshed';
    }
    return token;
  });
  f.inject(request => request.token === 'Bearer expired' ? new Response(null, {status:401}) : undefined);
  await f.catalog.list(reader);
  assert.deepEqual(renewals, ['expired']);
  assert.equal(f.requests[0].token, 'Bearer expired');
  assert.equal(f.requests[1].token, 'Bearer refreshed');
  f.inject(() => new Response(null, {status:401}));
  await rejects(f.catalog.list(reader), 503, 'driveStorageAccess');
  f.inject(() => new Response(null, {status:404}));
  await rejects(f.catalog.list(reader), 503, 'driveStorageAccess');

  const revoked = fixture(async options => {
    if (options?.forceRefresh) throw new Error('Rejected storage OAuth refresh token');
    return 'expired';
  });
  revoked.inject(() => new Response(null, {status:401}));
  await rejects(revoked.catalog.list(reader), 503, 'driveStorageAccess');
});
