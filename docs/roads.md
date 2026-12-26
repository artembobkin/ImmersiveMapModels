# Roads: the description and what is built of it

A connected piece of road is one JSON file, `<id>.road.json`. A person or an agent writes and corrects it, and the builder
(`src/roads`) reads it and nothing else: what pictures and measurements showed is written in it as numbers, each saying how it is
known. `test/control-scene.road.json` is a whole example.

```sh
npx tsx src/roads/main.ts FILE.road.json OUT [trial]
npx tsx src/roads/join.ts OUT FOLDER...   # several built folders in one archive
```

`OUT` gets `roads.pmtiles`, every tile by itself in `tiles`, `report.json`, and pictures of what was read back from the tiles. It is a part of
the generator in the making: nothing is sent anywhere. With `trial` it builds what it would refuse for lying over another road, to be looked at and weighed, and
writes no archive.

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
- `lines`: painted lines, `u` over the v they exist for. One begins and ends where the paint does.
- `lanes` are for checking, each between two lines. They are not drawn.
- `marks`: `arrow-through`, `arrow-left`, `arrow-right`, `arrow-through-left`, `arrow-through-right`, `stop-line`, `crosswalk`,
  `text`. `size` is across the road and along it. Drawn from zoom 16 unless `from` says otherwise.
- `hatches`: slanting stripes in a `ring` of [v, u], by a style of `hatchStyles`.
- `styles`: colour (`white` or `yellow`; the map's style has the tint), `width`, `dash` and `gap` for a broken line, `pair` for the
  clear space of a double one, and `from`, the zoom it is drawn from. A line's own `from` comes before its style's.
- `body`: `thickness` makes a deck of a surface. `rounded` rounds off its upper edges: for a large bridge alone, a ramp's are sharp. `rails` (`left`, `right`) are left out unless a large bridge is not known without them:
  each is one plain strip. `structures` has its piers.
- `areas`: surfaces with no line, as crossings: a `ring` and the height `z` of each corner, or one `z` for all of it, and then `holes` too. On them u is x and v is y.
- `whole`: rings inside which every road is described, the plain streets too. `open`: rings of what is not settled, each with `why`.
- `surface` of a road or an area: `asphalt`, `concrete`, `boards`, `cycle-lane` or `tunnel`: a tunnel is laid flat on
  the ground, for nothing is drawn below it.

## Bridges

A bridge is of the roads: its deck is a road with a `body`, and what holds a large one up is in `bridges`:
`{"id", "level", "axis": [[x, y], [x, y]], "carries": ["road", ...], "parts": [...]}`. Its parts are placed by s, metres along the axis
from its first point, t, metres to the right of it, and z. The deck's height is taken from the roads it `carries`, so a hanger, a stay, a
truss and a pier meet it by themselves.

- `tower`: `s`, `t` and `blocks`, each a `size` [across, along], a `top` size when it narrows, `from` and `to`, and `openings` along the
  bridge (`t`, `width`, `from`, `spring`, `crown`; pointed when the top rises by more than half the width). Blocks may stand in one
  another: a body, its buttresses, a cornice. `drawn` is the zoom one is drawn from.
- `cable`: `from` and `to`, each `{"tower", "t", "z"}` or `{"s", "t", "z"}`, `sag`, `lean` for one that leans in at its middle, `thick`, and
  `drawn` [s, s] for a part of it. `arch`: the same with a `rise` and a `size`.
- `hangers` of a cable or an arch, and `stays` from a tower to places along the deck.
- `truss` along the deck, `beams` across it, `pier` from the ground to the deck's underside, a long one being an abutment.

A part that the map has as a building too names it in `replaces`: `["way/123"]`. The builder writes `replaces.json` beside the archive,
`{"way/123": "road:<bridge>/<part>"}`, and the map does not draw that building while the road tile is shown. `marks.json` says the same to the
baker of the buildings' tiles: `[["road:<bridge>/<part>", [x0, y0, x1, y1], ["way/123"]]]`, with the tiles of zoom 15 they are in. Such a part is drawn at
every zoom. An object's name in the tiles is `road:` and its name here, the same in every tile and at every zoom.

Zoom 14 has towers without openings, main cables and piers; 15 adds openings, cornices and the trusses' upper chords; 16 has everything.
Thin parts are rods of three sides. The construction has a limit of its own, 12,000 triangles a tile at every zoom, and is no part of
the roads' count; the deck, its sides and the plain piers of `structures` are. Refused: a road through a tower's or a pier's stone, a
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
normal), with a coarse mesh that casts the shadow, laid at the deck's underside.

- Edges are within 2 cm, 10 cm and 40 cm of the exact curve between two sections. A level area's outline has fewer corners at the coarser
  zooms: within 3 cm, 20 cm and 1 m.
- Geometry goes where people look: the road's own surface first, then bridges. The upper edge of a `rounded` deck is one slant
  lit as a round, from zoom 15.
- A tile is to have 4,000, 14,000 and 28,000 triangles at zooms 16, 15 and 14, and one of more than twice that is not written. The report
  says how each stands to it, and has the bridges' construction on its own.
- Nothing is under the map's plane: a deck on the ground has a top alone, and one rising from it gets its sides and underside as it rises.
- Where a road meets the edge of a tile is worked out on the exact surface, never on the zoom's own: both sides, and tiles of different
  zooms, have the same points there. On the cut itself there are points between the road's edges only where the straight way between them
  would be off by 2 cm, and at the corners of the finest tiles.
- An object has at most 8 straight stretches of painted lines, 8 marks and 4 hatches, and is divided along the road where there would be
  more. A hatch's ring has at most 16 points.
- A pier is whole, in the tile of its middle.
- Refused: ends that do not meet, roads of one level lying over each other, a road over another with no height between, a number that
  does not say how it is known.
- The map draws none of its own roads in the square of a road tile: streets, driveways, footways and cycle paths of every level. So a tile goes into the archive only when its whole square lies in
  `whole` and nothing `open` is in it, and the report says of every other why it is left out.
- The tiles are the engines' road tiles (IMRD, version 1, as of the core's commit `b06d4b43e26a`; `src/roads/RoadTile.ts`) in a PMTiles archive, uncompressed.
- The report has each tile's triangles, vertices and bytes, the clear height under each overpass, and how many numbers are
  measured, interpolated and assumed.
