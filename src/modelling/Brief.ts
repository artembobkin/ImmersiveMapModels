// What the agent is told before it models a building (get_task): the building, its photos, the
// palette, the kit's functions, the zooms and the way of working, part by part. How long to spend and
// how far to go is the person's to tell the agent, and the brief asks for no hurry. The words were
// tuned on agents' runs: change them with care.

import { creaseDegrees } from "../generator/Smooth.ts";
import { sheetStorey, type Storeys } from "../render/DrawnWalls.ts";
import type { WindowProfile } from "../render/WindowProfile.ts";
import { Palette } from "../palette/Palette.ts";
import { skyGlassFrom, type WallInfo } from "./Kit.ts";
import type { BuildingPhoto } from "./Views.ts";
import { kitLevel, modelZooms } from "../archive/ModelZooms.ts";
import { additionalReferences, beforeModelling, farBands, mapStyle, noBareWalls, objectStyle } from "../tools/Briefs.ts";
import type { Toolset } from "../toolsets/Toolset.ts";
import { words, type Word } from "./Words.ts";
import { mostBraces } from "./Braces.ts";
import { budgetOf, knownBudget, mostVertices } from "./Budget.ts";

export type Detail = "far" | "normal" | "close";

const details: Record<Detail, { what: string }> = {
  far: {
    what: `DETAIL: FAR. This model is seen from hundreds of metres. Keep the silhouette, window groups and main colours: the body, the large
volumes standing out of it (stacks of bays, overhanging top floors, towers) as plain solids, the roof. Give the
windows their real storeys and columns, as up close: the map draws them. No doors, no signs.`,
  },
  normal: {
    what: `DETAIL: NORMAL. Everything a person recognises the building by, each side from its own photos: the hierarchy of
storeys, grouped openings and their proportions, bays and loggias, the top's steps and overhangs, the ground floor (plinth, shop fronts, entrances with their canopies, columns and
steps), the shops' signs as plain boards in their main colours.`,
  },
  close: {
    what: `DETAIL: CLOSE. This model is looked at from the pavement, as the photos were taken. Study
each side in its own photos and model what makes it recognisable at map scale:
- measure repeated window groups from the photos. Preserve frame colours and distinguish different kinds of opening
  (a triple window of a bay, a narrow window of a stair, a shop's window);
- bays, loggias and balconies with their real width, depth and parapets; the overhanging blocks of the upper floors;
- the ground floor: the plinth, the entrances with their doors, canopies, columns and steps as a few plain solids,
  the shop fronts with their doors and windows. No railings' bars, air conditioners or lamps;
- signs, banners and plates as plain boards of their real size and place, each in its main colour, with nothing on them;
- the roof's edge: parapets, the lift's and stairs' boxes on the roof where a photo shows them.
Use zoom_photo freely: the photos are large, and what is small in the whole frame is clear when enlarged (a sign's colour,
how many panes a window has, what stands by a door).`,
  },
};

export interface BriefOf {
  name: string;
  osm: string;
  tags: Record<string, string>;
  height: number;
  glazing?: Storeys & { windows: WindowProfile };
  walls: readonly WallInfo[];
  photos: readonly BuildingPhoto[];
  palette: Palette;
  detail: Detail;
  /** The longest of its sides and its height, in metres. */
  size: number;
  /** The person said it is a widely known building. */
  known: boolean;
  /** The toolset it is built with: every word the agent is told of is one of its. */
  toolset: Toolset;
  /** It is an object, no building; `described` the person's words of a thing made up, which has no photos. */
  object?: { described?: string };
}

/** How round and flat forms are lit, by the words there are for them. */
function shading(has: (...any: Word[]) => boolean): string {
  const round = (["cylinder", "ball", "beam", "sweep", "loft"] as const).filter((w) => has(w)).map((w) => (w === "beam" ? "a round or bent b.beam" : `b.${w}`));
  return ` SMOOTH AND FLAT.${round.length ? ` A round form is lit as one surface, with no facets showing: ${round.join(", ")} are smooth by themselves, and an edge
  sharper than ${creaseDegrees} degrees stays an edge in them (a column's top against its side).` : ""} ${round.length ? "Everything else" : "A solid"} is flat, each face lit by itself, as walls are.
  Say \`shade: "smooth"\` for what is curved in the building and made another way, a revolved dome or column with b.add for one, and "flat" for what is faceted in it.
${has("block") ? `  b.block and b.bay soften convex corners geometrically by default (up to 0.5 m, less next to openings).
` : ""}${has("block", "prism") ? `  Use \`bevel\` in metres on upright solids with walls for the desired relief, and bevel: 0 at exact joins.
  Keep the wall planes flat: soften edges with geometry, not by averaging across a sharp box.
` : ""}  Round things round: 24 segments or more for a column or an arch, never a visible polygon.
`;
}

export function brief(of: BriefOf): string {
  if (of.toolset.brief) return of.toolset.brief(of);
  const level = details[of.detail];
  const glazing = of.glazing;
  const glass = glazing?.levels
    ? `${glazing.levels} storeys${glazing.roof ? ` to the roof at ${glazing.roof} m` : ""}`
    : `unknown storey count, using ${sheetStorey.usual} m per storey`;
  const may = modelZooms.map((zoom) => budgetOf(zoom, of.known)), drawn = modelZooms.map((zoom) => kitLevel(zoom, of.size));
  const walls = of.walls.map((w) => `  wall ${w.index}: the ${w.side} side, ${w.length} m long`).join("\n");
  const shots = of.photos.map((p) => `  photo ${p.id}: shows ${p.walls.map((i) => `the ${of.walls[i]?.side ?? "?"} side`).join(" and ") || (p.lens === "aerial" ? "the roof from straight above" : "the surroundings")}`
    + (p.lens === "aerial" ? `, and the roof, from the air (its place is surveyed: trust its proportions; what is pixelated in it was masked at its source)` : `, taken from x ${p.eye[0]}, y ${p.eye[1]} (${p.lens.replace("_", " ")} lens)`)
    + (p.placed ? " [placed by you]" : p.doubt ? ` [SIDE NOT SURE: ${p.doubt}]` : "")).join("\n");
  const named = (glass: boolean) => of.palette.landmark.filter((c) => Palette.isGlass(c[0]) === glass).map((c) => `${c[0]} ${c[1]}`).join(", ");
  const colours = named(false), tints = named(true);
  const { toolset } = of, has = (...any: Word[]) => any.some((w) => toolset.words.includes(w)), windows = has("block");
  const { object } = of, wished = object?.described;
  const it = object ? `THE OBJECT: ${of.name}. It is NO BUILDING: a monument, a fountain, a sculpture or the like. The map's data has no outline
of it, so its place is a point and the "walls" below are the four sides of the PLOT round it, laid out by the size given at the start
(${of.height} m tall there). They tell which way things face and are no walls of its own: never build the plot.
  Give every solid a form and a place of its own, by \`at\`, \`ring\` or \`path\`.${has("form") ? " b.form takes the plot for its outline when given no \`ring\`: always give one." : ""}
${wished ? `  IT IS A THING MADE UP, that the person wants to stand here. There are no photos of it and none are to be searched for. Their words:
    "${wished}"
  Model what they say: its form, size, colours and mood. What they left open is yours to choose, simply and well, fit for the place view_above shows.
  Where something that matters is unclear (what it is, how large, which way it faces), ask them before you build. All that is said below of photos,
  of view_photo, photo_colour and render_view is for things that have photos: leave it out, and compare the model with their words instead, in the
  pictures of set_part, inspect, view_zoom and finish. A colour the palette has none near to is made with add_colour, without \`photo\`.
` : ""}  Take its real size, turn and place from view_above and the photos. When they say otherwise than the plot, trust them: x and y need not be centred
  on 0, 0. If the plot is far too small or large, so that it frames the photos wrongly, stop and give start again with a better --size and --bearing, then use_photos.
  It stands beside the map's own buildings, roads and water and replaces none. Model it alone, not the square, street or water round it
  nor the houses by it. The map does not set it on relief: its ground is z 0, and its foot goes a little below that.
  THE MAP SHOWS IT FROM ZOOM 14 ON. Its SHADOW is cast by a separate coarse model that is never seen on the map, the one the tools
  call zoom 13: a few plain solids with its true outline and height, under ${may[0]} triangles, of any colour. Where a part is too fine for that, give the shadow a form of its own with if (b.zoom === 13).
  Model the whole of it, however large: it is never cut into pieces.
  WHAT IS SAID OF BUILDINGS BELOW IS NOT OF IT: storeys, windows on every wall, curtain walls, bare walls, entrances and shops. Give windows and
  glass only where the photos show them. A plain stone or metal face stays plain.`
    : `THE BUILDING: ${of.name} (${of.osm}), OSM tags ${JSON.stringify(of.tags)}, OSM height ${of.height} m.
${glazing ? `The map draws curtain walls with ${glass}. Window lighting is "${glazing.windows}".\n` : ""}`.trimEnd();
  return `You model one ${wished ? "object that the person wants to stand on the map" : object ? "real object, which is no building," : "real building"} in 3D for a city map, as true to ${wished ? "the person's words" : "its photos"} as you can, by writing JavaScript.
There is no recipe: you place every solid yourself. The solids are built by the map's own generator${windows ? " (windows and doors are cut\ninto the walls, with reveals, sills and glass)" : ""} and united into one shell.
IT IS BUILT WITH THE TOOLSET "${toolset.name}", and with nothing else: the words of \`b\` told of below are all there are. Only the palette is fixed.

${it}
Axes: x east, y north, z up, metres from ${object ? "its place" : "the building's centre"}.
${walls}
On a wall, a place is (s, z): s metres along it from its LEFT end as you face it from outside, z metres up from the ground.

THE PALETTE, the colours there are, by name.
  Walls, metals and roofs: ${colours}.
  Glass walls: lm_glass, lm_sky_glass, ${tints}.
Take each material from the photos by its COLOUR, in daylight and not in shade or sunset, and choose the nearest: the name only says what
it is usually of. A bronze, copper, gold, green or dark tower must be so on the map: never fall back to grey or blue when a nearer one is here.
COLOUR MATTERS AS MUCH AS FORM. Measure the main wall, the glass and each strong accent with photo_colour, in two or three daylight photos,
before the first part. When a photo plainly shows a colour the palette has none near to, never ignore it and never take the wrong
one: make it with add_colour, and paint with the name it answers. The light of a photo is not the material's: glass mirroring a blue sky is not
blue, a wall at sunset is not orange. Use the palette's own wherever one is near.
COMBINE FEW: one main colour, one or two for the trim and the base, one glass where it has any, and one strong accent at most, small. Keep the
building's own contrast, light trim on dark walls or dark on light. ${windows ? " Glass in windows is drawn by the generator itself, pale." : ""}
${has("room") ? `GLASS, one on a building, so that its glazing reads as one: a glazed balcony or loggia, a glazed stair or bay on a house with
windows is windows too (openings, standing close they read as one band of glass), or a solid in lm_glass, the map's quiet
grey-blue glass. lm_sky_glass, the bright blue, is the wall of an all-glass tower alone, ${skyGlassFrom} m high or more: never on
small things beside windows, where it reads as blue plates stuck on the house (the kit draws a lower solid in lm_glass).
A colour of the palette named lm_glass_<tint> is TINTED GLASS, a glass wall as the other two are: choose the tower's own tint by its photos, bronze, copper, gold, teal, green, silver, grey, navy or dark, not the same blue for every tower.

WHAT IS BEHIND THE GLASS. In the evening and by night the map lights windows up, and it is the glass itself that glows, so the map
must know which glass is ONE ROOM: a balcony with three of its seven sashes lit is wrong, it is lit as a whole or dark as a whole.
You see the photos and know what you are modelling, so you say it, as you model:
${windows ? `  on an opening     {wall, s, z, width, height, room: "flat 3-2", light: "balcony"}
` : ""}  round solids      b.room({name: "balcony 3-2", light: "balcony"}, () => { ...the glass of it, made with any words... })
  \`room\` is any name: all the glass of one name lights up together, on whatever walls it is, so a different name for each balcony
  of each storey (name it by its column and storey in your loops). Without a name the opening, or the glass inside b.room, is a
  room by itself. \`light\` is what it is:
    "room"     a room, lit as rooms of this building are (what it is when you give only a name)
    "balcony"  a glazed balcony or loggia: lit as often as a room, and dimly, by the room behind it
    "stairs"   a staircase or an entrance hall with windows: lit all night
    "office"   a room of offices      "shop"  a shop window or cafe that goes dark later at night
    "dark"     glass with no light behind it: a parapet or railing of glass, a canopy, a false window, a technical floor
  Say it for every glazed balcony and loggia (its front AND its ends, one name), staircase, shop window and glass with nothing
  behind it, and for a wide window of many sashes in one room. An ordinary window needs nothing said: it is a room by itself.
  Glass of two rooms is two solids or openings, parted by the wall or the post between them, never one sheet across both.
  Compare day and night views of the same facade. Distinguish interior light from reflections, signs and light on the stone.
  A single hall may span several bays behind columns. Give its lit panes one room name across all bays and heights,
  e.g. {room: "main hall", light: "stairs"} for an all-night lobby. Keep the dark portions of tall glazing separate
  where the photos show light reaching only part of the glass. ${windows ? `For glazed entrances use {kind: "door", glass: true}
  with the frames and transoms visible in the photos.` : ""}
  Use inspect with \`rooms: true\` before finishing. Check that each balcony and each continuous hall has one colour across its lit panes.
` : ""}
${wished ? "" : `THE PHOTOS:
${shots}
Call view_photo for every photo before you model: the sides differ from each other. In a photo you are shown,
everything but this building is blacked out and the building is framed in red: model what is inside the frame and
nothing else. Most frames come from the phone's place and compass, a few metres and degrees off, so they are a little
wider than the building; some were set by hand, closely. A photo with no frame was given whole on purpose:
the building is the one this task names, find it in the photo by its walls and model it alone.
WHICH SIDE A PHOTO SHOWS comes from its phone's place and compass, which can be wrong by more than the phone knew: a
front modelled on the wrong side of the building is the worst mistake there is. view_photo answers with a plan beside
the photo (the building from above, its walls numbered, the houses and streets round it, the camera in red): set what
the photo shows round the building against the plan. Take each side first from the photos whose side is sure. A photo
marked SIDE NOT SURE belongs to the side whose sure photos show the same windows, door or sign, whatever its label
says; when it does not fit its label, say which walls it shows with place_photo, and model no side from a photo you
could not place.

${additionalReferences}
`}
STYLE AND EVIDENCE. ${object ? objectStyle : mapStyle} ${toolset.style}
  Read the actual rhythm first (storeys, window groups and blank piers), entrance and stair axes, bays, corner treatment,
  setbacks, roof profile and materials. Split long elevations at these breaks. Never derive every side from a common grid.
  Give piers and spandrels room to breathe. Keep the real count of large columns and arches the building is known by, and of
  its doors. Give a signature pediment, roof lantern, cornice, portal or sculpture about 10-20% more relief where it helps
  the silhouette. Keep the footprint, shared edges, storey lines and axes true. Do not add detail the photos contradict.

HOW IT IS BUILT. ${toolset.build}

MODELLING: the model is made of PARTS, each a piece of JavaScript you give with set_part (name, code, zoom). A part's code gets one object, \`b\`.
The whole model is all the parts together; giving a part again replaces that part alone, the others stay as they are.
The part named "shared" runs first: put the constants and helper functions the others need into \`b.shared\` there
(b.shared.storey = 3; b.shared.rail = (wall, s, ...) => {...}); every other part reads them from b.shared.
  b.walls -> [{index, side, length}], b.height
${toolset.words.map((w) => words[w]).join("\n")}
${toolset.own ? `${toolset.own.told}\n` : ""}${shading(has)}NEVER BUILD A SURFACE'S PATTERN OUT OF SOLIDS. Brickwork, masonry joints, siding, tiles, panel seams, a roller shutter's slats,
a grille's or a lattice's bars: these are what a surface is made of, not things standing on it. Anything else
of the kind is left out.
The smallest solid worth making is some 0.5 m across: a column, a canopy, a chimney, a flight of steps. A railing's bar, a lamp, a pipe
and an air conditioner are left out.
Choose the solid that IS the thing's shape: a slope is one sloping solid, never a row of small boxes stepping along it;
a round column is a revolve or a cylinder of 24 segments; an arch is a solid with a cylinder cut out of it; a statue is a few plain solids that give its pose and outline. When the simple words
above cannot make a shape, make it with Manifold: there is no shape you cannot build.
A LATTICE OR A TRUSS IS NEVER MODELLED AS BARS, at any zoom, however famous it is and however many triangles are left: on the map crossing bars
only shimmer. Its members are plain closed solids with the outline's curve, and their broad faces may have a few large fields${has("form") ? ", sunk with b.form's\n\`inset\` and \`push\`" : has("block") ? " sunk into them" : ""}. No crosses, no braces. A model with more than ${mostBraces} thin sloping bars is refused.
A railing that shows in the silhouette is ONE plain plate along its edge. Use loops for what repeats: storeys, columns of windows, bays, entrances.
${windows ? "An opening may not be wider than 0.6 of its wall or bay and stays 0.3 m off its ends. " : ""}Solids that touch must overlap a little, or stand 0.05 m apart.
A part's code cannot reach the network or the files: it builds, nothing else.

${has("room") ? level.what : "DETAIL: what makes it recognisable from the map, as told above, and no more."}

THE ZOOMS: one building, FOUR MODELS, one for each zoom of the map, 13, 14, 15 and 16, built from the same parts. Each zoom shows its
own model and no other's, so all four are needed. You model zoom 16's, and say what the others leave out.
  ${object ? "zoom 13 is for an object its shadow alone, as said above. What follows of it is of buildings.\n  " : ""}zoom 13 (under ${may[0]} triangles): the building as a mark in the whole city, some millimetres high. One plain body, two or three volumes
     where its silhouette is made of them, a crown or a spire it is known by, the main colours. A box is 10 triangles${windows ? " and the kit gives a block's\n     glass up to 24 more here, so keep to one glazed block, give the other volumes no openings" : ""}, and round ones have 6 to 8 sides.
  zoom 14 (under ${may[1]}): the building in its district. The body, the large volumes standing out of it (stacks of bays, overhanging
     top floors, towers), the roof's shape, the same windows and piers as up close.
  zoom 15 (under ${may[2]}): the building as one of many in a street's view. The facades: windows and doors, bays with their windows,
     canopies and porches as plain solids, the plinth. No railings, steps' treads, air conditioners, lamps, small plates. Signs' boards
     only where they are large.
  zoom 16 and nearer (under ${may[3]}): recessed glazing, facade relief, characteristic ornaments and entrances.
  ${object ? "An object has no more than these, however well it is known." : of.known ? `This is a widely known building, as the person said, so its zoom 16 may have ${knownBudget[16]} and its zoom 13 ${knownBudget[13]}. Spend them on what the building is known by, not on more windows: at zoom 13 on its silhouette alone, which there may be of more volumes than the two or three above.`
    : `These are the same for every building, however large. Only a widely known one, which people are sure to look at closely, may have ${knownBudget[16]} at zoom 16 and ${knownBudget[13]} at zoom 13: call known_building when the person says it is one. If you think it is and they have not said so, tell them, and go on within these.`}
  They are the most a building may have, not an aim: a house of a few storeys needs a quarter of them, and a whole city of models has to load
  on a phone. Nothing over them is accepted, nor a model of more than ${mostVertices} vertices at a zoom, which only one of very many small separate
  faces has.${windows ? ` A window cut into a wall costs some 80 triangles at zoom 16 and some 10 at zoom 15, so count the
  windows of the whole building before you build them. KEEP THE RECESSES AND MAKE THE WINDOWS FEW AND LARGE: never flat ones to save
  triangles. b.windowRow does it along a row. Where a tall or long building would still have more than some 100, make one
  opening of two or three storeys' windows, of their height together, over the whole facade alike, before its first facade is made.` : ""}
  Each part has a \`zoom\`, given with set_part, the first zoom it is in: 13 for the body with its windows and the large volumes, 14 for the
  secondary masses, 15 for facade relief, 16 for what is only seen from close by (most entrances' details). Inside a part, \`b.zoom\` is the
  zoom being built and \`b.from(15, () => {...})\` runs only from that zoom on. When a zoom needs a form of its own, make it: \`if (b.zoom === 13) {...}
  else {...}\`, a plain body in place of thirty setbacks, one prism in place of a crown's ribs.
${windows ? `  A block's openings follow b.level, which depends on zoom and building size. At levels 1 and 2
  the map draws the same windows flat on the wall, an even grid of them costing two triangles however many it has; level 1 omits
  doors. Level 3 cuts them into the wall. NEVER give a zoom windows of its own (no b.zoom or b.level around openings, no wide
  openings standing for many): the facade must keep its storeys and columns from zoom 13 to 16. For this building:
  ${modelZooms.map((zoom, i) => `zoom ${zoom} is ${drawn[i]}`).join(", ")}.
` : ""}${object ? "" : `  ${has("room") ? `${farBands}\n  ` : ""}${noBareWalls}
`}  Use view_zoom at 13, 14 and 15 to compare with 16. Check that entrance axes and storey heights stay fixed.
  With night: true, view_zoom shows the same comparison at night. Check the lit rooms, crown and uplighting before finish.
  THE FOUR MODELS MUST HAVE THE SAME COLOURS. Keep glass on the same faces. Add relief and small details as the viewer
  comes closer. The map filters the curtain wall's grid at a distance, so it needs no extra strips or bars.
  view_zoom and finish show the models beside each other: compare their colours there.
  What a far zoom keeps must stand without what it drops: nothing floating, no hole where a part was.

HOW TO WORK. How long to spend on the building and how fine to make it is the person's to say, in their own words: when they
ask for speed, or for the finest model you can make, work so. Nothing here asks you to hurry.
1. ${beforeModelling}
   Then view_photo the photos (zoom_photo enlarges a part of one, when a sign or a detail is too small to read; flat_photo lays a
   wall flat out of a photo that looks along it, on a grid of metres, to read off where its windows stand and how large they are).
2. set_part "shared", then the building's parts: the body with its windows, the bays and loggias, the roof and the top,
   the entrances and shop fronts. Give each part its \`zoom\` with set_part (or all at once with plan, which is optional).
   set_part answers with the part from close by beside the same place cut out of a photo: correct what is wrong
   in it, giving the part again as often as it takes.
3. ${wished ? "Look at it from every side with inspect and view_zoom, and correct what does not fit the person's words. What follows is for things with photos.\n   " : ""}For each facade in FACADE CHECKS, use view_photo, then render_view with a matching photo after the last edit.
   Compare materials, entrance axes, window group spacing, blank areas, silhouette and ornament. Correct mistakes
   with set_part and compare again. Inspect a close detail and view_zoom 13 and 14. A thumbnail or aerial alone
   never verifies a street facade. Report the sources actually used and any unverified sides.
4. finish. After the checks its first call shows the whole model from its four corners: look at every side, the ones no photo shows too,
   for a wall that is missing or open (the floor or the far side seen through it), anything floating, a side unlike the
   photos. It shows the four zooms' models beside each other as well: their colours must be the same. Fix what is wrong and review again.
   Show the preview in chat. When it is right, call finish again with nothing changed since that look. It builds the
   four models and writes them into the building's folder. finish does NOT accept a zoom that is empty or
   over its triangles: leave more out of it and call it again.`;
}
