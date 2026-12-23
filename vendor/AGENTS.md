# Vendored emoji picker

- [emoji-picker-element-1.30.0](emoji-picker-element-1.30.0/AGENTS.md) contains the browser component and its IndexedDB module.
- [emoji-picker-element-data-1.9.0](emoji-picker-element-data-1.9.0/AGENTS.md) contains the English emoji dataset.

The [vendor README](README.md) records upstream archives, licenses, and checksums. [emojiPicker.js](../frontend/emojiPicker.js) loads the packages on demand. [`.gitattributes`](.gitattributes) preserves the upstream file bytes in Git checkouts.

When updating a pinned version, update the paths in `emojiPicker.js`, the [Pages file list](../scripts/stage-pages.cjs), and these folder guides. Record the new archive, license, sizes, and checksums in the vendor README.
