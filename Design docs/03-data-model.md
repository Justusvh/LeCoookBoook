## Data Model

### RecipeCard
Represents an individual recipe document stored as a JSON file in Google Drive.
- **id** (string, required) — UUID for the recipe folder.
- **title** (string, required) — The name of the recipe.
- **origin** (string, required) — Country of origin for color-coding.
- **cook_time** (number, required) — Total time in minutes.
- **rating** (number, required) — 1 to 5 integer.
- **meat_type** (string, required) — e.g., Poultry, Beef, Vegan, Vegetarian.
- **pot_count** (number, required) — Number of pots/pans required.
- **ingredients** (array, required) — List of objects {name: string, quantity: string}.
- **steps** (array, required) — List of objects {action: string, ingredient_ids: array, heat: string, duration: number}.
- **image_paths** (array, required) — List of filenames stored in the folder.

### LocalPantry
Stored in browser LocalStorage to track user-specific inventory.
- **user_id** (string, required) — Unique device key.
- **owned_ingredients** (array, required) — List of ingredient IDs currently in stock.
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
  "ingredients": [{"name": "Chicken", "quantity": "500g"}],
  "steps": [{"action": "Cook", "ingredient_ids": ["chicken-id"], "heat": "medium", "duration": 15}],
  "image_paths": ["main.webp"]
}
```

## Seed Data
- A master list of ingredients should be generated on the first run, including categories: Meat, Fish, Dairy, Veg, Starch.
- Default origin colors: India: #FF9933, France: #0055A4, Italy: #009246.

## Uniqueness Constraints
- Each RecipeCard ID must be unique within the Google Drive root folder.
- Each ingredient name within the master ingredient table must be unique.