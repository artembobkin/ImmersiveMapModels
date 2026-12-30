# New York house recipes

Use this tool for stylized, typical New York housing. The agent writes a
recipe or derives designs from OpenStreetMap footprints, reviews the
result and shows it in chat. All design commands work locally. For a
portrait of a particular real building use the building workflow.

## Survey a district

Use a district for continuous coverage, including narrow or irregular lots,
courtyards, wings and stepped towers. Give a simple boundary in latitude,
longitude order. The centre of each footprint's bounding box determines
which district contains it. Keep the same name for later revisions.
Replace the example coordinates with those of the requested district.
A new survey on a finished street can return only protected buildings.

```sh
./immersive nyc_area_survey '{"name":"east-side","boundary":[[40.7178,-73.9915],[40.7193,-73.9915],[40.7193,-73.9892],[40.7178,-73.9892]]}'
./immersive nyc_area '{"name":"east-side"}'
./immersive nyc_area_view '{"name":"east-side","at":[40.71854,-73.99028],"zoom":15,"radius":150}'
./immersive nyc_area_view '{"name":"east-side","at":[40.71854,-73.99028],"radius":80,"yaw":54,"pitch":24}'
./immersive nyc_area_publish '{"name":"east-side","check":true}'
```

Run `start` with the supplied key first. The survey saves complete OSM
outlines, streets, public replacement marks and model reservations. A survey
can intersect up to 128 source tiles at zoom 15. Use `refresh:true` to
update cached data. Omit the boundary to reuse the saved polygon.
The survey also fetches [NYC Building Footprints](https://data.cityofnewyork.us/d/5zhs-2jue)
and [PLUTO](https://data.cityofnewyork.us/d/64uk-42ks) for construction
year, use, height and floors. Use `city:false` for an OSM-only survey.
Credit [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
and NYC Open Data when sharing a survey based on both sources.

`nyc_area` builds the district offline. It chooses shared styles from
local evidence such as construction period, use, materials and dimensions.
Check representative streets against photos, including the window rhythm,
shops, fire escapes and rooflines. The styles are approximate. Update
shared variants under `src/architecture/area/` when a type is missing.
Keep individual models, bridges and structures outside the task intact.

At zooms 13 and 14 the district leaves the ordinary light blocks intact.
All surveyed models appear from zoom 15. Subtle material colours and window
grids give way to more contrast at 16 and street details at 17. The
`detail` section of `coverage.json` counts buildings, triangles and bytes
for the entire district at each zoom. A single view uses a subset of them.

Keep `work/nyc/NAME.area/` together. Read `coverage.json` for protected
and excluded objects and investigate missing source records before
claiming complete coverage. Use `buildings.json` to find a model, its
OSM outlines, placement and style. The preview uses the finished tiles
in `preview.tiles/`. Inspect both PNGs from each `nyc_area_view`.
Use `at` and a radius in metres up to 500, or `osm` such as
`"way/250267807"` to isolate a surveyed building. Adjust `zoom` (15 to 17),
`yaw` and `pitch` in degrees, `darkness` (0 to 1) and `size` (320 to 2048).

The offline check compares each model against the preview at every
exported zoom. Older five-level exports remain readable.
Only after approval, publish the district and check it on the public map.

```sh
./immersive nyc_area_publish '{"name":"east-side"}'
./immersive nyc_area_verify '{"name":"east-side"}'
```

The site validates bounded IMNA packets against the original geometry and
checks ownership. Each packet carries full zoom pyramids. An interrupted
upload can resume by repeating the same command. The public map switches
only when every packet is present. Keep `map.receipt.json` for updates.
The verification reads back all published model bytes and checks every
replacement at zooms 15, 16 and 17. It writes `verified.json` and prints
a map link. If caches are still updating, repeat verification after about
20 seconds. Use `nyc_area_remove` with the name only on explicit request.

## Survey a block

```sh
./immersive nyc_block '{"name":"williamsburg","at":[40.7174,-73.9578],"radius":85,"limit":24,"size":1650,"viewer":"ru"}'
./immersive nyc '{"name":"williamsburg","yaw":145,"pitch":32,"darkness":0.55}'
```

Give a New York City centre in latitude, longitude order. The default radius
is 65 m (10 to 300), the limit is 24 houses (1 to 48). To follow a single
street, add its exact map name as `street`. The map's z15 buildings give
footprints, heights and model marks. The road and POI layers give street
directions and evidence of ground floor shops. Credit © OpenStreetMap
contributors when sharing the results.

The planner uses nearly rectangular lots without courtyards, other volumes
or existing models. It picks an accessible street frontage, leaves space
at the edges and treats shared walls as party walls. Measured heights
guide the floor count. The planner suggests shared facade recipes by width,
height and street access. The OSM id gives a stable finish. A shop needs
a nearby shop POI on the lot. Add fire escapes, balconies and roof equipment
when representative views of the row support them.

Compare a few typical fronts with street imagery. Look for the proportions
of the openings, entrance level, cladding, cornice and exterior stairs.
Reuse a few recipes along a street. The three local studies below include
all 18 facade variants used in South Williamsburg plus a gallery design.
The houses in the studies are approximate and have no map coordinates.

| Recipe | Features |
| --- | --- |
| `examples/williamsburg.nyc` | Raised entrances, brick walk-ups, paired windows and gallery balconies |
| `examples/williamsburg-rows.nyc` | Six narrow lots with stoops, garden levels and fire escapes |
| `examples/williamsburg-avenue.nyc` | Shops, a loft and newer apartment buildings on wider lots |

After `start`, `nyc_references` looks up archive photos and selected OSM
tags by exact building id. It writes local notes to `NAME.references.json`.
Use `refresh:true` for a fresh lookup. An empty photo list means no matches,
and `null` means no answer. The notes stay separate from the map project.

```sh
./immersive nyc_references '{"name":"williamsburg"}'
./immersive nyc '{"name":"reviewed","from":"williamsburg","viewer":"ru"}' --file recipe=work/nyc/picked.nyc
```

To keep only some of the survey, put the chosen boxes and their styles
in `picked.nyc`. Give `from` once, with a new name. Keep the box ids, widths
and depths. The generator copies the original sites with their heights,
orientation and party walls. Later builds use the new name alone.

Keep `work/nyc/NAME.nyc` and `NAME.project.json` together. Edit the recipe
and rebuild with `nyc` using its existing name. Every box keeps its id, lot
dimensions, front centre and orientation. The project file associates each
box with one OSM way or relation. A new survey of the same name replaces
these files, so use a new name for a different study.

## Place the block on the map

Build and inspect the block locally. The PNG, HTML viewer and GLBs work
from this repository alone. To see the level of detail used by the map,
render both sides with `mapDetail:true`. The offline publication check
compares the recipe, survey and every finished cell in `NAME.tiles/`.
It needs no key, writes no files and sends nothing.

```sh
./immersive nyc '{"name":"williamsburg","mapDetail":true,"yaw":-20,"pitch":18}'
./immersive nyc '{"name":"williamsburg","mapDetail":true,"yaw":145,"pitch":32}'
./immersive nyc_publish '{"name":"williamsburg","check":true}'
```

Only when asked to publish, use the key saved by `start`. Then verify
the result against the public building tiles and give the person the
map link. If the map cache is still catching up, retry `nyc_verify`
after about 20 seconds. A failed verification does not trigger a write.

```sh
./immersive nyc_publish '{"name":"williamsburg"}'
./immersive nyc_verify '{"name":"williamsburg"}'
```

The local generator compiles the surveyed buildings for every map zoom.
The site receives finished geometry and the minimum placement data needed
to check it. Recipes, local comments, reference photos and generator code
stay on this computer. A new house style using the same rendering format
needs only an update to ImmersiveMapModels. Older clients that send JSON
recipes must update and rebuild locally before publishing.

The binary IMNY v1 upload starts with `IMNY`, a little-endian uint32
manifest length and a UTF-8 JSON manifest. It identifies the block, the
OSM lots, their dimensions and orientation, and the size and address
of each MVT fragment that follows. The entire upload fits in 16 MiB.
The site validates geometry, ownership, original lots and existing models.
An individual model takes precedence over a typical house.
Every fragment is stored before the map switches to a new revision.

Keep `NAME.map.receipt.json` for verification, updates and removal.
The receipt identifies the exact submission by SHA-256. The next update
includes the previous revision to protect against concurrent changes.
Only when asked to remove a publication, use `nyc_remove` with the same
name. The local project stays editable.

Open the published block on a Mac from the Models repository.

```sh
../../Engines/ImmersiveMap/Tools/BuildingPreview/launch.sh "$PWD/work/nyc/williamsburg.tiles" --server
```

The launcher replaces the previous viewer and opens
`work/nyc/williamsburg.server.app`. It reads the local tiles once to frame
the views and identify the selected houses. The resulting app stores only
the framing, name and selection. Swift loads each building tile from
`/buildings/2/{z}/{x}/{y}.mvt`, the same source as the rest of the map.

Command-Option-1 through Command-Option-7 move to the same view at zooms
11 through 17. On the map, zooms 11 and 12 show whole blocks. From zoom 13
a house needs 4.5 square pixels for its roof and one short wall together,
0.9 pixels across its shorter side and 1.1 pixels of height in a 512-pixel
Mercator tile. A house below these limits stays in the block, without a
separate model or replacement mark. Zooms 15 through 17 include all
houses. Closer views keep zoom 17.

From zoom 15 every surveyed house keeps its place, including when more
blocks are published in the same tile. The following detail budgets apply
to individual block recipes. The triangle count includes every
repetition, even for details that share the same mesh.

| Zoom | Individual houses | Triangles per house | Placements per house | Houses per tile |
| --- | --- | ---: | ---: | ---: |
| 13 | Larger houses, light roofs, painted windows and entrances | 28 | 14 | 1280 |
| 14 | Painted facades with cornices and roof silhouettes | 50 | 25 | 640 |
| 15 | Simple openings, awnings and steps | 224 | 72 | no cap |
| 16 | Rounded edges, recessed openings and roof details | 768 | 160 | no cap |
| 17 | Dressed window reveals, sash rails, parapets and fire escapes | 1536 | 288 | no cap |

Trim is simplified first. If the model still exceeds either limit, a
complete painted facade with the same storeys and night lights takes its
place. A surveyed house uses its footprint's existing shadow. At zooms
15 through 17 one painted grid per floor height covers the back and each
windowed side. The smaller details on the street face use shared forms.
Order within each form follows the same spatial cells as the renderer.

Swift admits at most 150,000 triangles, 32,768 placements, 512 forms and
4 MiB of placement and prototype data per tile for instancing. Over this
limit it uses the painted geometry already in the tile. The shared frame
limits for these houses are 320,000 triangles, 65,536 placements and
1,024 instanced draw calls. The count reserves both shadow passes when
needed and allows for groups split by visibility. Visible tiles come
first, nearest first within each group. If a tile no longer fits, its
ordinary buildings remain visible. Independent landmarks keep drawing.

Command-I toggles frame statistics. Command-6 starts or stops an 18-second
flight from the overview to the street. Command-B hides or shows the
selected models in the same tiles. Complete the route in both states to
compare frames submitted to Metal. This compares drawing with the same
source and cache. Changing the lighting, labels or window size resets the
comparison. The viewer keeps the last sample visible while idle.
A selection spanning multiple projects opens with statistics visible.

## Build and review

```sh
./immersive nyc '{"name":"orchard","check":true}' --file recipe=examples/orchard.nyc
./immersive nyc '{"name":"orchard","viewer":"en"}' --file recipe=examples/orchard.nyc
./immersive nyc '{"name":"orchard","yaw":0,"pitch":0}'
./immersive nyc '{"name":"orchard","yaw":145,"pitch":30,"zoom":15}'
./immersive nyc '{"name":"brooklyn","size":1600,"viewer":"ru"}' --file recipe=examples/brooklyn.nyc
./immersive nyc '{"name":"brooklyn","zoom":12}'
./immersive nyc '{"name":"brooklyn","zoom":13,"viewer":"ru"}'
./immersive nyc '{"name":"brooklyn","at":[40.685,-73.994],"bearing":0,"viewer":"ru","darkness":0.55}'
./immersive nyc '{"name":"brooklyn","zoom":12,"darkness":1}'
./immersive nyc '{"name":"widths","yaw":-12,"pitch":12}' --file recipe=examples/widths.nyc
./immersive nyc '{"name":"variants","viewer":"ru","yaw":-9,"pitch":12}' --file recipe=examples/williamsburg.nyc
./immersive nyc '{"name":"variants","focus":["c","d","e"],"mapDetail":true,"yaw":0,"pitch":7}'
```

Put new recipes under `work/nyc/` or pass their text as the JSON field
`recipe`. Use a different project `name` for each design. The default name
is `street`. With no recipe the command rebuilds the saved source of that
name. With a recipe it replaces that design on a successful build.
`check:true` compiles all six levels and reports the counts without writing.

Open the printed PNG. Review the street, free ends, roof, rear and joins.
`yaw` in degrees runs from -360 to 360, with 0 facing the street, 90 from
the right, 180 from the rear. `pitch` runs from 0 at street level to 90
directly above. Defaults are -29 and 24. `size` is image width in pixels,
320 to 2048, default 1200. `zoom` selects a preview from 12 to 17, default 17.
Use `darkness` from 0 (day) through 0.55 (evening) to 1 (late night).
It affects only the preview. The map applies its own lighting at render time.
Inspect the result again after edits.

For a close-up, use `focus` with a box id or a list of ids. A surveyed
view faces the first selected lot. The neighbours still determine which
walls are blind. Use `mapDetail:true` at zooms 13 through 17 to inspect the
geometry under the map budgets. Either option produces a PNG only and
leaves the project, viewer and meshes alone. Omit `viewer`, `check` and `at`.

An optional `viewer` of `"en"` or `"ru"` also writes a portable HTML copy
for offline inspection with WebGL 2. Drag to orbit, Shift-drag to move,
use the wheel or +/- to magnify. The viewer opens at the requested level.
The six zoom buttons keep the camera in place so you can compare the
facades. Switch between day, evening and night, change the sun direction,
toggle relief on levels 14 to 17 or read the recipe. The HTML contains one
copy of each image and one table of instanced forms for all six levels.
It is a snapshot. Request it again when revising a design. The regular PNG
preview works without a GPU.

## Language, version 1

```js
nyc(1)
recipe("market", "tenement", {
  wall: brick("clay"),
  street: facade("sash", "auto"),
  ground: shop("left", "jade"),
  escape: "center",
  cornice: "brackets",
  roof: flat("tank", "bulkhead"),
  sides: "windows"
})
box("corner", "market", { width: 12, depth: 15, floors: 5 })
box("middle", "market", { width: 8, depth: 12, floors: 4 })
box("end", "loft", { width: 15, depth: 18, floors: 6, step: 1 })
```

Start with `nyc(1)`. Use `recipe(name, preset, { ... })` to define a reusable
style before its first use. All style fields are optional. Use
`box(id, name, { width, depth, floors })` to place it. A box can also use a
preset directly. Only these declarations, the constructors below, decimal
numbers, double-quoted names, optional semicolons, trailing field commas
and // comments are understood. No JavaScript runs. Names and IDs start with
a lowercase ASCII letter and use a-z, digits, _ or - up to 48 characters.
Keep project names portable to Windows. Each box ID is unique and seeds
the tints of its rooms and any automatic wall colour.

| Preset | Street and ground floor | Roof and sides |
| --- | --- | --- |
| `tenement` | Brick, sash windows, left shop door, jade awning, central escape | Brackets, tank and bulkhead, blank sides |
| `brownstone` | Cocoa stone, arches, right stoop | Stepped cornice, chimney, blank sides |
| `loft` | Cream brick, factory windows, left lobby | Plain cornice, bulkhead, side windows |
| `rowhouse` | Red brick, double-hung windows, raised left entrance with a lower door | Brackets, chimney, blank sides |
| `modern` | Light smooth walls, tall casements, left lobby | Plain cornice, bulkhead, blank sides |

### Style fields

- `wall`, `base` and `top` take `brick(tint)`, `stone(tint)` or `smooth(tint)`.
  Use `base` for the street plinth and `top` for the uppermost storey.
  A bare tint for `base` gives a smooth finish. Tints include six-digit
  sRGB hex such as `"#a44337"`, `"auto"`, `"clay"`, `"cherry"`, `"cocoa"`,
  `"sand"`, `"cream"`, `"sage"` and `"slate"`. Use them directly for
  `trim`, `frames`, `crown` and `ironwork`.
- `street` takes `facade(window, bays)`. Choose `"sash"`, `"arch"`,
  `"factory"`, `"hung"` (four panes), `"one-over-one"` (two panes)
  or `"casement"` (tall paired windows). Leave bays out, use `"auto"`,
  or give a whole number 2 to 14. After 0.36 m at each end, each bay
  needs 1.94 to 5.5 m. The minimum is 2.5 m for factory glazing and
  1.44 m for the narrow hung and one-over-one windows. Set `baseBays`
  to 2 through 14 for a different ground floor grid (1.44 to 5.5 m per bay).
- `ground` takes `stoop(door)`, `garden(door, lower)`, `lobby(door)` or
  `shop(door, awning)`. Door is `"left"` or `"right"` facing the building.
  A lobby can use `"center"` with an odd number of bays. A garden entrance
  is raised 1.86 m, with a lower door `"near"` or `"far"` (default) from
  the steps, or `"none"` for windows only. Awning is `"jade"`,
  `"tomato"`, `"blue"`, `"honey"` or `"none"` (also if omitted).
- `escape` places a zigzag fire escape on adjacent bays. Choose `"left"`,
  `"center"`, `"right"` or `"none"`. Use `"staggered"` for alternating
  landings on a facade of at least three bays and three floors.
- `balcony` takes `balconies(position, first, last)` with `"left"`,
  `"center"`, `"right"` or `"full"`. The optional range counts from
  floor 1 at street level and defaults to floor 2 through the last floor
  below any setback. Set `escape` to `"none"` when using balconies.
- `cornice` is `"brackets"`, `"steps"` or `"plain"`.
- `roof` takes `flat()` with any combination of `"tank"`, `"chimney"` and
  `"bulkhead"`, once each.
- `sides` is `"windows"` or `"blank"`. A wall touching the next box is
  always blank for its full extent. The rear always has windows.

### Box fields

Give 1 to 12 boxes in street order from left to right for a free design. Width is 6 to 32 m,
depth 8 to 32 m, floors 2 to 10 including the ground floor. `gap` is zero
by default. Give 1 to 12 metres to leave space before a subsequent building.
`step` recesses 1 to 3 upper floors by 1.8 m. Keep at least two floors below
them and set `escape` to `"none"` on this style. A fire escape needs a
continuous street wall. Round corners occur only on free ends.
An optional `height` in metres (6 to 46) sets the roof height of a design
with plausible floor heights. Surveyed boxes always use their site data.

## Six local design views

Choose each house once. All levels share the lot, storeys, upper setback,
bay centres, entrance side and colours. Only the representation changes.

| Zoom | What the local constructor draws |
| --- | --- |
| 12 | Painted windows, storefronts, doors and awning colours. No roof equipment. |
| 13 | The painted facades plus cornices, entrance details and a simple water tank where specified. |
| 14 | Flat window panes, masonry, stepped entrances, awnings, fire escapes and roof equipment. |
| 15 | Frames, rails and recessed openings where the budget permits. |
| 16 | Rounded edges, window trim, stairs, finer metalwork and rooftop details. |
| 17 | Lower sashes and projecting meeting rails for a close view of the street. |

Both distant levels stay within 50 visible triangles per house. The rear
has its own window grid. Free ends follow `sides`, party walls stay blank.

The room address depends on the house seed, facade, bay and storey. A pane
and the corresponding window on a painted wall use the same address and
shape. The map's residential lights select groups of neighbouring windows.
Shop fronts and stairwells follow their own lamps. Time of day changes
neither the recipe nor the tile.

## Output

In `work/nyc/`, each `name.z<zoom>.glb` contains a named node per house.
Its children use `EXT_mesh_gpu_instancing` (required). Meshes with different
colours or materials can share one set of positions, normals and indices.
Coordinates are metres, +X along the street, +Y up, +Z towards the viewer
from the street facade. Ordinary per-house budgets apply. The compiler
keeps the same bays on the facade meshes, dropping secondary trim and then
simplifying openings and roof equipment as needed.

At 12 and 13 the PNG renderer paints windows from two vertex attributes
in the GLB. `_GRID` is a pair of coordinates in bays
and storeys. `_WINDOW` holds four normalized bytes, the map's window shape
byte (width, height and arch flag) followed by the sRGB glass colour.
At 14 to 17 a physical pane uses `_WINDOW` with marker 0x30 and the shape
byte, plus `_ROOM` (a pair of coordinates per instance). The primitive's
`extras.lamp` selects the lighting rule. A general glTF viewer that ignores
these attributes will omit painted windows and night lighting. The HTML
uses the same data directly from the instance table.

Keep `nyc-v1-masonry.png` and `nyc-v1-normal.png` beside the GLBs. Every
project uses the same two 256 x 256 images. Both surfaces use repeat sampling
at a fixed scale (0.86 m for brick on `rowhouse` and `modern`, 2.4 m for
brick on the other presets and 4.8 m for stone) with different relief
strengths. Tint comes from linear vertex colours. Only zooms 14 to 17 use
the images. A viewer that only receives the GLB cannot fetch the two images.

## Local building tiles in Swift

Supply `at: [latitude, longitude]` to write `name.tiles/manifest.json` and
`buildings/2/{z}/{x}/{y}.mvt` at a house's visible zooms from 13 to 17. The point is the centre
of the street frontage. `bearing` turns the street's +X axis clockwise
from east. The default 0 puts the fronts to the south. Each house belongs
to the tile containing its own front centre. Pass `at` again to update the
tile export after editing a recipe.

To open the fictional Kent Avenue row beside Domino Park, run these commands
from Models on a Mac with Xcode and the Swift engine in the same workspace.

```sh
./immersive nyc '{"name":"kent-avenue","at":[40.7151944,-73.9667045],"bearing":-71.093,"yaw":-21,"pitch":25,"darkness":0.55,"viewer":"ru"}' --file recipe=examples/kent-avenue.nyc
../../Engines/ImmersiveMap/Tools/BuildingPreview/launch.sh "$PWD/work/nyc/kent-avenue.tiles"
```

The launcher embeds the local layer in `work/nyc/kent-avenue.app`. Open it
again directly on this Mac. The surrounding map comes from the normal tile
service. Use Command-B to hide or show the houses. Command-1 through Command-5
show the neighbourhood, front, courtyard, roof and a street close-up.
Rebuild the app after regenerating the street to replace the embedded copy.

For stills from the same Swift renderer, pass an output prefix to the app.
This writes an evening view of the roofs and street views in daylight, at
dusk and at night. Include the map attribution when sharing these images.

```sh
work/nyc/kent-avenue.app/Contents/MacOS/BuildingPreview --export "$PWD/work/nyc/kent-avenue"
```

In the Swift engine, `folder` is a local file URL for the `.tiles` directory.

```swift
let street = try ImmersiveMapLocalTile.generatedBuildings(in: folder)
await modelTiles.setLocalTiles(buildings: street)
```

A plain `.tiles` study adds models, so choose open ground for a fictional
street. For a surveyed block, use the local map-detail PNGs before
publishing and the Swift launcher's `--server` mode afterwards to see
the actual footprint replacements. Passing an empty array clears the
controller's local tiles. Keep these files out of landmark finish, upload and publish.

## Shared forms and surfaces

A building MVT keeps the painted fallback and each house's identity and
bounds in field 16 (IMMT v7). Field 17 (IMSI v1) stores a single block
per distinct form in that tile and 64 bytes per placement. Runs group
instances by form and owner. Standalone houses on empty ground also
carry separate depth-only runs for their simple shadow volumes. The engine can draw the painted model when field 17 is
absent or unreadable. Swift shares identical prototype buffers across
resident tiles and zooms. Zoom 17 reuses stock window profiles
across different opening widths and heights. Apply the inverse transpose
of the placement scale to each normal before rotation and normalization.
The same room coordinates drive the lights across all six levels.

No texture travels in the MVT. A surface placement uses marker 0x20, a
colour layer, a normal layer (255 for none) and a strength byte. Identical
layer numbers mean a packed layer with the normal in RGB and the grey tint
in alpha. Slot 0 holds the shared masonry. To add other materials, append
opaque 256 x 256 RGB images to the library in stable slot order. For example,
`node scripts/pack-surfaces.mjs surfaces-v1.bin plaster.png relief.png`
packs slots 0, 1 and 2 and their mip levels. Keep the same file in the
core's `crates/model-tile/` and the Swift package's
`Sources/ImmersiveMap/SceneModels/Resources/`. A recipe assigns the layer
numbers, physical repeat distance and strength. The tile format stays the same.
