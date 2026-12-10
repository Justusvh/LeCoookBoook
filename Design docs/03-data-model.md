## Data Model

### RecipeCard
Represents an individual recipe document stored as a JSON file in Google Drive.
- **schema_version** (number) — The current import schema is version 4. Imports also accept unversioned recipes and versions 1–3. Recipe reads preserve newer stored schema versions and unknown metadata.
- **id** (string, required) — Stable recipe identifier, independent of title or category folder location.
- **title** (string, required) — The name of the recipe.
- **category** (string) — A shared configured category, with Uncategorized as the fallback for older recipes. Existing unconfigured labels remain readable and editable. Imported categories must match configured choices or Uncategorized.
- **origin** (string, required) stores the recipe's cuisine for color coding. The import prompt uses `cuisine`, and the importer also accepts the legacy `origin` key.
- **cook_time** (number, required) — Total time in minutes.
- **servings** (number, optional) — Original number of people the ingredient amounts serve. User adjustments change displayed amounts without changing the saved recipe.
- **rating** (number, required) — Last saved integer from 1 to 5. Viewers select five stars filled from the left on recipe details. Connected shared recipes use a dedicated rating-only update against the latest remote JSON; disconnected and device-only recipes save locally. Ratings preserve author and all other fields. Browser controls show progress, roll back failures, and support arrow keys/Home/End.
- **meat_type** (string, required) — e.g., Poultry, Beef, Vegan, Vegetarian. Keep and display the saved single classification. Retain both dietary search terms for Vegan recipes; selecting the Vegetarian filter also selects Vegan by default, with independently adjustable checkboxes.
- **pot_count** (number, required) holds the number of pots and pans required. The editor and importer accept nonnegative whole numbers. Saved counts determine which inclusive thresholds the dashboard can offer.
- **advance_prep** (boolean, optional) — Only true enables the card's clock indicator and the advance-prep notice on recipe details and the opening cooking screen. Missing legacy values mean off; section titles do not imply this flag.
- **advance_prep_note** (string, optional) — Source timing and task, e.g. “Marinate overnight.” A nonblank imported note requires advance_prep true. The editor clears the saved note when it is emptied or the toggle is turned off.
- **spicy** (boolean, optional) adds a chilli to the recipe card. **human** (boolean, optional) adds a person to the card for a human-written or tested recipe. The connected cookbook owner can set or clear the Human marker in the editor.
- **ingredients** (array, required) — List of objects with a plain ingredient name, quantity, optional ID, and optional free-text `prep` note. Cooking Mode includes only ingredients with nonblank prep notes in the opening checklist. Per-step ingredient lists resolve explicit or name-derived IDs and display recipe amounts using the selected servings and units; they do not infer split quantities. Shopping lists match ingredient names and compatible quantity dimensions.
- Ingredient rows can include an optional `tags` string array with alternate names that match in recipe and cooking instructions. IDs and quantities still come from the ingredient row.
- **steps** (array, required) — Ordered instructions with ingredient IDs, `duration_seconds` as a nonnegative whole number, and an optional `stage` of `prep`, `cook`, or `finish`. Use 0 for steps without a timer or an empty array when the prep checklist covers the entire recipe. Legacy `duration` values represent minutes. Changing a timer in the editor upgrades legacy steps to seconds. Include heat levels and temperatures in the instructions.
- Ingredient and step rows may include **section** (string, optional), a human-readable title such as “Sauce” or “Day before.” Trim and collapse whitespace in authored/imported titles. Adjacent rows with the same title form a section; repeated titles separated by other rows remain separate, preserving order and global step numbering. Blank titles remain unsectioned. Import stage order runs prep → cook → finish within each contiguous section and may restart in a new section. Repeated ingredient names in different components retain separate quantities and unique IDs; shopping totals still combine compatible amounts by ingredient identity.
- The step ingredient picker lists the current recipe's ingredients with section/quantity labels and explicit IDs. New manual rows with colliding or empty name-derived IDs receive unique stable IDs; selecting an implicit ingredient pins its ID so renaming it preserves step references. Untouched unique legacy ingredients can retain their implicit IDs.
- **image_paths** (array, required) — List of attached image filenames or image URLs. Device-only recipes can store pasted or uploaded photos inline until saved to Drive.

### SharedCookbookSettings
Stored in cookbook-settings.json in the configured Drive root, with a browser cache scoped to that folder.
- **schema_version** — 1. Reject malformed or unsupported future settings versions before a write.
- **categories** — Ordered list of names. Defaults: Dinner, Breakfast, Starter, Dessert, Drink, Sauce, Bread. Uncategorized is a reserved fallback added to UI choices; legacy custom recipe labels are retained.
- **originColors** maps canonical cuisine names to six-digit hex colors. Registering a new cuisine assigns and saves a random palette color without changing existing colors.
- Unknown shared fields are preserved. Personal theme, background selection/appearance, default servings, default units, and recipe serving overrides are excluded from shared settings.
- Manual changes to shared categories and cuisine colors require a connection as the configured Drive folder owner. Connected writes re-read remote settings and check changes against the loaded baseline. The UI reports conflicts and write failures.

### IngredientCatalog
Bundled shared ingredient definitions used by ingredient selection, recipe display, and shopping-list conversion.
- **measurement** — Preferred measure: `mass`, `volume`, or `count`; unmatched ingredient names return `unknown`. A preferred unit alone does not provide density.
- **weightReference** (optional) — Ingredient-specific approximate `{grams, unit}` equivalent, with a US recipe reference unit such as `cup` or `tsp`. Keep this reference on the catalogue item alongside its exact ingredient-name aliases. Ground and whole forms have separate identities; do not infer a weight reference for ambiguous names or unknown foods.
- Recipe ingredients and cooking prep retain source tsp/tbsp at every serving scale in Metric and Imperial. Larger recognized dry measures can convert using their weight reference; known liquids remain volume, while dry or unknown ingredients lacking a reference retain their source volume measures.

### LocalShoppingList
Stored in browser localStorage, separately from shared recipes and settings.
- Recipe selections retain recipe IDs, titles, original servings, selected servings, and ingredient snapshots.
- Generated items retain the ingredient name, metric quantity, source recipes, and checked state. Display quantities are recalculated from the original ingredient snapshots; recognized amounts are combined at full precision before formatting to avoid drift when switching units.
- Ingredient catalogue references allow compatible dry volume and mass measures to combine. Dry totals supplied entirely in spoons stay in tsp/tbsp below ¼ US cup (4 tbsp); at or above that amount they display as mass only when a known ingredient weight reference exists. Any explicit mass contribution keeps the combined total in mass units. Without a reference, dry or unknown ingredient volumes retain spoon/cup measures. Known liquids display in volume units. Source amounts follow the same small-spoon policy. These approximate conversions do not rewrite saved recipe quantities or treat every cup as water.
- Compatible quantity dimensions can be summed after scaling. Different dimensions remain separate; ranges and package descriptions keep their structure, and unknown text remains unchanged. Recognized weights inside package descriptions convert with the selected units.
- A changed recipe selection or serving count immediately recalculates and saves the list. Checked items remain checked only when their calculated amount is unchanged.
- The saved shopping-list unit system follows Default units unless manually changed using the list switch. Recipe default falls back to metric (g/kg and mL/L) for converted totals, retaining small dry spoon amounts. Imperial view uses oz/lb and imperial fl oz/pints, with the same display policy applied to checklist amounts, source amounts, copy, and print. Changing this display setting preserves checked items and the original shared recipe quantities.

### LocalSettings
- **permanentIngredients** stores the browser's list of terms to highlight in recipe and cooking instructions. Defaults to Salt and Pepper. An empty list turns off the extra highlights.
- **backgroundFile** optionally stores one of the three built-in image filenames. An absent value uses the configured background, currently Default (`default.png`); a matching selected filename on Drive overrides the built-in image while connected.
- **backgroundSaturation** (0–150%) and **backgroundOpacity** (Visibility, 0–100%) store personal appearance overrides. Missing overrides use theme-default saturation (88% light, 82% dark) and 100% visibility; zero is valid. Reset clears the saved selection and slider overrides when Save Settings succeeds.
- **defaultUnitSystem** stores the browser preference: Recipe default, Metric, or Imperial. An absent preference starts at Recipe default, which displays recipe measurements as written.
- Metric or Imperial converts recipe ingredients and cooking prep while retaining source tsp/tbsp. Per-recipe swaps temporarily override this preference; changing Default units clears those swaps and resets the shopping list to the new default, with metric as its fallback for Recipe default.
- Default-unit changes preserve original recipe quantities, serving counts, and checked shopping items.

### LocalCookingHistory
A separate localStorage record stores the unique recipe IDs cooked on this device. Finishing a recipe saves its ID and exits cooking mode directly. Existing history is preserved during the storage transition.

## Relations
- RecipeCard is the source of truth for shared recipes. Shopping lists and cooking history are specific to the browser instance. Deleting a recipe removes its ID from local cooking history; saved shopping snapshots retain the information needed for the planned shop.

## Permissions
- The signed-in owner of the configured Drive folder is the cookbook administrator. The administrator can edit, move, or delete recipes by other authors, subject to Drive permissions. Contributors can edit, move, or delete their own recipes. Legacy recipes without an author retain their existing compatibility behavior. Viewers with Drive write access can save ratings through a dedicated operation.

## Example Record (RecipeCard)
```json
{
  "schema_version": 4,
  "id": "recipe-123",
  "title": "Chicken Curry",
  "category": "Dinner",
  "origin": "India",
  "cook_time": 45,
  "rating": 5,
  "meat_type": "Poultry",
  "pot_count": 1,
  "advance_prep": false,
  "ingredients": [{"name": "Chicken", "quantity": "500g", "prep": "Cut into bite-sized pieces.", "section": "Curry"}],
  "steps": [{"section": "Cooking", "stage": "cook", "action": "Cook the chicken over medium heat", "ingredient_ids": ["chicken"], "duration_seconds": 900}],
  "image_paths": ["main.webp"]
}
```

## Seed Data
- A master list of ingredients should be generated on the first run, including categories: Meat, Fish, Dairy, Veg, Starch.
- The default cuisine colors are `#FF9933` for India, `#0055A4` for France, and `#009246` for Italy.
- Shared category defaults: Dinner, Breakfast, Starter, Dessert, Drink, Sauce, Bread; Uncategorized fallback for missing categories.

## Uniqueness Constraints
- Each RecipeCard ID must be unique within the Google Drive root folder.
- Category names match case-insensitively and cannot contain slashes or control characters. Folder relocation must retain stable recipe and attachment IDs.
- Each ingredient name within the master ingredient table must be unique.
