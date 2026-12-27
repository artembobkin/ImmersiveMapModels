# Roads: the description and what is built of it

For the agent workflow see [Modelling roads](road-workflow.md). The agent
edits a connected road network in one file, `model.road.json`. The builder
(`src/roads`) reads it and nothing else: what pictures and measurements showed is written in it as numbers, each saying how it is
known. `test/control-scene.road.json` is a whole example.

```sh
npx tsx src/roads/main.ts FILE.road.json OUT [trial] [paint] [cells=WEST,NORTH,EAST,SOUTH]
npx tsx src/roads/join.ts OUT FOLDER...   # several built folders in one archive
```

With `cells`, tiles of zoom 16, it builds what a project of those cells is sent with: see [Pieces](#pieces).

`OUT` gets `roads.pmtiles`, every tile by itself in `tiles`, `report.json`, and pictures of what was read back from the tiles. These low-level commands work locally. The agent publishes a reviewed revision with `./immersive finish`. With `trial` it builds what it would refuse for lying over another road, to be looked at and weighed, and
withholds the archive on those failures.

## Review the paint before opening the map

Use `paint` to produce a plan and measurements for the zoom 16 tiles. The builder decodes the packed bytes and constructs
the outlines of the lines, symbols and hatched regions in road coordinates. It clips each outline to the surface triangles
and projects the surviving pieces into the scene using barycentric coordinates. A line that crosses a bend or a tile cut
follows the same triangles as the map. With `trial`, the plan includes incomplete tiles too.

- Open `OUT/paint.html` as a local file. Select a level or a road, toggle the mesh or the outline overlay, and use the wheel
  to zoom. Click an issue to reframe the plan. This is a plan view without lighting or pixel filtering. Check camera-dependent
  occlusion, antialiasing and colour in the renderer.
- Read `OUT/paint-report.json` in a build check. `joins` measures lateral distance and cyclic dash offset in metres for
  declared line continuations with both roads present. A missing hit has a null distance. `issues` flags missing hits, joins
  over 2 cm, phase errors over 5 mm, possible short breaks in solids, parallel dashes out of step and incomplete final
  crossing bars. The last three checks use the editable description. A deliberate gap may require review. The CLI writes
  these findings without rejecting the scene. A project can require an empty list and additional coverage tests.
- Use `OUT/paint.json` for further geometric checks. Each tile lists `decks` by road, fragment, level and material, with
  xyz positions and triangle indices. Every paint face carries its kind, colour and a flat array of xyz triples in metres.
  Join pieces of a feature across cuts before measuring its footprint. Keep separate elevations apart.
- `paintTriangles` counts triangles for a direct triangulation of the clipped pieces, including overlaps. `withPaint` adds
  the visible meshes. These are estimates for a hypothetical decal mesh without simplification. The archive retains
  IMRD v1 line and symbol records. The review files stay outside the archive.

## Space

- `origin` is a longitude and latitude. Places are metres from it on one plane, x east and y north: Web Mercator scaled to be true
  to size at the origin. `src/roads/Plane.ts` has the formula, for the description, the builder and the cut alike. A place measured
  in another system comes in by its longitude and latitude.
- `z` is metres over the datum the measurements are in; `ground.z` is the map's plane in the same datum. The builder takes one from the
  other: a tile's heights are over the map's plane.
- `v` is metres along a road's line, from its start, in plan. `u` is metres across it, positive to the right as v grows.
- `tilt` is a fraction: the rise of the surface for each metre to the right. 0.02 lifts the right edge, -0.02 the left one.
- `turn` is in degrees clockwise from the road's direction.

## How each number is known

`status` is on the number, `{"is": 3.35, "status": "measured", "by": ["o1"], "error": 0.1}`, or on anything round it, and the
nearest holds.

- `measured` has `by`: ids of `observations`, `{id, source, at, date, note}`.
- `interpolated` is between two measured ones.
- `assumed` has `why`.

Sources that disagree are kept in `conflicts`: `{about, values, chosen, why, picture}`.

## Parts

- `roads`: `line` (points `{"to": [x, y]}`, with `"arc": radius` for an arc turning right, a negative one left, or
  `{"through": [[x, y], ...]}` for a measured curve), `profile` (`v`, `z`), `sections` (`v`, `left`, `right`, `tilt`). Between points
  everything is smooth and never beyond them; `"straight": true` keeps a break at a point.
- `lines` use unique names within a road or area and at least two finite `[v,u]` pairs in increasing v order.
  A line begins and ends where the paint does. The optional `phase` is a distance in metres.
- `lanes` are for checking, each between two lines. They are not drawn.
- `marks`: `arrow-through`, `arrow-left`, `arrow-right`, `arrow-through-left`, `arrow-through-right`, `stop-line`, `crosswalk`,
  `text`. `size` is across the road and along it. Drawn from zoom 16 unless `from` says otherwise.
- `hatches`: slanting stripes in a `ring` of [v, u], by a style of `hatchStyles`.
- `bands` on a road generate hatches between two existing solid lines. For example,
  `{"style":"gore","between":["edge-l","edge-r"],"range":[12,55],"wholeStripes":true}`
  uses the same compiled bends as the left and right outlines between v 12 and 55 m. Each named boundary must be a
  single solid line covering the entire range. A null entry follows the corresponding kerb with a 20 cm inset.
  The optional `from` overrides the hatch style's zoom, subject to visibility of both lines.
  `wholeStripes` defaults to false. When true, both boundaries must progress monotonically across the stripe pattern
  and at least one complete stripe must fit. The compiler trims the two caps between stripes, then splits long bands
  into rings of at most 16 points with matching cuts. Adjacent rings share the stripe phase.
- `styles`: colour (`white` or `yellow`; the map's style has the tint), `width`, `dash` and `gap` for a broken line, `pair` for the
  clear space of a double one, and `from`, the zoom it is drawn from. A line's own `from` comes before its style's.
- `body`: `thickness` makes a deck of a surface. `rounded` rounds off its upper edges: for a large bridge alone, a ramp's are sharp. `rails` (`left`, `right`) are left out unless a large bridge is not known without them:
  each is one plain strip. `structures` has its piers.
- `areas` describe surfaces such as intersections with a `ring` and one height `z` per corner. A level area can use a single
  height and include `holes`. By default u is x and v is y. An optional `paintAxis: [[x0,y0],[x1,y1]]` sets the origin and
  forward direction of the paint in metres. The two points must be more than a centimetre apart. Positive u points right.
  The frame applies to `lines`, `marks` and `hatches` together. Area lines take a style, a strictly increasing sequence of
  `[v,u]` pairs in `u`, and optional `phase` in metres and `from` zoom. They are piecewise linear. Tiles keep the same frame
  and dash phase across their edges, with no extra vertices for paint. Each clipped area must fit the limits below.
- Each pier in `structures` names the road `under` which it stands. Place it by `v` and optional `u`. Its `size` is width across
  and length along the road. The default `foot` is the map plane. Set `from` to 14 (default), 15 or 16. An optional
  `cap: {"width":5,"height":1}` flares the shaft at zoom 16 only. Its width must cover the shaft and fit within the deck
  at both ends. The head follows the slope and crossfall. The shaft costs eight triangles, the cap another eight.
  The shadow uses the shaft alone.
- `whole`: rings inside which every road is described, the plain streets too. `open`: rings of what is not settled, each with `why`.
- A road or area can use `asphalt`, `concrete`, `boards` or `cycle-lane`. Mark buried sections with `surface: "tunnel"`
  (also supported as a road `kind`). They can define the exact portal cut in a joint. The builder omits their meshes,
  markings, supports and shadows at every zoom. Split an approach at its portal. Streets above it remain visible.

## Bridges

A bridge is of the roads: its deck is a road with a `body`, and what holds a large one up is in `bridges`:
`{"id", "level", "axis": [[x, y], [x, y]], "carries": ["road", ...], "parts": [...]}`. Its parts are placed by s, metres along the axis
from its first point, t, metres to the right of it, and z. The deck's height is taken from the roads it `carries`, so a hanger, a stay, a
truss and a pier meet it by themselves.

- Each `tower` has a station `s`, a lateral position `t` and a list of `blocks`. A block extends from `from` to `to` with a
  `size` [across, along] at its foot and an optional `top` size. A block's own `s` and `t` offset it from the tower.
  Solid blocks allow a `chamfer` in metres at their four vertical edges. Use separate blocks for buttresses and cornices.
  `drawn` sets the first zoom for a block. The builder can remove triangles entirely buried in another solid
  block at the same tower station and lateral position. The shadow shares corners across adjoining faces.
- A block can have `openings` along the bridge or `sideOpenings` across it. Each has a centre `t` in the tower frame
  (along the bridge for side openings), a `width` and three heights `from`, `spring` and `crown`. An arch becomes pointed
  when its rise exceeds half its width. A positive `bevel` frames the opening on both faces from zoom 15.
  Set `openFrom` to 14 on the tower to keep the openings in the distant silhouette and its shadow.
- `cable`: `from` and `to`, each `{"tower", "t", "z"}` or `{"s", "t", "z"}`, `sag`, `lean` for one that leans in at its middle, `thick`, and
  `drawn` [s, s] for a part of it. `arch`: the same with a `rise` and a `size`.
- A cable can specify positive `thick13`, `thick14` and `thick15` widths in metres for distant views. Zoom 13 uses the
  width of zoom 14 unless it has its own. Cables and hangers use
  triangular rods by default. Setting `"section":"square"` makes a band with four flat faces.
- `hangers` of a cable or arch and `stays` from a tower to the deck appear at zoom 16. Add a subset of the hangers with
  `"at15":{"every":2,"thick":1.5}` or `"at14":{"every":4,"offset":2,"thick":2.5}`. Each subset starts at the zero-based
  station `offset` (default 0) in the full row. Use a positive thickness and integers with `every >= 2` and `0 <= offset < every`.
  Keep the coarser stations within the finer subset so no hanger moves between zooms.
- A `girder` follows the deck at lateral offset `t` from station `from` to `to`. Give it a `size` [width, height] and the
  distance `above` from the local surface to its top. Chords meet at tile boundaries and subdivide on grades.
  A `truss` also runs along the deck, `beams` across it and a `pier` from the ground to the deck's underside.

A part that the map has as a building too names it in `replaces`: `["way/123"]`. The builder writes `replaces.json` beside the archive,
`{"way/123": "road:<bridge>/<part>"}`, and the map does not draw that building while the road tile is shown. `marks.json` says the same to the
baker of the buildings' tiles: `[["road:<bridge>/<part>", [x0, y0, x1, y1], ["way/123"]]]`, with the tiles of zoom 15 they are in. Such a part is drawn at
every zoom, 13 too. An object's name in the tiles is `road:` and its name here, the same in every tile and at every zoom.

By default zoom 14 has solid towers, main cables and piers. Zoom 15 adds openings, cornices and the trusses' upper chords.
Zoom 16 has everything. The construction has a limit of its own, 12,000 triangles a tile at zooms 14 to 16, and is no part of
the roads' count; the deck, its sides and the plain piers of `structures` are.

Zoom 13 is the bridge seen from afar, and its tile has bridges alone. A tower has the blocks and openings it has at
zoom 14, and the piers of the bridge stand as they do there. A cable or an arch is of longer chords, within 3 m of its
curve. Hangers, stays, trusses, beams and girders are left out. Of the roads it has those a bridge `carries`, with
their undersides and sides, and the piers of `structures` under them that are drawn at zoom 14. Their edges are
within 1.5 m of the exact ones, and they have no paint. All of it together has 12,000 triangles a tile at most, and
the shadow as many. Refused: a road through a tower's or a pier's stone, a
cable tied where the tower has none, a part with no deck where it needs one.

Measure a bridge as a building: photos from several sides, and what no photo or survey shows is `assumed`.

## Joints

`{"id", "one": ["main", "end"], "many": [["left", "start"], ["right", "start"]], "lines": [{"from": ["main", "mid"], "to": ["left", "mid"]}]}`

- One end is carried on by one road or by several, named left to right as v grows. A merging is the same with the starts and ends
  changed about. v always goes on through a joint.
- The cut is straight across the `one`, through its end. The others are trimmed to it, so a road leaving at an angle (up to 20°; 0.5° when
  there is only one) has a slanting end. Their edges must come to the outer edges of the `one`, and to its height, within 1 cm; the
  builder then gives them the same points. No face is made between them.
- The wedge: before the nose it is a part of the `one`, painted by its `lines` and `hatches`. At the joint what no road carries on is
  the nose: an open end, with a wall down when there is a body. Past it there is nothing between the roads.
- `lines` hands a dash on. A line with a `phase` of its own begins anew by it, and one not handed on begins at 0.
- `{"one": ["street", "end"], "area": "crossing"}`: the end's edges are corners of the area's ring.

A dash is painted where `(v + phase) mod (dash + gap) < dash`.

## What is built

For zooms 16, 15 and 14, by tiles: surfaces (place, normal, u, v), and undersides, sides, rails (from zoom 15) and piers (place,
normal), with a coarse mesh that casts the shadow, laid at the deck's underside. For zoom 13, by tiles, the same of the bridges
alone: see [Bridges](#bridges).

- Default edge tolerances are 2 cm, 10 cm and 40 cm at zooms 16, 15 and 14. A scene may set `edgeTolerance16` to a value
  from 0.02 to 0.05 metres without changing the other zooms, shared tile cuts or triangle limits. A level area's outline has fewer corners at the coarser
  zooms: within 3 cm, 20 cm and 1 m.
  Give neighbouring level areas the same chain of vertices along each shared edge. The builder pins junctions and
  simplifies the two copies of a chain in the same order, even when their rings run in opposite directions.
- Geometry goes where people look: the road's own surface first, then bridges. The upper edge of a `rounded` deck is one slant
  lit as a round, from zoom 15.
- A tile is to have 4,000, 14,000 and 28,000 triangles at zooms 16, 15 and 14, and one of more than twice that is not written. The report
  says how each stands to it, and has the bridges' construction on its own. The shadow's mesh may have as many triangles as the
  roads and the bridges' construction together.
- Nothing is under the map's plane: a deck on the ground has a top alone, and one rising from it gets its sides and underside as it rises.
- Where a road meets the edge of a tile is worked out on the exact surface, never on the zoom's own: both sides, and tiles of different
  zooms, have the same points there. On the cut itself there are points between the road's edges only where the straight way between them
  would be off by 2 cm, and at the corners of the finest tiles.
- An object has at most 8 straight stretches of painted lines, 8 marks and 4 hatches, and is divided along the road where there would be
  more. A hatch's ring has at most 16 points.
  Line fitting preserves the input offsets at the ends of the road. The end segments then extend by 5 m in UV
  so the paint reaches oblique cuts. The deck clips these extensions.
  At an internal bend the two linear paint records extend at most 9 cm past the junction on either side
  so filtering leaves no gap. This preserves the original offsets and dash phase and adds no triangles or records.
  For a zebra with N whole bars, set the width to (N - 0.5) times the step. Allow for the entire rotated rectangle
  at a rounded kerb or a median.
- A pier is whole, in the tile of its middle.
- Refused: ends that do not meet, roads of one level lying over each other, a road over another with no height between, a number that
  does not say how it is known.
- The map draws none of its own roads in the square of a road tile: streets, driveways, footways and cycle paths of every level. So a tile goes into the archive only when its whole square lies in
  `whole` and nothing `open` is in it, and the report says of every other why it is left out.
- A tile of zoom 13 is another matter: the map keeps its own roads under it. It is built for every square of zoom 13
  that has something of a bridge, whether the square is described whole or not, and goes into the archive unless it is
  over its limit. The archive's least zoom is then 13. A description with no bridge has no tile of zoom 13.
- The agent's project is built with its cells, and its tiles of zooms 15 and 14 are then pieces: see [Pieces](#pieces).
- The tiles are the engines' road tiles (IMRD, version 1, as of the core's commit `b06d4b43e26a`; `src/roads/RoadTile.ts`) in a PMTiles archive, uncompressed.
- The report has each tile's triangles, vertices and bytes, the clear height under each overpass, and how many numbers are
  measured, interpolated and assumed.

## Pieces

A project has a rectangle of cells, tiles of zoom 16, and is sent with every tile its cells are in. At zoom 16 that is a
whole tile for each cell. At zooms 15 and 14 it is the project's piece of the tile: an ordinary tile in that tile's
coordinates, with what lies in the project's own cells and nothing else. The map puts the pieces of all the projects of
one square together, and hides its own roads in the cells that have a piece. So a project of one cell has its roads at
every zoom, and never needs its neighbours' description.

- Surfaces, their undersides and sides, areas and the shadow's mesh are cut along the outer edge of the cells. That edge
  is of lines of the finest grid, and a piece is cut there as the tiles of zoom 16 are: where a road's edge meets the line is
  worked out on the exact surface, and the points between are those of the finest tiles. A piece of zoom 15, one of
  zoom 14 and the tile of zoom 16 have the same points on it, and so has the piece of the project on the other side when
  the two describe the road alike there. A cut makes no wall.
- A pier, and a part of a bridge's construction, is whole in the piece when its place is in the cells, and left out otherwise.
- There is a piece for every tile of zooms 15 and 14 the cells are in. One with no road in it is a tile of no objects.
- A piece is whole when the project's cells in it are in `whole` with nothing `open`.
- A piece may have its share of the tile's triangles, by its cells there: of the roads 28,000 and 56,000 times the
  share at zooms 15 and 14, rounded up, so 7,000 and 3,500 for one cell. Of the bridges' construction it may have
  12,000 times the share, and 3,000 at least, for a bridge stands in few cells. The shadow may have as many as both. The tolerances are the
  tile's own.
- Zoom 13 has no pieces: its tile is for every square the cells touch, with the bridges alone.
