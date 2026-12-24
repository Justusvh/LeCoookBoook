# Vendored browser libraries

These pinned upstream files support the recipe emoji picker and invite QR codes without a build step or runtime CDN dependency. JavaScript and JSON are unchanged. The English data file is renamed from `en/emojibase/data.json` to `en.json`. Source maps are omitted.

| Package | Local files | License | Source |
| --- | --- | --- | --- |
| emoji-picker-element 1.30.0 | [picker.js](emoji-picker-element-1.30.0/picker.js), [database.js](emoji-picker-element-1.30.0/database.js) | [Apache-2.0](emoji-picker-element-1.30.0/LICENSE) | [Repository and API](https://github.com/nolanlawson/emoji-picker-element), [pinned npm archive](https://registry.npmjs.org/emoji-picker-element/-/emoji-picker-element-1.30.0.tgz) |
| emoji-picker-element-data 1.9.0 | [en.json](emoji-picker-element-data-1.9.0/en.json) | [Apache-2.0](emoji-picker-element-data-1.9.0/LICENSE) | [Repository](https://github.com/nolanlawson/emoji-picker-element-data), [pinned npm archive](https://registry.npmjs.org/emoji-picker-element-data/-/emoji-picker-element-data-1.9.0.tgz) |
| qrcode-generator 2.0.4 | [qrcode.mjs](qrcode-generator-2.0.4/qrcode.mjs) | [MIT](qrcode-generator-2.0.4/LICENSE) | [Repository](https://github.com/kazuhikoarase/qrcode-generator), [pinned npm archive](https://registry.npmjs.org/qrcode-generator/-/qrcode-generator-2.0.4.tgz) |

Archives were verified against npm registry SHA-512 integrity values before extraction. `picker.js` imports the adjacent `database.js` as its sole module dependency. The app supplies the local JSON URL when it opens the picker. Git checkout settings preserve upstream file bytes.

The picker uses native emoji rendering and IndexedDB. Its platform detection filters glyphs based on browser and operating system support. The English dataset includes search terms, categories, skin tones, and joined sequences.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `emoji-picker-element-1.30.0/picker.js` | 72,211 | `1cf1e2a50edb4358fec9bc724083179993b37e9dfb823987b119729f48e82a1d` |
| `emoji-picker-element-1.30.0/database.js` | 30,171 | `4433d01e02a3d387fcac611d1b61464d41596834235573eb89ed7d1b6968f264` |
| `emoji-picker-element-data-1.9.0/en.json` | 441,321 | `916e7ea441746738fac1898f8b64d0b1b7366beb6a285e059718dbc4bad91ab8` |
| `qrcode-generator-2.0.4/qrcode.mjs` | 51,907 | `ea91d7118a5395289170da848b7c6758b996163bfbccf312591ab65a4911b7c0` |
