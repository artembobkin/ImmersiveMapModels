// Portable part of publication. The site takes the recipe, never meshes,
// templates, URLs or scripts supplied by a client. A single Forms catalogue
// spans projects, so identical details in one tile have one vertex range.
import { initSync } from "../archive/pkg/archive_wasm.js";
import { compile, nycZooms, type NycZoom } from "./Compiler.ts";
import { Forms } from "./Mesh.ts";
import { projectHouses, type Project } from "./Project.ts";
import { address, placed, streams } from "./Tiles.ts";

function owners(project: Project) {
  if (!project?.sites) throw new Error("Only an OSM block can replace buildings. Use nyc_block first.");
  return projectHouses(project).map((h) => placed(h, project.name, project.at, project.bearing));
}

/** Small enough for the spatial index. Exact footprint dimensions stay available for acceptance. */
export function describe(project: Project) {
  const houses = owners(project).map(({ id, house: h, osm, latitude, longitude }) => ({
    id, osm: osm!, latitude, longitude, bearing: h.site!.bearing, width: h.width, depth: h.depth, height: h.height,
  }));
  return { name: project.name, houses };
}

export function buildCell(module: WebAssembly.Module, projects: Project[], z: NycZoom, x: number, y: number, ids: string[]) {
  if (!nycZooms.includes(z)) throw new Error("No procedural layer at this zoom.");
  initSync({ module });
  const wanted = new Set(ids), cells = new Forms();
  const items: Parameters<typeof streams>[1] = [];
  for (const p of projects) {
    for (const place of owners(p)) {
      if (!wanted.has(place.id)) continue;
      const a = address(place, z);
      if (a.x !== x || a.y !== y) throw new Error("Misplaced house " + place.id);
      const geometry = compile(place.house, z, cells);
      const fallback = z <= 13 ? geometry : compile(place.house, 13, cells);
      items.push({ place, geometry, fallback });
      wanted.delete(place.id);
    }
  }
  if (!items.length || wanted.size || items.length !== ids.length) throw new Error("Incomplete block index.");
  return streams({ z, x, y, cell: z + "/" + x + "/" + y }, items);
}
