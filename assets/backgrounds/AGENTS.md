# Built-in backgrounds

**Default**, **Christmas**, and **Easter** are built-in choices in **Settings → Your preferences → Background**. Each has a source PNG, a WebP tile for the page, and a smaller `-preview.webp` image for the picker. Saved preferences and direct Drive lookups use the PNG filenames.

[app.js](../../frontend/app.js) defines the picker choices and applies the selected image. [config.js](../../frontend/config.js) sets the default filename, and [styles.css](../../frontend/styles.css) supplies the initial fallback image. In direct Drive mode, [recipeService.js](../../frontend/recipeService.js) can supply an image with the same filename from the shared Drive `backgrounds` folder.

Add new built-in choices to the picker and their WebP files to the [Pages file list](../../scripts/stage-pages.cjs). See the [development guide](../../docs/development.md#personal-preferences-and-backgrounds) for appearance and reset behavior.
