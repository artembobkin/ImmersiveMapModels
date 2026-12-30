// Local district build. The upload and the local tile export hold the
// very same compact model bytes. Keep only one z15 group in memory.
import { validName, type Place } from "../architecture/Project.ts";
import { loadArchiveWasm } from "../archive/ArchiveWasm.ts";
import { modelCounts, readPiece, type PieceContents } from "../archive/PieceTile.ts";
import { tileAt } from "../map/TileGrid.ts";
import { areaPlan, areaPlanId } from "./NycAreaPlan.ts";
import { district } from "./NycAreaSurvey.ts";
import type { DiskFiles } from "./Disk.ts";
import { build, levels, locate, neighbours, order } from "../architecture/area/Build.ts";
import { design, mapPaint } from "../architecture/area/Style.ts";
import { asTile, byteBudget, digest, groupByTile, packet } from "../architecture/area/Package.ts";

export interface SavedArea {
  name: string;
  version: 1;
  /** Older district exports have all five levels starting at 13. */
  firstZoom?: 15;
  complete: true;
  ids: string[];
  at: Place;
  bearing: number;
  packets: { sha: string; bytes: number; models: number }[];
  tiles: { path: string; bytes: number; houses: number; triangles: number; sha: string }[];
  survey: string;
  sources: number;
}

export async function nycArea(files: DiskFiles, args: Record<string, unknown>) {
  const { name } = args;
  if (!validName(name) || Object.keys(args).some(k => k !== "name")) throw new Error("nyc_area needs a surveyed area name.");
  const dir = district(name);
  const { buildings, roads, audit, frame, spec } = await areaPlan(files, name);
  if (!buildings.length) throw new Error("No eligible footprints in this district. " + audit.protectedIds.length +
    " protected, " + (audit.skipped.length + audit.protectedGroup.length) + " excluded, " + audit.missing.length + " missing source records.");
  const city = neighbours(buildings);
  const sites = buildings.map(b => ({ b, pos: locate(b, frame), id: areaPlanId(name, b.source.osm) }));
  sites.sort((a, b) => order(a.pos) - order(b.pos) || (a.id < b.id ? -1 : 1));
  const mean = (key: "latitude" | "longitude") => sites.reduce((sum, s) => sum + s.pos[key], 0) / sites.length;
  const manifest: SavedArea = { name, version: 1, firstZoom: levels[0], complete: true, ids: sites.map(v => v.id),
    at: [mean("latitude"), mean("longitude")], bearing: 0, packets: [], tiles: [], survey: digest(JSON.stringify(spec)),
    sources: sites.reduce((n, v) => n + v.b.replaces.length, 0) };
  const folder = dir + "preview.tiles/";
  const styles: Record<string, number> = {};
  const records = sites.map(({ b, pos, id }) => {
    const { kind, year, levels, wall, roof } = design(b.source);
    const height = Math.max(...b.solids.map(v => v.height));
    const paint = mapPaint(17, height);
    styles[kind] = (styles[kind] ?? 0) + 1;
    return { id, osm: b.replaces, address: b.source.city?.address, bin: b.source.city?.bin, at: [pos.latitude, pos.longitude],
      year, kind, levels, wall: paint.surface(wall), roof: paint.surface(roof), height, part: b.source.part };
  });
  await loadArchiveWasm();
  const groups = new Map<string, typeof sites>();
  for (const s of sites) {
    const { x, y } = tileAt(s.pos.latitude, s.pos.longitude), key = x + "/" + y;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  async function save(parts: PieceContents[]) {
    for (const [key, models] of groupByTile(parts)) {
      const path = "buildings/2/" + key + ".mvt", data = asTile(models);
      const piece = readPiece(models);
      const triangles = piece.models.reduce((n, b) => n + modelCounts(b).triangles, 0);
      manifest.tiles.push({ path, bytes: data.length, houses: piece.models.length, triangles, sha: digest(data) });
      await files.write(folder + path, data);
    }
  }
  for (const [key, group] of groups) {
    const near: PieceContents[] = [];
    let batch: PieceContents[] = [], bytes = 0;
    async function flush() {
      if (!batch.length) return;
      const part = packet(name as string, batch);
      await files.write(dir + "packets/" + part.sha + ".imna.gz", part.bytes);
      manifest.packets.push({ sha: part.sha, bytes: part.bytes.length, models: part.models });
      batch = [];
      bytes = 0;
    }
    for (const { b, pos, id } of group) {
      const parts = levels.map(z => build(id, pos, b, z, roads, city).piece);
      const weight = parts.reduce((s, p) => s + p.models[0]!.byteLength, 0);
      if (bytes + weight > byteBudget) await flush();
      batch.push(...parts);
      bytes += weight;
      near.push(...parts);
    }
    await flush();
    await save(near);
    console.log("15/" + key + ": " + group.length + " models");
  }
  const detail = levels.map(zoom => {
    const tiles = manifest.tiles.filter(t => t.path.startsWith("buildings/2/" + zoom + "/"));
    return { zoom, tiles: tiles.length, buildings: tiles.reduce((n, t) => n + t.houses, 0),
      triangles: tiles.reduce((n, t) => n + t.triangles, 0), bytes: tiles.reduce((n, t) => n + t.bytes, 0) };
  });
  await files.write(dir + "buildings.json", JSON.stringify(records));
  await files.write(dir + "coverage.json", JSON.stringify({ ...audit, styles, detail }, null, 2));
  await files.write(folder + "manifest.json", JSON.stringify(manifest));
  console.log([sites.length + " models across " + manifest.tiles.length + " cells. Ordinary blocks below zoom 15.",
    ...detail.map(t => "Zoom " + t.zoom + ": " + t.buildings + " models, " + t.triangles + " triangles in the district."),
    manifest.sources + " source volumes. " + audit.protectedIds.length + " protected. " + audit.skipped.length +
    " non-building or out-of-scope features. " + audit.protectedGroup.length + " members of protected buildings.",
    "Missing source records in the survey tiles: " + audit.missing.length,
    "Local tiles: " + files.at(folder), "Coverage: " + files.at(dir + "coverage.json")].join("\n"));
}
