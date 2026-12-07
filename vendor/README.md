# Vendored emoji picker

These pinned upstream files support the recipe emoji picker without a build step or runtime CDN dependency. JavaScript and JSON are unchanged; the English data file is renamed from `en/emojibase/data.json` to `en.json`. Source maps are omitted.

| Package | Local files | License | Source |
| --- | --- | --- | --- |
| emoji-picker-element 1.30.0 | `emoji-picker-element-1.30.0/picker.js`, `database.js` | Apache-2.0; see its `LICENSE` | [Repository and API](https://github.com/nolanlawson/emoji-picker-element), [pinned npm archive](https://registry.npmjs.org/emoji-picker-element/-/emoji-picker-element-1.30.0.tgz) |
| emoji-picker-element-data 1.9.0 | `emoji-picker-element-data-1.9.0/en.json` | Apache-2.0; see its `LICENSE` | [Repository](https://github.com/nolanlawson/emoji-picker-element-data), [pinned npm archive](https://registry.npmjs.org/emoji-picker-element-data/-/emoji-picker-element-data-1.9.0.tgz) |

Archives were verified against npm registry SHA-512 integrity values before extraction. `picker.js` imports only the adjacent `database.js`; neither requires another runtime module. The app supplies the local JSON URL explicitly rather than using the upstream CDN default.

The picker uses native emoji rendering and IndexedDB. Available glyphs depend on the browser and operating system; unsupported emoji are filtered by upstream platform detection. The English dataset includes search terms, categories, skin tones, and joined sequences.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `emoji-picker-element-1.30.0/picker.js` | 72,211 | `1cf1e2a50edb4358fec9bc724083179993b37e9dfb823987b119729f48e82a1d` |
| `emoji-picker-element-1.30.0/database.js` | 30,171 | `4433d01e02a3d387fcac611d1b61464d41596834235573eb89ed7d1b6968f264` |
| `emoji-picker-element-data-1.9.0/en.json` | 441,321 | `916e7ea441746738fac1898f8b64d0b1b7366beb6a285e059718dbc4bad91ab8` |
