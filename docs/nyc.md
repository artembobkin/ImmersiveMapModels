# New York house recipes

Use this local tool for stylized, typical New York housing. The agent writes the
recipe, checks the output and shows the pictures in chat. These are design
studies in metres, without a map location or photo claims. For a particular
real building use the building workflow. Nothing here uploads models.

## Build and review

```sh
./immersive nyc '{"name":"orchard","check":true}' --file recipe=examples/orchard.nyc
./immersive nyc '{"name":"orchard","viewer":"en"}' --file recipe=examples/orchard.nyc
./immersive nyc '{"name":"orchard","yaw":0,"pitch":0}'
./immersive nyc '{"name":"orchard","yaw":145,"pitch":30,"zoom":15}'
./immersive nyc '{"name":"brooklyn","size":1600,"viewer":"ru"}' --file recipe=examples/brooklyn.nyc
./immersive nyc '{"name":"brooklyn","zoom":12}'
./immersive nyc '{"name":"brooklyn","zoom":13,"viewer":"ru"}'
./immersive nyc '{"name":"widths","yaw":-12,"pitch":12}' --file recipe=examples/widths.nyc
```

Put new recipes under `work/nyc/` or pass their text as the JSON field
`recipe`. Use a different project `name` for each design. The default name
is `street`. With no recipe the command rebuilds the saved source of that
name. With a recipe it replaces that design on a successful build.
`check:true` compiles all five levels and reports the counts without writing.

Open the printed PNG. Review the street, free ends, roof, rear and joins.
`yaw` in degrees runs from -360 to 360, with 0 facing the street, 90 from
the right, 180 from the rear. `pitch` runs from 0 at street level to 90
directly above. Defaults are -29 and 24. `size` is image width in pixels,
320 to 2048, default 1200. `zoom` selects a preview from 12 to 16, default 16.
Inspect the result again after edits.

An optional `viewer` of `"en"` or `"ru"` also writes a portable HTML copy
for offline inspection with WebGL 2. Drag to orbit, Shift-drag to move,
use the wheel or +/- to magnify. The viewer opens at the requested level.
The five zoom buttons keep the camera in place so you can compare the
facades. Change the sun direction, toggle relief on levels 14 to 16 or read
the recipe. The HTML contains one copy of each shared map and all five
GLBs. It is a snapshot. Request it again when
revising a design. The regular PNG preview works without a GPU.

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

Give 1 to 12 boxes in street order from left to right. Width is 6 to 32 m,
depth 8 to 32 m, floors 2 to 10 including the ground floor. `gap` is zero
by default. Give 1 to 12 metres to leave space before a subsequent building.
`step` recesses 1 to 3 upper floors by 1.8 m. Keep at least two floors below
them and set `escape` to `"none"` on this style. A fire escape needs a
continuous street wall. Round corners occur only on free ends.

## One recipe at five zooms

Choose each house once. All levels share the lot, storeys, upper setback,
bay centres, entrance side and colours. Only the representation changes.

| Zoom | What the local constructor draws |
| --- | --- |
| 12 | Painted windows, storefronts, doors and awning colours. No roof equipment. |
| 13 | The painted facades plus cornices, entrance details and a simple water tank where specified. |
| 14 | Flat window panes, masonry, stepped entrances, awnings, fire escapes and roof equipment. |
| 15 | Frames, rails and recessed openings where the budget permits. |
| 16 | Rounded edges, window trim, stairs, finer metalwork and rooftop details. |

The local overview at 12 is for design work. Model tiles on the map still
start at 13. Both distant levels stay within 50 triangles per house. The
rear has its own window grid. Free ends follow `sides`, party walls stay blank.

## Output

In `work/nyc/`, each `name.z<zoom>.glb` contains a named node per house.
Coordinates are metres, +X along the street, +Y up, +Z towards the viewer
from the street facade. Ordinary per-house budgets apply. The compiler
keeps the same bays on the facade meshes, dropping secondary trim and then
simplifying openings and roof equipment as needed.

At 12 and 13 the PNG renderer and the offline viewer paint windows from
two vertex attributes in the GLB. `_GRID` is a pair of coordinates in bays
and storeys. `_WINDOW` holds four normalized bytes, the map's window shape
byte (width, height and arch flag) followed by the sRGB glass colour.
There is no per-house image. A general glTF viewer that ignores these
attributes will omit the painted windows. Use the HTML for these levels.

Keep `nyc-v1-masonry.png` and `nyc-v1-normal.png` beside the GLBs. Every
project uses the same two 256 x 256 images. Both surfaces use repeat sampling
at a fixed scale (2.4 m for brick, 4.8 m for stone) with different relief
strengths. Tint comes from linear vertex colours. Only zooms 14 to 16 use
the images. A viewer that only receives the GLB cannot fetch the two images.

The map's landmark tiles do not carry these external texture references.
Do not send this output through landmark finish, upload or publish.
