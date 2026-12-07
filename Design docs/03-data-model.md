## Data Model

### RecipeCard
Represents an individual recipe document stored as a JSON file in Google Drive.
- **id** (string, required) — UUID for the recipe folder.
- **title** (string, required) — The name of the recipe.
- **origin** (string, required) — Country of origin for color-coding.
- **cook_time** (number, required) — Total time in minutes.
- **servings** (number, optional) — Original number of people the ingredient amounts serve. User adjustments change displayed amounts without changing the saved recipe.
- **rating** (number, required) — 1 to 5 integer.
- **meat_type** (string, required) — e.g., Poultry, Beef, Vegan, Vegetarian.
- **pot_count** (number, required) — Number of pots/pans required.
- **ingredients** (array, required) — List of objects with a plain ingredient name, quantity, optional ID, and optional free-text `prep` note. Cooking Mode uses the amounts and prep notes to build the opening checklist. Shopping lists match ingredient names and compatible quantity dimensions.
- **steps** (array, required) — Ordered actions with ingredient IDs, heat, duration in minutes, and an optional `stage` of `prep`, `cook`, or `finish`. Set duration to 0 for steps without a timer. Use an empty array when the prep checklist covers the entire recipe.
- **image_paths** (array, required) — List of attached image filenames or image URLs. Device-only recipes can store pasted or uploaded photos inline until saved to Drive.

### LocalShoppingList
Stored in browser localStorage, separately from shared recipes and settings.
- Recipe selections retain recipe IDs, titles, original servings, selected servings, and ingredient snapshots.
- Generated items retain the ingredient name, metric quantity, source recipes, and checked state. Display quantities are recalculated from the original ingredient snapshots; recognized amounts are combined at full precision before formatting to avoid drift when switching units.
- Compatible quantity dimensions can be summed after scaling. Different dimensions remain separate; ranges and package descriptions keep their structure, and unknown text remains unchanged. Recognized weights inside package descriptions convert with the selected units.
- A changed recipe selection or serving count immediately recalculates and saves the list. Checked items remain checked only when their calculated amount is unchanged.
- The saved shopping-list unit system follows Default units unless manually changed using the list switch. Recipe default falls back to metric (g/kg and mL/L) for the combined list. Imperial view uses oz/lb and imperial fl oz/pints, with the same system applied to checklist amounts, source amounts, copy, and print. Changing this display setting preserves checked items and the original shared recipe quantities.

### LocalSettings
- **defaultUnitSystem** stores the browser preference: Recipe default, Metric, or Imperial. An absent preference starts at Recipe default, which displays recipe measurements as written.
- Metric or Imperial converts recipe ingredients and cooking prep. Per-recipe swaps temporarily override this preference; changing Default units clears those swaps and resets the shopping list to the new default, with metric as its fallback for Recipe default.
- Default-unit changes preserve original recipe quantities, serving counts, and checked shopping items.

### LocalCookingHistory
A separate localStorage record stores the unique recipe IDs cooked on this device. Finishing a recipe saves its ID and exits cooking mode directly. Existing history is preserved during the storage transition.

## Relations
- RecipeCard is the source of truth for shared recipes. Shopping lists and cooking history are specific to the browser instance. Deleting a recipe removes its ID from local cooking history; saved shopping snapshots retain the information needed for the planned shop.

## Permissions
- Read/Write for all authenticated users with Google Drive access. No role-based restrictions.

## Example Record (RecipeCard)
```json
{
  "id": "recipe-123",
  "title": "Chicken Curry",
  "origin": "India",
  "cook_time": 45,
  "rating": 5,
  "meat_type": "Poultry",
  "pot_count": 1,
  "ingredients": [{"name": "Chicken", "quantity": "500g", "prep": "Cut into bite-sized pieces."}],
  "steps": [{"stage": "cook", "action": "Cook the chicken", "ingredient_ids": ["chicken"], "heat": "medium", "duration": 15}],
  "image_paths": ["main.webp"]
}
```

## Seed Data
- A master list of ingredients should be generated on the first run, including categories: Meat, Fish, Dairy, Veg, Starch.
- Default origin colors: India: #FF9933, France: #0055A4, Italy: #009246.

## Uniqueness Constraints
- Each RecipeCard ID must be unique within the Google Drive root folder.
- Each ingredient name within the master ingredient table must be unique.
