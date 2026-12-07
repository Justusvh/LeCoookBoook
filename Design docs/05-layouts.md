## Global Shell
- Header Height: 64px.
- Content Max Width: 1200px.
- Gutters: 24px (desktop), 16px (tablet), 8px (mobile).
- Vertical Spacing Scale: 8px, 16px, 24px, 32px, 48px.

### Dashboard Layout
- FilterBar: Horizontal row at top, 16px gap between filters.
- Filter dropdowns: Checkboxes support multiple selections with clear-selection actions. Match any selected option within each filter and every active filter group. Time and pot count show Up to limits; ratings show minimum stars.
- Grid: 4 columns (desktop), 3 columns (tablet), 1 column (mobile).
- Grid Gap: 24px.
- Card dimensions: Min-height 300px, responsive width to container.
- Category groups: A small heading and horizontal separator above each nonempty group, retaining the selected grid/list layout within every group.

### RecipeDetail Layout
- Header: Transparent toolbar with back arrow/Recipes left and author Edit action right. Individual button surfaces retain contrast without a shared background box.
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
- Card emoji uses a preview button that opens the full searchable emoji picker in a modal, with category navigation, skin-tone choices, and a Use default action. The picker fits mobile screens and follows the selected theme.
- Ratings remain on the recipe detail page. The editor preserves the existing rating and does not show a rating field.

### Settings Layout
- Shared Cookbook controls and Your preferences occupy separate cards, with a clear indication of Drive-shared versus device-only saving.
- Cookbook includes a category list, maximum pot count, and origin colors. Personal preferences include appearance, default servings, and default units.
- Background sits under Your preferences with a visual radio grid for Default, Christmas, and Easter, followed by Visibility (0–100%) and Saturation (0–150%) sliders, current percentage labels, and Reset. Image and appearance choices preview immediately; Save Settings stores them only in this browser. The grid wraps to fit mobile widths and keeps labels visible.
- Categories use individual name rows with a remove icon and an Add category button, matching the origin controls. Add and remove actions take effect when Save Settings is pressed; duplicate, empty, invalid, and reserved names receive field validation.

### CookingMode Layout
- Full screen fixed overlay.
- Centered content: 80vh height.
- TimerWidget: 128px diameter circle UI with central timer text.
- Controls: Bottom row with 64px tall buttons (Back, Next).

### Responsive Reflow Rules
- Desktop (1280px+): Grid items scale 4 per row, sidebar navigation.
- Tablet (768-1024px): Grid items 3 per row, text elements scale down by 10%.
- Mobile (<768px): Navigation converts to hamburger menu, grid items stack 1 per row, image aspect ratio forces 16:9.
