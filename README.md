# Le CoookBoook

A shared cookbook for the dishes you want to make again. Find something for dinner, adjust it for the people at your table, and keep the recipe handy while you cook.

**[Open Le CoookBoook](https://justusvh.github.io/LeCoookBoook/)**

## Find, shop, and cook

You can browse recipes, plan your shopping, and cook along without signing in.

- **Find a recipe.** Browse **Family favourites** for the approved collection and **Experimental** for recipes awaiting approval. Tap the heart on any recipe to save it to **Favourites**. Search and filters work in each tab.
- **Plan portions and shop.** Adjust the servings on a recipe, then select **Add to shopping list** to use those amounts. The list combines ingredients from multiple recipes into one checklist you can copy or print.
- **Cook step by step.** Select **Start coooking** to see what to prep, then follow the instructions with the ingredients and timers for each step.

In **Settings → Your preferences**, choose your default servings, units, and appearance. Sign in with Google to sync your preferences and favourites across devices. Your shopping list and cooking history stay in your browser.

On iPhone, iPad, or Android, choose **Install app** when it appears to get instructions for adding the cookbook to your home screen. [In-app Help](https://justusvh.github.io/LeCoookBoook/#/help)

## Share a recipe

Open a recipe and select **Share**. Use your device’s share menu or paste the copied link into a message. Recipes saved only on this device are shared as text.

## Add a recipe

Sign in with Google and ask a cookbook admin for contributor access. In **Settings → Administration**, the admin can expand **Contributors and signed-in readers**, find your account under **Signed-in readers**, and choose **Add as contributor**. Reload after they grant access, then choose **Add Recipe** to enter a recipe by hand or use the guided JSON import.

Contributors can edit or remove recipes they created and rate shared recipes. Cookbook admins can edit any recipe, manage contributor access, and update recipe card colours.

New recipes appear in **Experimental**. A cookbook admin can open a recipe and choose **Approve recipe** to move it to **Family favourites**, or choose **Mark experimental** to move it back.

## Share recipes with St Lucia guests

As an admin, open a recipe and select **Show in St Lucia guest cookbook** to give it the `stLucia` tag. In **Settings → Administration → St Lucia guest cookbook**, create an invitation, then copy the link or download the QR code. Changing which recipes are tagged updates the collection for the existing invitation. Replacing or revoking the invitation disables its previous link and QR code.

Guests can open the invitation to browse the tagged recipes, cook, save favourites, and build a shopping list without signing in. The guest shopping list and signed-out favourites stay in their browser. Guests can use **Settings → Sync favourites** to sync their hearts with a Google account. The regular cookbook is available through its usual public link.

## Working on the project

The browser app is served by GitHub Pages. Neon runs the public catalog, Google sign-in API, and recipe storage. [Local setup and tests](docs/development.md) · [Repository map](AGENTS.md#repository-map) · [Neon rollout guide](docs/neon.md)
