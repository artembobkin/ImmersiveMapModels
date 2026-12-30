// Compile on the modeller's computer. The map receives only its own MVT
// fields 16/17 plus the placement data needed to verify the survey.
import { loadArchiveWasm } from "../archive/ArchiveWasm.ts";
import { projectHouses, type Project } from "./Project.ts";
import { buildingTiles, firstHouseZoom, placed } from "./Tiles.ts";

export function placements({ name, at, bearing }: Project, models: ReturnType<typeof projectHouses>) {
  return models.map((h) => {
    const place = placed(h, name, at, bearing);
    const { id, osm, latitude, longitude } = place;
    return { id, osm: osm!, latitude, longitude, bearing: h.site!.bearing, width: h.width, depth: h.depth,
      height: h.height, firstZoom: firstHouseZoom(place) };
  });
}

export async function publication(project: Project) {
  if (!project?.sites) throw new Error("Only an OSM block can replace buildings. Use nyc_block first.");
  const { name, at, bearing } = project;
  const models = projectHouses(project);
  const houses = placements(project, models);
  await loadArchiveWasm();
  const tiles = buildingTiles(name, models, at, bearing);
  // The manifest is deliberately a whitelist. No project text, comments,
  // reference photos, local paths, credentials or code over the wire.
  const cells = tiles.map(({ path, data }) => ({ cell: path.slice("buildings/2/".length, -4), bytes: data.length }));
  const header = new TextEncoder().encode(JSON.stringify({ version: 1, target: "map", name, at, houses, cells }));
  const length = 8 + header.length + tiles.reduce((n, t) => n + t.data.length, 0);
  if (length > 16 * 1024 * 1024) throw new Error("The block exceeds 16 MiB. Use smaller surveyed groups.");
  const bytes = new Uint8Array(length);
  bytes.set([73, 77, 78, 89]); // IMNY, u32 manifest size, UTF-8 JSON, then the complete cells in order.
  new DataView(bytes.buffer).setUint32(4, header.length, true);
  bytes.set(header, 8);
  let offset = 8 + header.length;
  for (const { data } of tiles) {
    bytes.set(data, offset);
    offset += data.length;
  }
  return { bytes, houses, tiles };
}
