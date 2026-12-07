## Interaction Flows
1. Adding a Recipe: User opens Add Recipe, chooses a category, and enters the title, origin, time, rating, and ingredients. The import prompt includes schema version 2, shared categories, and the configured pot limit. It prefers metric amounts supplied by the source, ingredient-specific mass equivalents for solids, and metric volumes for liquids; it does not apply water density to every cup measure. Legacy imports without a category use Uncategorized. Step inputs use "ING" to open ingredient selection.
2. Cooking Mode: The user selects a recipe, starts cooking, and works through the prep checklist and steps. Finish saves the recipe in cooking history and returns directly to the recipe.
3. Shopping List: Users select one or more recipes and set servings. The combined ingredient checklist recalculates and saves immediately whenever a selection or serving count changes. They can also add a recipe directly from its detail page using its current servings. The first click confirms Added ✓ and stays on the recipe. Clicking Added ✓ opens the list if the recipe snapshot and servings already match; changing either makes the next click add or update those amounts first. Revisited recipes recognize an existing matching addition. Compatible quantities combine; descriptive amounts, ranges, package sizes, and incompatible measures keep their meaning. Users check off items, copy or print the list, or clear the plan. Selections and checked items save in the browser.
4. Shopping Units: The list follows Settings default units, using metric for Recipe default, including converted spoon amounts. The top-right Metric / Imperial switch immediately changes the checklist, source amounts, copy, and print; its setting persists in this browser. Counts and unknown text remain unchanged, and recognized weights inside package descriptions convert. Switching units preserves checked items and the original shared recipes.
5. Default Units: Users choose Recipe default, Metric, or Imperial in Settings. Recipe default is the initial preference and shows original recipe measurements; explicit Metric or Imperial applies to recipe ingredients and cooking prep. A manual recipe swap or shopping-list switch can override the default. Changing the global default clears temporary recipe swaps and resets list units to the new preference, using metric for Recipe default, while preserving recipes, servings, and checked items.
6. Cookbook Settings: Users edit categories, origin colors, and the pot limit separately from personal preferences. Connected saves check the latest Drive file against their loaded baseline; conflicting changes are reported instead of silently overwritten. New origins receive a saved random color.
7. Category Changes: The dashboard groups recipes and offers a category filter. On an explicit author save, a changed category moves the existing recipe folder and keeps recipe/photo IDs. Connecting or browsing reads legacy and categorized layouts without moving data.
8. Dietary Filtering: Vegetarian includes Vegetarian and Vegan recipes; Vegan includes only Vegan recipes. Vegan cards and detail pages show both labels, with the original meat_type stored unchanged.
9. Ingredient-Aware Conversion: Recipe ingredients, cooking prep, and shopping lists use curated known-ingredient mass equivalents for recognized solids and volume for liquids or unknown densities. A US cup of plain/all-purpose flour can display approximately 120 g while a cup of stock displays approximately 237 mL. The original recipe values remain available through the existing unit controls.

## Screen States
### Recipe Dashboard
- Empty: "No recipes found. Add your first recipe to get started."
- Loading: Simple pulse animation on card skeletons.
- Error: "Failed to connect to Google Drive. Check permissions."
- Success: Category groups of recipe cards, honoring category and other filters.

### Cookbook Settings
- Offline: Save cookbook configuration on this device, with shared settings cached separately for each configured Drive folder.
- Connected: Save cookbook configuration to the shared root JSON and personal preferences only in this browser.
- Error: Show invalid configuration, unsupported schema, remote conflicts, and write failures without claiming the save succeeded.

### Cooking Modal
- Empty: Not applicable.
- Loading: "Preparing your cooking station..."
- Error: "Step data corrupt."
- Success: Step instructions, ingredient list, and Timer controls.

### Shopping List
- Empty: Prompt to select recipes; the checklist appears automatically as recipes are selected.
- Updated plan: Immediately display and save revised quantities after recipe selections or servings change.
- Error: Explain storage or clipboard failures without claiming the action succeeded.
- Success: Ingredient checklist with source recipes, quantities, and completion count.

## Keyboard/Accessibility
- Escape to close modals.
- Tab navigation follows logical flow (Form -> Submit).
- Screen readers announce cooking step changes.
