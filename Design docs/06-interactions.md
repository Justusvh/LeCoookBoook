## Interaction Flows
1. Adding a Recipe: User opens Add Recipe, chooses a category, and enters the title, origin, time, and ingredients. Card emoji opens a locally bundled full picker with search, category navigation, skin-tone choices, and Use default. Selecting an emoji updates the editor preview; closing or pressing Escape returns focus to the trigger. Navigation closes the picker so delayed selections cannot change a different recipe. Ratings are managed on the recipe detail page; the editor preserves an existing rating. The import prompt includes schema version 3, shared categories, and the configured pot limit. It preserves source tsp/tbsp for solids and liquids, including in prep notes and instructions, and prefers source metric amounts for larger measurements. Larger solid volumes convert to mass only with reliable ingredient-specific equivalents; known liquids use metric volumes. Unknown equivalents retain the original cup or spoon measurement without invented density or unnecessary clarification. The prompt does not invent spoon equivalents from source weights. Legacy imports without a category use Uncategorized. Step inputs use "ING" to open ingredient selection.
2. Cooking Mode: The user selects a recipe, starts cooking, and works through a checklist of ingredients with prep notes, followed by the cooking steps. Back from the checklist returns to the recipe without recording completion. Each task has a separate panel; an adjacent ingredient list shows recipe quantities scaled to the current servings and units, and stacks below on mobile. Timed steps have a large timer panel with start/pause and minute adjustments. Screen awake shows the actual browser lock state, with hover help and an explicit unavailable state if unsupported. Finish saves the recipe in cooking history and returns directly to the recipe, including when cooking was opened via a direct link.
3. Shopping List: Users select one or more recipes and set servings. The combined ingredient checklist recalculates and saves immediately whenever a selection or serving count changes. They can also add a recipe directly from its detail page using its current servings. The first click confirms Added ✓ and stays on the recipe. Clicking Added ✓ opens the list if the recipe snapshot and servings already match; changing either makes the next click add or update those amounts first. Revisited recipes recognize an existing matching addition. Compatible quantities combine; descriptive amounts, ranges, package sizes, and incompatible measures keep their meaning. Users check off items, copy or print the list, or clear the plan. Selections and checked items save in the browser.
4. Shopping Units: The list follows Settings default units, using metric for Recipe default, retaining small dry spoon amounts. The top-right Metric / Imperial switch immediately changes the checklist, source amounts, copy, and print; its setting persists in this browser. Counts and unknown text remain unchanged, and recognized weights inside package descriptions convert. Switching units preserves checked items and the original shared recipes.
5. Default Units: Users choose Recipe default, Metric, or Imperial in Settings. Recipe default is the initial preference and shows original recipe measurements; explicit Metric or Imperial applies to recipe ingredients and cooking prep. A manual recipe swap or shopping-list switch can override the default. Changing the global default clears temporary recipe swaps and resets list units to the new preference, using metric for Recipe default, while preserving recipes, servings, and checked items.
6. Cookbook Settings: Users edit categories, origin colors, and the pot limit separately from personal preferences. Connected saves check the latest Drive file against their loaded baseline; conflicting changes are reported instead of silently overwritten. New origins receive a saved random color.
7. Category Changes: The dashboard groups recipes and offers a category filter. On an explicit author save, a changed category moves the existing recipe folder and keeps recipe/photo IDs. Connecting or browsing reads legacy and categorized layouts without moving data.
8. Dietary Filtering: Selecting Vegetarian also checks Vegan by default. Each checkbox can then be adjusted independently, so Vegetarian alone matches Vegetarian recipes and Vegan alone matches Vegan recipes. Cards and detail pages display only the saved classification, so Vegan recipes show only Vegan, with the original meat_type stored unchanged. Vegetarian search still includes Vegan recipes.
9. Dashboard Filters: All six dropdowns allow multiple selections. Match any selected option within a group and every active group; empty groups impose no restriction. Time and pot count retain upper limits, while ratings retain minimum-star limits.
10. Ingredient-Aware Conversion: Recipe ingredients and cooking prep retain source tsp/tbsp in every unit mode. Larger measures use exact catalogue weight references for known solids and volume for known liquids; a US cup of plain/all-purpose flour can display approximately 120 g while a cup of stock displays approximately 237 mL. Shopping totals made entirely from dry spoons retain spoons below ¼ US cup (4 tbsp), then use weight when a reliable reference exists; explicit weight contributions keep combined totals in weight units. Dry or unknown ingredients lacking a reference retain volume measures. Original recipes remain unchanged and available through the unit controls.
11. Background Appearance: In Settings → Your preferences → Background, users choose Default, Christmas, or Easter from a visual radio grid. Visibility (0–100%) fades the image into the theme background and Saturation (0–150%) adjusts color, with 0% grayscale and 100% original color. Image, slider, and theme changes preview immediately. Leaving Settings without saving restores the saved selection and appearance. Reset previews the configured background (currently Default), 100% visibility, and theme-default saturation (88% light, 82% dark); Save Settings persists the choice or reset only in this browser. App and cooking backgrounds use the selected built-in image or its matching Drive override without changing image files or shared settings.
12. Recipe Sections and Advance Prep: Type a section title on ingredient or step rows, reusing suggestions to group adjacent rows. Preserve row order and global step numbers when displaying sections; show the current step's section in cooking mode and group only ingredients with prep notes in its checklist. Requires advance prep enables a clock badge and a notice with optional source timing. Clearing the note or disabling the flag removes the stored note. Schema 3 JSON supports these fields and distinct component ingredient amounts; legacy imports remain supported. Section names alone never enable advance prep.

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
