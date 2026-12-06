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
- **ingredients** (array, required) — List of objects with a plain ingredient name, quantity, optional ID, and optional free-text `prep` note. Cooking Mode uses the amounts and prep notes to build the opening checklist. Pantry matching uses the plain ingredient name.
- **steps** (array, required) — Ordered actions with ingredient IDs, heat, duration in minutes, and an optional `stage` of `prep`, `cook`, or `finish`. Set duration to 0 for steps without a timer. Use an empty array when the prep checklist covers the entire recipe.
- **image_paths** (array, required) — List of attached image filenames or image URLs. Device-only recipes can store pasted or uploaded photos inline until saved to Drive.

### LocalPantry
Stored in browser LocalStorage to track user-specific inventory.
- **user_id** (string, required) — Unique device key.
- **items** (array, required) — Pantry entries with an ingredient ID, name, category, unit, and optional quantity. A blank quantity means on hand with no tracked amount, and zero means out of stock. Empty items stay in the pantry until explicitly deleted. Changes save immediately in the browser.
- **owned_ingredients** (array, retained for compatibility) — List of in-stock IDs derived from `items`. Older pantries with only this list are loaded as items without tracked quantities.
- **cooked_history** (array, required) — List of recipe IDs cooked by the user.

## Relations
- RecipeCard is the source of truth for all users. Pantry is specific to the browser instance. When a RecipeCard is deleted from Drive, all local references in cooked_history should be purged.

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
