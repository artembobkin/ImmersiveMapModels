// Portable part of publication. The site takes the recipe, never meshes,
// templates, URLs or scripts supplied by a client. A single Forms catalogue
// spans projects, so identical details in one tile have one vertex range.
import { initSync } from "../archive/pkg/archive_wasm.js";
import { houseLimit, mapHouse, type HouseZoom } from "./Compiler.ts";
export { houseLimit } from "./Compiler.ts";
import { Forms } from "./Mesh.ts";
import { projectHouses, type Project } from "./Project.ts";
import { address, firstHouseZoom, placed, streams } from "./Tiles.ts";

function owners(project: Project) {
  if (!project?.sites) throw new Error("Only an OSM block can replace buildings. Use nyc_block first.");
  return projectHouses(project).map((h) => placed(h, project.name, project.at, project.bearing));
}

/** Small enough for the spatial index. Exact footprint dimensions stay available for acceptance. */
export function describe(project: Project) {
  const houses = owners(project).map((place) => {
    const { id, house: h, osm, latitude, longitude } = place;
    return { id, osm: osm!, latitude, longitude, bearing: h.site!.bearing, width: h.width, depth: h.depth,
      height: h.height, firstZoom: firstHouseZoom(place) };
  });
  return { name: project.name, houses };
}

/** The houses `ids` of one cell. The caller chose them, by the first zoom
 * each had when its block was published and by the cell's limit, and that
 * choice is not made again here: the thresholds may have moved since. */
export function buildCell(module: WebAssembly.Module, projects: Project[], z: HouseZoom, x: number, y: number, ids: string[]) {
  if (!ids.length || ids.length > houseLimit(z)) throw new Error("Invalid procedural cell size at zoom " + z);
  initSync({ module });
  const wanted = new Set(ids), cells = new Forms();
  const items: Parameters<typeof streams>[1] = [];
  for (const p of projects) {
    for (const place of owners(p)) {
      if (!wanted.has(place.id)) continue;
      const a = address(place, z);
      if (a.x !== x || a.y !== y) throw new Error("Misplaced house " + place.id);
      items.push({ place, ...mapHouse(place.house, z, cells) });
      wanted.delete(place.id);
    }
  }
  if (!items.length || wanted.size || items.length !== ids.length) throw new Error("Incomplete block index.");
  return streams({ z, x, y, cell: z + "/" + x + "/" + y }, items);
}
