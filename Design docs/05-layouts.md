## Global Shell
- Header Height: 64px.
- Content Max Width: 1200px.
- Gutters: 24px (desktop), 16px (tablet), 8px (mobile).
- Vertical Spacing Scale: 8px, 16px, 24px, 32px, 48px.

### Dashboard Layout
- FilterBar: Horizontal row at top, 16px gap between filters.
- Grid: 4 columns (desktop), 3 columns (tablet), 1 column (mobile).
- Grid Gap: 24px.
- Card dimensions: Min-height 300px, responsive width to container.

### RecipeDetail Layout
- Header: 48px high, back arrow left, action icons right.
- Layout: 2 column layout on desktop (50/50), 1 column stack on tablet/mobile.
- Left column: Image gallery and basic info.
- Right column: Ingredients list (checkboxed) and Steps list.

### AddRecipe Layout
- Single column form container with 600px max-width.
- Form padding: 32px.
- Input spacing: 24px vertical between form fields.

### CookingMode Layout
- Full screen fixed overlay.
- Centered content: 80vh height.
- TimerWidget: 128px diameter circle UI with central timer text.
- Controls: Bottom row with 64px tall buttons (Back, Next).

### Responsive Reflow Rules
- Desktop (1280px+): Grid items scale 4 per row, sidebar navigation.
- Tablet (768-1024px): Grid items 3 per row, text elements scale down by 10%.
- Mobile (<768px): Navigation converts to hamburger menu, grid items stack 1 per row, image aspect ratio forces 16:9.