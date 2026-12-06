const RecipeService = (() => {
  const CACHE_KEY = "lecoookboook.recipes.v1";
  let token = null;
  let rootFolderId = null;

  const seed = [
    {id:"seed-chicken-curry",title:"Chicken Curry",origin:"India",cook_time:45,rating:5,meat_type:"Poultry",pot_count:1,
      ingredients:[
        {name:"Chicken",quantity:"500 g",prep:"Cut into bite-sized pieces."},
        {name:"Onion",quantity:"1",prep:"Finely chop."},
        {name:"Garlic",quantity:"3 cloves",prep:"Mince."},
        {name:"Tomato",quantity:"2",prep:"Dice."}
      ],
      steps:[
        {action:"Cook",ingredient_ids:["chicken","onion","garlic"],heat:"high",duration:15},
        {action:"Simmer",ingredient_ids:["tomato"],heat:"medium",duration:25}
      ],
      image_paths:[""],imageEmoji:"🍛"},
    {id:"seed-pasta",title:"Creamy Tomato Pasta",origin:"Italy",cook_time:30,rating:4,meat_type:"Vegetarian",pot_count:2,
      ingredients:[
        {name:"Pasta",quantity:"400 g"},
        {name:"Tomato",quantity:"4",prep:"Dice."},
        {name:"Cream",quantity:"200 ml"},
        {name:"Parmesan",quantity:"50 g",prep:"Finely grate."}
      ],
      steps:[
        {action:"Boil",ingredient_ids:["pasta"],heat:"high",duration:10},
        {action:"Cook",ingredient_ids:["tomato"],heat:"medium",duration:12},
        {action:"Add",ingredient_ids:["cream","parmesan"],heat:"low",duration:5}
      ],
      image_paths:[""],imageEmoji:"🍝"},
    {id:"seed-ratatouille",title:"Garden Ratatouille",origin:"France",cook_time:50,rating:5,meat_type:"Vegan",pot_count:2,
      ingredients:[
        {name:"Bell Pepper",quantity:"2",prep:"Remove the seeds and dice."},
        {name:"Tomato",quantity:"5",prep:"Dice."},
        {name:"Onion",quantity:"1",prep:"Slice."},
        {name:"Garlic",quantity:"2 cloves",prep:"Mince."}
      ],
      steps:[
        {action:"Fry",ingredient_ids:["onion","garlic","bell-pepper"],heat:"medium",duration:15},
        {action:"Simmer",ingredient_ids:["tomato"],heat:"low",duration:25}
      ],image_paths:[""],imageEmoji:"🥘"}
  ];
  function getCache() {
    try { const c=JSON.parse(localStorage.getItem(CACHE_KEY)); return Array.isArray(c)?c:seed; }
    catch { return seed; }
  }
  function setCache(recipes) { localStorage.setItem(CACHE_KEY,JSON.stringify(recipes)); }
  async function list() {
    if (token && gapi?.client) {
      try { return await listFromDrive(); } catch (e) { console.error(e); throw e; }
    }
    return getCache();
  }
  async function save(recipe) {
    if(token && gapi?.client) await saveToDrive(recipe);
    const recipes=[...getCache()];
    const index=recipes.findIndex(r=>r.id===recipe.id);
    if(index>=0) recipes[index]=recipe; else recipes.unshift(recipe);
    setCache(recipes);
    return recipe;
  }
  async function remove(id) {
    setCache(getCache().filter(r=>r.id!==id));
    if(token && gapi?.client) await deleteFromDrive(id);
  }

  async function initDrive(accessToken) {
    token=accessToken;
    await new Promise((resolve,reject)=>{
      gapi.load("client",async()=>{
        try {
          await gapi.client.init({discoveryDocs:["https://www.googleapis.com/discovery/v1/apis/drive/v3/rest"]});
          gapi.client.setToken({access_token:accessToken});
          resolve();
        } catch(e){reject(e);}
      });
    });
  }
  async function ensureGapi() {
    await new Promise((resolve,reject)=>{
      let tries=0;
      const poll=()=>{if(window.gapi?.client?.drive)resolve();else if(++tries>50)reject(new Error("Google API did not load"));else setTimeout(poll,100)};
      poll();
    });
  }
  async function findOrCreateFolder(name,parentId="root") {
    const q=`mimeType='application/vnd.google-apps.folder' and name='${name}' and '${parentId}' in parents and trashed=false`;
    const found=await gapi.client.drive.files.list({q,fields:"files(id,name)"});
    if(found.result.files?.length) return found.result.files[0].id;
    const created=await gapi.client.drive.files.create({resource:{name,mimeType:"application/vnd.google-apps.folder",parents:[parentId]},fields:"id"});
    return created.result.id;
  }
  async function saveToDrive(recipe) {
    await ensureGapi();
    rootFolderId=window.LECOOOKBOOOK_CONFIG?.googleDriveFolderId||"";
    if(!rootFolderId) throw new Error("Google Drive folder is not configured.");
    const recipesFolderId=await findOrCreateFolder("recipes",rootFolderId);
    const folderId=await findOrCreateFolder(recipe.id,recipesFolderId);
    const driveRecipe={...recipe,image_paths:[...(recipe.image_paths||[])]};
    for(let i=0;i<(recipe.image_paths||[]).length;i++){
      const image=recipe.image_paths[i];
      if(!image?.startsWith("data:image/")) continue;
      const filename=`image-${i+1}.webp`;
      const blob=await (await fetch(image)).blob();
      const imageMetadata={name:filename,mimeType:"image/webp",parents:[folderId]};
      const imageForm=new FormData();
      imageForm.append("metadata",new Blob([JSON.stringify(imageMetadata)],{type:"application/json"}));
      imageForm.append("file",blob);
      await fetch(`https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`,{method:"POST",headers:{Authorization:`Bearer ${token}`},body:imageForm});
      driveRecipe.image_paths[i]=filename;
    }
    const q=`name='recipe.json' and '${folderId}' in parents and trashed=false`;
    const existing=await gapi.client.drive.files.list({q,fields:"files(id)"});
    const blob=new Blob([JSON.stringify(driveRecipe,null,2)],{type:"application/json"});
    const metadata={name:"recipe.json",mimeType:"application/json",parents:existing.result.files?.length?undefined:[folderId]};
    const form=new FormData();
    form.append("metadata",new Blob([JSON.stringify(metadata)],{type:"application/json"}));
    form.append("file",blob);
    const method=existing.result.files?.length?"PATCH":"POST";
    const path=existing.result.files?.length
      ?`https://www.googleapis.com/upload/drive/v3/files/${existing.result.files[0].id}?uploadType=multipart`
      :`https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`;
    const response=await fetch(path,{method,headers:{Authorization:`Bearer ${token}`},body:form});
    if(!response.ok) throw new Error(`Could not save recipe to Google Drive (${response.status}).`);
  }
  async function listFromDrive() {
    await ensureGapi();
    rootFolderId=window.LECOOOKBOOOK_CONFIG?.googleDriveFolderId||"";
    if(!rootFolderId) throw new Error("Google Drive folder is not configured.");
    const recipesFolderId=await findOrCreateFolder("recipes",rootFolderId);
    const folders=await gapi.client.drive.files.list({q:`'${recipesFolderId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,fields:"files(id,name)"});
    const recipes=[];
    for(const folder of folders.result.files||[]) {
      const files=await gapi.client.drive.files.list({q:`name='recipe.json' and '${folder.id}' in parents and trashed=false`,fields:"files(id)"});
      if(!files.result.files?.length) continue;
      const res=await gapi.client.drive.files.get({fileId:files.result.files[0].id,alt:"media"});
      recipes.push(res.result||JSON.parse(res.body||"{}"));
    }
    setCache(recipes);
    return recipes;
  }
  async function deleteFromDrive(id) {
    await ensureGapi();
    rootFolderId=window.LECOOOKBOOOK_CONFIG?.googleDriveFolderId||"";
    if(!rootFolderId) throw new Error("Google Drive folder is not configured.");
    const recipesFolderId=await findOrCreateFolder("recipes",rootFolderId);
    const found=await gapi.client.drive.files.list({q:`name='${id}' and '${recipesFolderId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`,fields:"files(id)"});
    for(const file of found.result.files||[]) await gapi.client.drive.files.update({fileId:file.id,resource:{trashed:true}});
  }
  return {list,save,remove,initDrive,getCache};
})();
