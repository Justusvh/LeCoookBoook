## Interaction Flows
1. Adding a Recipe: User clicks "Add New". System opens modal. User inputs Title, Country (select), Time, Rating, Ingredients. Step inputs use "ING" shortcut to trigger ingredient table popup. System auto-bundles identical ingredients.
2. Cooking Mode: The user selects a recipe, starts cooking, and works through the prep checklist and steps. At Finish, they can review what they used from the pantry, correct amounts, or mark an ingredient out of stock. They can apply the changes or finish without updating stock.
3. Pantry: Users add ingredients, optionally track amounts, and mark empty items out of stock for easy restocking. They can delete items they no longer want to track. On a recipe, the plus button beside each ingredient opens a field for the amount bought, which is added to any tracked stock. Leaving it blank marks the item on hand. Changes save automatically in their browser. Missing ingredients and short amounts never hide or block recipes.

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
