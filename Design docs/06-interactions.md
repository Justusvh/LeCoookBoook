## Interaction Flows
1. Adding a Recipe: User clicks "Add New". System opens modal. User inputs Title, Country (select), Time, Rating, Ingredients. Step inputs use "ING" shortcut to trigger ingredient table popup. System auto-bundles identical ingredients.
2. Cooking Mode: User selects recipe. Clicks "Cook". Screen enters fullscreen. Displays "Prepare ingredients". Buttons: "Back", "Next" (with step count display).
3. Stock Filtering: User updates "My Ingredients" (Local Storage). Recipe view cross-references this, highlighting missing items in red text.

## Screen States
### Recipe Dashboard
- Empty: "No recipes found. Add your first recipe to get started."
- Loading: Simple pulse animation on card skeletons.
- Error: "Failed to connect to Google Drive. Check permissions."
- Success: Grid of recipe cards.

### Cooking Modal
- Empty: Not applicable.
- Loading: "Preparing your cooking station..."
- Error: "Step data corrupt."
- Success: Step instructions, ingredient list, and Timer controls.

## Keyboard/Accessibility
- Escape to close modals.
- Tab navigation follows logical flow (Form -> Submit).
- Screen readers announce cooking step changes.