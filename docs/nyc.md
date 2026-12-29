# New York house recipes

Use this tool for stylized, typical New York housing. The agent writes a
recipe or derives one from a block of OpenStreetMap footprints, reviews the
result and shows it in chat. Both design commands work locally. For a
portrait of a particular real building use the building workflow.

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
determine the floors when available. Details such as cornices, doors and fire
escapes are stylized choices seeded from each OSM id.

Keep `work/nyc/NAME.nyc` and `NAME.project.json` together. Edit the recipe
and rebuild with `nyc` using its existing name. Every box keeps its id, lot
dimensions, front centre and orientation. The project file associates each
box with one OSM way or relation. A new survey of the same name replaces
these files, so use a new name for a different study.

## Place the block on the map

For a private snapshot on a Mac, use the adjacent WebPage and Swift
repositories. The publisher assembles complete tiles with the other
buildings at each address. The snapshot is local and needs no key.

```sh
(cd ../WebPage/landmarks && scripts/build-buildings.sh)
node --experimental-transform-types ../WebPage/landmarks/scripts/preview-nyc.mjs "$PWD/work/nyc/williamsburg.project.json"
../../Engines/ImmersiveMap/Tools/BuildingPreview/launch.sh "$PWD/work/nyc/williamsburg.published.tiles"
```

When the person asks to publish, use the generator key saved by `start`.
This sends the surveyed recipe to the shared map. Local edits, views and
builds never publish. A request for the retired preview target is rejected.

```sh
./immersive nyc_publish '{"name":"williamsburg"}'
```

The site checks ownership, original lots and existing models. All relevant
levels are prepared before the block's revision changes. An individual
model takes precedence. Keep `NAME.map.receipt.json` for updates and
removal. Only when asked to remove a publication, use `nyc_remove` with
the same name. The local project stays editable.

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
separate model or replacement mark. Zooms 16 and 17 include all houses. Closer views keep zoom 17.

Map tiles have their own hard limits. The triangle count includes every
repetition, even for details that share the same mesh.

| Zoom | Individual houses | Triangles per house | Placements per house | Houses per tile |
| --- | --- | ---: | ---: | ---: |
| 13 | Larger houses, light roofs, painted windows and entrances | 28 | 14 | 1280 |
| 14 | Painted facades with cornices and roof silhouettes | 50 | 25 | 640 |
| 15 | Simple openings, awnings and steps | 224 | 72 | 320 |
| 16 | Rounded edges, recessed openings and roof details | 768 | 160 | 160 |
| 17 | Dressed window reveals, sash rails, parapets and fire escapes | 1536 | 288 | 80 |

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

### Style fields

- `wall` takes `brick(tint)` or `stone(tint)`. Tints are `"auto"`, `"clay"`,
  `"cherry"`, `"cocoa"`, `"sand"`, `"cream"`, `"sage"` and `"slate"`.
- `street` takes `facade(window, bays)`. Choose `"sash"`, `"arch"` or
  `"factory"`. Leave bays out, use `"auto"`, or give a whole number 2 to 14.
  After 0.36 m at each end, each bay needs 1.94 to 5.5 m, at least 2.5 m
  for factory glazing. Automatic bays follow the width.
- `ground` takes `stoop(door)`, `lobby(door)` or `shop(door, awning)`.
  Door is `"left"` or `"right"` facing the building. Awning is `"jade"`,
  `"tomato"`, `"blue"`, `"honey"` or `"none"` (also if omitted).
- `escape` places a zigzag fire escape on adjacent bays. Choose `"left"`,
  `"center"`, `"right"` or `"none"`.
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

## Five local design views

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
at a fixed scale (2.4 m for brick, 4.8 m for stone) with different relief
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
street. For a surveyed block, load the complete `.published.tiles`
snapshot instead. Passing an empty array clears the controller's local
tiles. Keep these files out of landmark finish, upload and publish.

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
