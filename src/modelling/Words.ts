// What the agent is told of each word the kit can build with. No agent has all of them: a building's toolset
// (`toolsets/`) names the ones it is built with, and the brief tells of those alone. The words were tuned on
// agents' runs: change them with care.

import { sheetFrom, sheetStorey } from "../render/DrawnWalls.ts";

export const words = {
  block: `  b.block({base: 0, top: b.height, colour, openings: [...], surround: true, frame, roof})
      The building's body on its OSM outline (or \`ring: [[x, y], ...]\` for a prism of your own), with openings cut into its walls:
      {wall, s, z, width, height, kind: "window" | "door", arched, glass, colour}   s: the opening's middle along the wall; z: its sill
      above the ground (a door stands on the solid's base). \`surround: false\` for plain modern windows; \`frame\`: the surrounds' colour.
      \`roof\`: {shape: "flat", parapet: 1.2} by default, or the recipe's roof words, or false for none.`,

  windowRow: `  b.windowRow({wall, from, to, z, count, width, height, arched, literal}) -> openings
      Spread ...b.windowRow(...) into a block's openings, one measured repeated group on one floor at a time.
      from and to are the run's LEFT AND RIGHT BOUNDARIES in wall metres, not the centres of its end windows.
      Give the real count, sill z, width and height from the photo once. Keep runs separate at entrances, stairs and blank piers.
      The kit centres the group. In dense rows it draws FEWER AND LARGER windows, the same ones at every zoom, cut in with
      their full recess at zoom 16: about half as many, each wider for those left out. Groups with an unchanged count keep the map's standard proportions.
      Leave space for surrounds. Reserve literal:true for groups whose exact count identifies the building,
      such as a distinctive arcade.
      On a 38 m wall use b.block({openings:[...b.windowRow({wall:1,from:1,to:37,z:4,count:12,width:1.5,height:2})]})
      This one call gives the same 4 openings at every zoom. Do not code those counts yourself.
      A window's glass belongs INSIDE the wall. Never use a stack of thin b.box, b.onWall or b.prism solids for windows.`,

  room: `  b.room({name, light}, () => {...})   the glass made inside is one room (WHAT IS BEHIND THE GLASS, above)`,

  bay: `  b.bay({wall, s, width, depth, base, top, colour, openings: [...], surround, frame, roof})
      A box standing \`depth\` out of a wall, centred at s: a bay, a stack of loggias, a porch, an overhanging block of upper floors.
      Its openings are on its front: {s, z, width, height, ...} with s from the BAY's left edge and z above the ground.`,

  onWall: `  b.onWall({wall, s, z, width, height, depth, colour})    a block lying on a wall: a band, a canopy's slab, a plinth course, an air conditioner`,

  text: `  b.text({wall, s, z, text, height, depth, colour})       solid letters
      SIGNS CARRY NO PICTURES AND NO WORDS on the map: a sign is a plain board, b.onWall in the sign's main colour, its real size.
      Solid letters are only for a name the building itself is known by, large on its roof or front (a station's, a theatre's,
      a hotel's): they cost some 70 triangles a letter, so one such name on a building and never a shop's.`,

  sign: `  b.sign({wall, s, z, width, height, text, colour, text_colour})   a board with solid letters, under the rule of b.text`,

  form: `  b.form({sections: [{z, size: [across, deep], at, turn, chamfer}, ...], heading, colour, top_colour, faces: [...]})
      THE WHOLE BODY AS ONE SKIN through 2 to 24 sections, from the ground up: a taper, a lean, a bend, a twist, a waist, a crown.
      A section's plan is \`size\` (a rectangle) or \`radius\` with the form's \`sides\` (6, 8, 12), or \`scale\` of the form's \`ring\`
      ([[x, y], ...], the building's outline when not given), or a \`ring\` of its own, the same number of points in each. \`at\` is its middle,
      \`turn\` its degrees clockwise. \`chamfer\` cuts a rectangle's corners, in metres, 0 in one section and half its side in another for
      a tower that turns from a square into a square set diagonally.
      SIDES are counted counter-clockwise: a rectangle's are 0 south, 1 east, 2 north, 3 west before its heading. With a chamfer in any
      section they are eight, the walls 0, 2, 4, 6 and the cut corners 1, 3, 5, 7. LEVEL i lies between sections i and i + 1.
      \`faces\`: [{side: 0 | [0, 2] | "all", level, colour, inset, push, panels}], a later one over an earlier. \`inset\` draws the face in from its
      edges and \`push\` moves it out (or in, under 0): a niche, a raised field, a storey standing out.
      \`panels\`: {rows, columns, margin: [sides, foot and head], gap: [across, up], colour, depth}: large flat panels IN the face, however it
      leans or bends: windows of a tower, a sign's field, stripes. Some 8 triangles each. \`colour\` may be (row, column) => a colour, or null for
      plain wall there. gap 0 joins them into one sheet. Use one glass face for continuous glazing. The map draws its
      bays, storeys and groups of lit rooms at every zoom. Keep the same glass, height and floor spacing in each model.
      Reserve panels for actual architectural divisions, recesses and opaque bands.
      \`shade\`: "smooth" for a round form.`,

  gradient: `  b.gradient({foot: 0.65})   the whole model darker at its foot (0.55 to 1), evenly up to its own colours at its top. It costs nothing and gives
      a plain form its volume: once a model, 0.65 for a tower, 0.8 for a low building.`,

  illuminate: `  b.illuminate({colour: "lm_white", base: 82, top: 90})
      Where night views show illuminated trim, a crown or a mast, use a distinct solid colour for it. All faces of that
      colour entirely within this height range keep their own colour at night. It is not for glass.`,

  uplight: `  b.uplight({colour: "#8ED7FF", height: 26, strength: 0.6})
      Light solid walls from the ground up at night. Use a palette name or #RRGGBB, height in metres and strength
      from 0 to 1 (default 0.65). The light fades smoothly to zero at height. Glass, roofs and b.illuminate trim
      keep their own lighting. Set material: "lm_steel" to target one wall colour. A material rule overrides the
      general one, including strength: 0 to exclude it. Put the rule once in shared so it applies at every zoom.
      base: 64 puts the lamps on a terrace that high: nothing under it is lit, and height counts from there. from: [east, north]
      is the side they shine from: sides turned to it are lit most, others little, and what looks inward stays dark. Give a rule for
      each terrace and side. Without them every face is lit alike, which looks like a glowing material and not like light.`,

  prism: `  b.prism({ring: [[x, y], ...], base, top, colour, frame, top_colour})
      Glass walls have a flat lm_roof top from ${sheetFrom.high} m high, and framed glass prisms at any height do too.
      Use top_colour to change just the top, for example to give a glazed atrium its glass roof.
      \`frame: true\` gives a GLASS prism the standard frame. For a measured grid use frame: {storey, step, mullion, colour}.
      Give the real vertical and horizontal spacing and bar width in metres once. Storey height defaults to the building's
      spacing if known, otherwise ${sheetStorey.usual} m. Defaults for step and mullion are 2 and 0.22 m. The width must be positive
      and smaller than both spacings. The map draws this same grid at all zooms. Leave frame out for automatic glazing.`,

  box: `  b.box({at: [x, y], base, size: [along, across, up], heading, colour})`,

  cylinder: `  b.cylinder({at: [x, y], base, radius, height, radius_top, colour})`,

  ball: `  b.ball({at: [x, y, z], radius, colour})`,

  point: `  b.point(wall, s, z, out) -> [x, y, z]                    a place \`out\` metres before a wall, for the solids here (a porch's column, a rail's end)`,

  beam: `  b.beam({from: [x, y, z], to: [x, y, z], radius | width, height, colour})   a straight bar between two points in space: a SLOPED
      handrail, a brace, a pipe, a cable, a flagpole, a canopy's stay. One beam from end to end, never a staircase of boxes.
  b.beam({path: [[x, y, z], ...], radius | width, height, colour, closed, smooth})   ONE BENT bar through the points, a smooth curve
      through them: a curved handrail, a downpipe with its bends, a wrought-iron canopy's arc, a lamp's swan neck, a sagging chain
      or cable, a sign's neon outline. \`closed: true\` joins its end to its start (a ring, a hoop). \`smooth: false\` keeps the
      corners sharp (a pipe's elbows). Never a bend made of straight beams end to end: their joints show.`,

  sweep: `  b.sweep({path: [[x, y, z], ...], radius | section: [[across, up], ...], scale: [1, 0.6, ...], twist, closed, colour})   a SECTION CARRIED
      ALONG A CURVE, growing, shrinking and turning on the way: a sail, a curved fin, a horn, a tapering spire that leans, a ribbon,
      a ring of any section, a curved canopy's edge. The path is a smooth curve through its points (\`smooth: false\` keeps its
      corners). \`section\` is the outline carried, in metres about the path ([across, up]); \`radius\` a round one. \`scale\` is its
      size along the way, from the path's start to its end, as many numbers as you like, a smooth curve through them (or
      [across, up] pairs, to flatten or widen it); 0 is a point. \`twist\`: the degrees it has turned by the end.`,

  profile: `  b.profile({wall, s, length, profile: [[out, z], ...], colour})   an outline drawn in the plane square to a wall ([metres out of the
      wall, metres up]) and pushed \`length\` along the wall, centred at s: a flight of steps by its side view, a ramp, a sloped
      canopy, a cornice or a hood of any section, a buttress.`,

  extrude: `  b.extrude({profile: [[u, z], ...], at: [x, y], heading, length, colour})   the same anywhere: u runs along \`heading\` from \`at\``,

  hull: `  b.hull({points: [[x, y, z], ...], colour})    the convex solid around any points: a wedge, a pyramid, a sloped slab, a bay's faceted skirt`,

  loft: `  b.loft({rings: [[[x, y, z], ...], ...], colour})   a solid through rings of points (the same count each): a taper, a bend, an arch's curve`,

  geo: ` ANY SOLID AT ALL: the geometry library itself, Manifold (the same that unites the model). const { Manifold, CrossSection } = b.geo
  Manifold.cube([x, y, z], center), Manifold.cylinder(height, radiusLow, radiusHigh, segments, center), Manifold.sphere(radius, segments)
  Manifold.extrude(crossSectionOrPolygons, height, divisions, twistDegrees, scaleTop)     a plan outline pushed up, twisted, tapered
  Manifold.revolve(crossSectionOrPolygons, segments, degrees)   a profile [[radius, height], ...] turned round the z axis: a round
      column with its base and capital, a baluster, a dome, a vase, a round bay; \`degrees\` under 360 for a part of the turn
  Manifold.hull([solidsOrPoints]), Manifold.union(a, b), Manifold.difference(a, b), Manifold.intersection(a, b)
  solid.subtract(other), .add(other), .intersect(other)      CUT ONE SOLID OUT OF ANOTHER: an arch through a wall, a niche, a window
      in a faceted bay, a doorway in a porch, a hollow
  solid.translate([x, y, z]), .rotate([degX, degY, degZ]), .scale(k | [x, y, z]), .mirror([nx, ny, nz]), .trimByPlane([nx, ny, nz], offset)
  solid.warp((v) => { v[0] = ...; }), .refine(n), .smoothOut()     bend, bulge, round what the rest cannot
  CrossSection.square([w, h], center), .circle(radius, segments), .ofPolygons([[[x, y], ...]]), .offset(delta), .hull(), .union/.difference`,

  add: `  b.add(solid, colour)                          puts a Manifold solid into the model, in a palette colour: nothing shows until added
  b.add(solid, colour, {shade: "smooth"})       the same, LIT AS ONE SURFACE: for every solid that is round or curved in the building`,

  place: `  b.place(solid, {wall, s, z, out}) -> solid    moves a solid modelled in a wall's own axes to its place: its x along the wall
      (left to right as you face it), its −y out of the wall towards you, z up; then b.add it
  Model a thing once at the origin as a function returning a Manifold, then place copies of it (every column, every balcony).`,

  feature: `  b.feature({kind, colour, base, ...})   a ready form:
      {kind: "steps", from: [x, y], to: [x, y], depth, height, count}   a flight of steps before the line from \`from\` to \`to\`
      {kind: "colonnade", from, to, height, radius, columns}            a row of columns with its beam
      {kind: "pediment", from, to, height, depth}                       a triangular gable over it
      {kind: "statue", at: [x, y], height, width, heading, pedestal}    a figure, \`pedestal\` the height of the block under it`,
} as const;

/** A word of the kit, as a toolset names it. */
export type Word = keyof typeof words;
