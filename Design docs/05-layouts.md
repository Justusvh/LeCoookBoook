## Global Shell
- Header Height: 64px.
- Content Max Width: 1200px.
- Gutters: 24px (desktop), 16px (tablet), 8px (mobile).
- Vertical Spacing Scale: 8px, 16px, 24px, 32px, 48px.

### Dashboard Layout
- FilterBar: Horizontal row at top, 16px gap between filters.
- Category, Cuisine, and Meat filters support multiple selections. Time and pot count each show one inclusive maximum, and rating shows one inclusive minimum. Pot count thresholds reflect saved recipe counts.
- Grid: 4 columns (desktop), 3 columns (tablet), 1 column (mobile).
- Grid Gap: 24px.
- Card dimensions: Min-height 300px, responsive width to container.
- Category groups: A small heading and horizontal separator above each nonempty group, retaining the selected grid/list layout within every group.

### RecipeDetail Layout
- The transparent toolbar has a back arrow or Recipes on the left and Edit on the right for the recipe author or configured Drive folder owner. Individual buttons retain their own backgrounds for contrast.
- Rating: Five compact adjacent star buttons on recipe details, filled from the left through the selected rating. All viewers can rate, with keyboard selection, one tab stop, and disabled controls while a save is pending. The recipe header wraps to fit narrow screens.
- Layout: 2 column layout on desktop (50/50), 1 column stack on tablet/mobile.
- Left column: Image gallery and basic info.
- Right column: Ingredients with serving controls and Add to shopping list action, followed by steps.

### ShoppingList Layout
- Desktop: Recipe selection and servings beside the ingredient checklist, which updates automatically as the selections change.
- Header: A compact Metric / Imperial switch at the top right, initially following Settings default units with a metric fallback for Recipe default.
- Tablet/mobile: Selection and checklist stack in one column, with controls wrapping to fit.
- Checked items remain legible with a visible completed state.
- Print view contains the list with recipe sources and quantities in the selected unit system, with navigation and selection controls hidden.

### AddRecipe Layout
- Single column form container with 600px max-width.
- Form padding: 32px.
- Input spacing: 24px vertical between form fields.
- Category selector sits with recipe metadata and follows the shared cookbook category order.
- Ingredient and step rows have optional section-title inputs with suggestions shared across the recipe. A separate Requires advance prep checkbox enables an optional timing note. Removing a title clears that row's section; disabling advance prep clears its saved timing note.
- Card emoji uses a preview button that opens the full searchable emoji picker in a modal, with category navigation, skin-tone choices, and a Use default action. The picker fits mobile screens and follows the selected theme.
- Ratings remain on the recipe detail page. The editor preserves the existing rating and does not show a rating field.

### Settings Layout
- Shared Cookbook controls and Your preferences occupy separate cards, with a clear indication of Drive-shared versus device-only saving.
- The Cookbook section shows the category list and cuisine colors to the connected Drive folder owner. Personal preferences include appearance, default servings, and default units.
- Background sits under Your preferences with a visual radio grid for Default, Christmas, and Easter, followed by Visibility (0–100%) and Saturation (0–150%) sliders, current percentage labels, and Reset. Image and appearance choices preview immediately; Save Settings stores them only in this browser. The grid wraps to fit mobile widths and keeps labels visible.
- Categories use individual name rows with a remove icon and an Add category button, matching the cuisine controls. Add and remove actions take effect when Save Settings is pressed; duplicate, empty, invalid, and reserved names receive field validation.
- Developer appears under personal preferences with Dev: Refresh app, progress, and a retryable error. Refresh reloads current app files while preserving all saved browser data and Google authorization.

### CookingMode Layout
- Full screen fixed overlay.
- Scrollable content between the fixed header and footer. Separate opaque panels keep tasks, ingredients, and the timer readable over the selected background.
- Desktop: Task beside a 320px sidebar containing the current step's ingredient amounts and optional timer. Mobile: Panels stack in reading order.
- TimerWidget: 240px diameter circle on desktop and 216px on mobile, with large central timer text and start/pause plus minute adjustment controls.
- Header screen-awake control: Visible text and indicator distinguish On, Off, pending, and unavailable states; a tooltip explains the action or limitation.
- Prep checklist includes only ingredients with prep notes. Back on the opening screen exits to the recipe without marking it cooked.
- Prep checklist headings follow ingredient sections in their original order. Tasks show the current step section; the opening screen shows the recipe's advance-prep notice when enabled.
- Controls: Bottom row with 64px tall buttons (Back, Next/Finish).

### Responsive Reflow Rules
- Desktop (1280px+): Grid items scale 4 per row, sidebar navigation.
- Tablet (768-1024px): Grid items 3 per row, text elements scale down by 10%.
- Mobile (<768px): Navigation converts to hamburger menu, grid items stack 1 per row, image aspect ratio forces 16:9.
