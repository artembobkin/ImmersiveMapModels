// What the agent is told of how a building is modelled, said in more than one
// place: the brief and the answers of the tools.

export const beforeModelling = "Always call view_above for each building after get_task and before planning or calling set_part. "
  + "With a picture from above (add_ortho) compare it with the numbered outline for wings, courtyards, setbacks and roof structures. "
  + "If you can find none, use the outline and street photos and say what remains uncertain.";

export const stylised = "MAKE A STYLISED MODEL, NOT A COPY. The building is known by its silhouette, proportions, colours and the two or three features that make it itself: "
  + "choose those first and make them large and slightly exaggerated. Everything else is told in fewer, larger and thicker forms. "
  + "The triangles a zoom allows are a frame not to go beyond and never an aim: a model with far fewer is as good or better. When the forms are told, stop, and never add detail because some are left. "
  + "Leave out what is under 0.5 m across as seen from the front, or join it with its neighbours into one larger form. How far a relief stands out may be less, and the frames the kit draws are its own. "
  + "Of ribs, a railing, balusters, battlements or any other thing there is a lot of, give the pattern and not the number: a few thick square members in place of hundreds of bars. "
  + "A lattice or a truss is never modelled as bars, at any zoom: crossing bars shimmer on the map and say nothing. A tall lattice tower is its curved legs as plain closed solids, the arches between them, the platforms and the spire, and up close a few large sunk fields on the broad faces. "
  + "Keep the real count only of large things that are few and known by it, a portico's eight columns. ";

export const mapStyle = stylised + "Work facade by facade, including narrow ends. Use the actual photos to decide what makes each side different. "
  + "Study view_photo and compare render_view for each photographed facade after your last edit, even in a batch. "
  + "For a side no photo shows, look by the street name, the local name and heritage records, and import_photos what shows it. "
  + "Check every angle against the numbered plan. Name any sides still inferred. "
  + "Keep broad areas quiet, characteristic details slightly exaggerated, and the building's own axes and unique features.";

export const objectStyle = stylised + "Work side by side round it, and use the actual photos to decide what makes each side different. "
  + "Study view_photo and compare render_view for each photographed side after your last edit. "
  + "For a side no photo shows, look by its name, the local name and heritage records, and import_photos what shows it. "
  + "Name any sides still inferred. Use soft bevels, broad quiet surfaces and slightly exaggerated characteristic details. "
  + "Give round things enough sides, and the same colours and outline at every zoom.";

export const farBands = "The facade is the same at every zoom: the same storeys, columns and piers, given once. The map draws the windows from afar and filters them, so never merge, "
  + "thin or enlarge them for zooms 13 and 14. Use the same glass sheets for curtain walls at every zoom, whose storeys and mullions the map draws. Never drop all windows on a glazed facade.";

export const noBareWalls = "No wall is left bare, a courtyard's and a back one too, at zooms 14, 15 and 16. Give a wall no photo shows the windows of the walls that are seen, "
  + "in the same rows and rhythm and plainer. Where a photo shows a blank wall, draw what breaks it up: pilasters, panels, niches, a band of another colour in pieces.";

export const additionalReferences = "For missing views, find photos yourself, side by side, save them to files and import_photos every useful one, even for a single detail or during modelling. "
  + "For lighting, look for an evening or night photo of the same facade, and keep it even when the same angle is covered by day. If none is to be had, say which lighting you inferred. "
  + "After import, run review_reference_frames, correct any wrong frames with set_reference_frame and call finish_references. "
  + "Run use_photos to add the photos, then check them in get_task before continuing.";
