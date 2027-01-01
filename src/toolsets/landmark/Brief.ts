// What the agent is told of a landmark: how it is built, and the words that are its toolset's own.

export const landmarkBuild = `THIS IS A LANDMARK: A TOY OF ITSELF. Whoever sees it from afar must know it at once and like it.
  PROPORTIONS. Lower and stouter than it is: some 10% off a tall one's height, its characteristic parts (arches, a dome, a cabin, a crown) 20 to
  100% larger, thin ends (a spire, a mast) shorter and thicker. It stands on its real place and about its real footprint.
  FORM. A few large closed solids, as a modeller would make a toy. The curve that makes it itself is given by 2 to 4 straight lengths.
  Solids stand 0.05 m apart rather than cross: those that meet are cut by one another and cost three times as much.
  TONES. Two or three flat ones of one family, and no more: the body, a darker one for large fields on its broad faces, a light one for what the eye
  is to find (platforms, arches' rims, a cabin). One flat colour over all of it looks unfinished. Few and large fields: many small ones read as windows.
  EDGES are round, 2 to 5 m on the large forms, so that they show from the map. Cut each by ONE narrow bevel at some 45 degrees and build the solid with
  b.soft: light goes over the bevel from wall to wall and the walls stay flat. Two triangles an edge, never a fan of strips. None at zoom 13.
  WHAT HARDLY STANDS OUT IS PAINTED, NOT BUILT. A field, a panel, a band or a rim less than some 1 m out of its face or into it is b.paint.
  NIGHT. It is lit by lamps and does not burn: light alike on every face and fading over the whole height looks like a glowing material. Give
  b.uplight a \`base\` for each terrace and a \`from\` for each lit side, two opposite ones, its height short enough to die away before the next terrace.
  What shines on the real one, a lantern or a dome, has a colour of its own and a b.uplight by that \`material\`, 20 times as high as the model so that it is even. The map lights no face flatter than 53 degrees: keep sloped sides, their corners' bevels too, steeper than that.
  ALL ZOOMS ARE ONE MODEL: the same proportions, tones and fields at each, only coarser. A change of its look is made at every zoom at once.
  Its command: \`enlarge\`, to show it larger than it is at zooms 12 and 11.
  AN EXAMPLE to read, the Eiffel Tower, in the generator's folder: src/toolsets/landmark/examples/eiffel-tower/. Learn from how it is made. Its forms are its own.`;

export const landmarkWords = `  b.soft({rings: [[[x, y, z], ...], ...], colour})   a solid through rings of points (the same count each), its bevels lit round. Two rings are its convex solid.
  b.soft({solid, colour})                            the same of a Manifold solid.
  b.slab({ring: [[x, y], ...], base, top, round, colour})   a plate on a convex plan, all its edges round by \`round\` metres. Each zoom gets what it shows.
  b.paint({points: [[x, y, z], ...], out: [x, y, z], colour, layer})   a flat patch on a face: its outline in the face's own plane, and any direction away
      from the face. Two triangles for four corners. A face that bends takes a patch for each flat piece. Patches of one layer must not overlap,
      they would flicker: one over another has \`layer: 1\`.`;
