// The recipe's words the generator knows, TileKit's lists in
// `LandmarkGenerator`: roof shapes, feature kinds, statue shapes, shape
// kinds, and OSM's roof:shape in the recipe's words.

export const roofShapes: readonly string[] = ["flat", "gabled", "skillion", "hipped", "pyramidal", "dome", "onion", "spire", "mansard", "vault"];
export const featureKinds: readonly string[] = ["colonnade", "pediment", "statue", "box", "steps"];
export const statueShapes: readonly string[] = ["figure", "horse", "quadriga", "equestrian", "obelisk", "cross", "star", "flame", "crescent"];
export const shapeKinds: readonly string[] = ["box", "cylinder", "cone", "sphere", "dome", "prism", "loft", "text", "ring"];

/** OSM's roof:shape in the recipe's words: the nearest of its shapes, flat for one it has no likeness of. */
export function roofShape(osm: string): string {
  if (roofShapes.includes(osm)) return osm;
  switch (osm) {
    case "half-hipped": case "side_hipped": case "hip": return "hipped";
    case "gambrel": return "mansard";
    case "round": return "vault";
    case "saltbox": case "side_half-hipped": return "gabled";
    case "lean_to": case "shed": return "skillion";
    case "cone": case "conical": return "spire";
    case "pyramid": case "pyramidal": return "pyramidal";
    case "onion": case "helm": case "bulbous": return "onion";
    case "dome": case "half_dome": case "spherical": return "dome";
    default: return "flat";
  }
}
