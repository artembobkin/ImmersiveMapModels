# Third-party parts

Bundled in this repository:

- `src/generator/fonts/LiberationSans-Bold.ttf`: Liberation Sans, SIL Open Font
  License 1.1, its text beside it.
- `src/palette/world/countries.bin`: made of Natural Earth's countries, public
  domain.
- `src/archive/pkg`: compiled from Rust, with `flate2`, `miniz_oxide` and
  `wasm-bindgen` in it, each under MIT or Apache 2.0.

- `dist/cli/main.mjs` and `manifold.wasm`: with `opentype.js` (MIT), `clipper2-js`
  (Boost), `earcut` (ISC) and `manifold-3d` (Apache 2.0) in them, their licences in
  `dist/cli/LICENSES.txt`.

Downloaded on the first run, under their own licences: `@napi-rs/canvas` (MIT) and,
where there is none, Node.js (MIT).

Used over the network while a building is modelled:

- the buildings' outlines are OpenStreetMap's, © OpenStreetMap contributors, ODbL;
- photos keep their authors' licences. Each one used is credited in the model's
  `credits.json`, which is published with it;
- the view from above is only looked at and never published. Those it is owed to
  are named on the picture.
