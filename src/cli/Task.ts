// A building made ready to model: its outline and its parts out of the map's
// data, its place's palette, the search for its photos begun. And the photos
// taken for it set about it, as its modelling reads them.

import { LandmarkSource } from "../generator/LandmarkSource.ts";
import { listLandmarks, landmarkOf, type LandmarkEntry } from "../landmarks/LandmarkFolders.ts";
import { landmarkName } from "../landmarks/LandmarkMaker.ts";
import { slug } from "../landmarks/Slug.ts";
import { tileAt, tileName, type TileKey } from "../map/TileGrid.ts";
import { buildingPhotos } from "../modelling/Photos.ts";
import { isFrame } from "../modelling/Views.ts";
import type { OsmBuilding } from "../osm/OsmBuilding.ts";
import { TileOsm } from "../osm/TileOsm.ts";
import { TileProjection } from "../osm/TileProjection.ts";
import { Palette } from "../palette/Palette.ts";
import { countryGrid, worldPalette, worldPaletteAt } from "../palette/world/WorldPalettes.ts";
import { readJSON, writeJSON } from "../project/Files.ts";
import type { Environment } from "../tools/Environment.ts";
import { referenceKey, referencePath, type ReferenceTask } from "../tools/References.ts";
import type { PhotosFile } from "../tools/Tools.ts";

/** The most photos a building is modelled from. */
const photosMost = 60;

/** The licence a model is given to the map under. */
const modelLicense = { license: "CC0 1.0", credit: "ImmersiveMap contributors" };

/** The building this folder is of: null before it is begun. */
export async function building(env: Environment): Promise<LandmarkEntry | null> {
  const file = (await env.files.list("tiles/")).find((f) => f.path.endsWith("/landmark.json"));
  const m = file && /^tiles\/15\/(\d+)\/(\d+)\//.exec(file.path);
  return m ? (await listLandmarks(env.files, { x: Number(m[1]), y: Number(m[2]) }))[0] ?? null : null;
}

async function osmOf(env: Environment, tile: TileKey): Promise<TileOsm | null> {
  const cut = await env.tileCut(tile);
  return cut ? TileOsm.read(new TileProjection(tile), cut) : null;
}

/** The building in the tile its middle is in, where the map files it: the mean of its outer rings' corners. */
async function home(env: Environment, osmId: string, near: TileKey): Promise<{ osm: TileOsm; building: OsmBuilding }> {
  const find = (osm: TileOsm | null) => osm?.buildings.find((b) => b.id === osmId && !b.isPart) ?? osm?.buildings.find((b) => b.id === osmId);
  const first = await osmOf(env, near), at = find(first);
  if (!first || !at) throw new Error(`The map's data has no building ${osmId} there.`);
  const corners = at.polygons.flatMap((p) => p[0] ?? []), n = Math.max(1, corners.length);
  const [lon, lat] = first.projection.lonLat({ x: corners.reduce((s, p) => s + p.x, 0) / n, y: corners.reduce((s, p) => s + p.y, 0) / n });
  const own = tileAt(lat, lon);
  if (tileName(own) === tileName(near)) return { osm: first, building: at };
  const osm = await osmOf(env, own), there = find(osm);
  return osm && there ? { osm, building: there } : { osm: first, building: at };
}

/** The name of a model's folder on the map: the building's name and its OSM id, so that no two buildings share one. */
export function folderName(name: string, osmId: string): string {
  const [kind, id] = osmId.split("/");
  return `${slug(name, new Set()).slice(0, 80)}-${kind}-${id}`;
}

/** A building with all that is one with it (`TileOsm.group`), its outline first, in the tile the outline's middle is in: one named by a building that stands in another is that other. */
export async function wholeOf(env: Environment, osmId: string, lon: number, lat: number): Promise<{ osm: TileOsm; group: OsmBuilding[] }> {
  const { osm, building: named } = await home(env, osmId, tileAt(lat, lon)), whole = osm.group(named)[0]!;
  const at = whole.id === named.id ? { osm, building: named } : await home(env, whole.id, osm.projection.tile);
  return { osm: at.osm, group: at.osm.group(at.building) };
}

/** The work on a building begun; one begun before is gone on with. */
export async function begin(env: Environment, osmId: string, lon: number, lat: number): Promise<LandmarkEntry> {
  const before = await building(env);
  if (before) return before;
  const { osm, group } = await wholeOf(env, osmId, lon, lat), it = group[0]!;
  const { files } = env, tile = osm.projection.tile, at = `tiles/${tileName(tile)}/`;
  const ring = it.polygons[0]?.[0];
  if (!ring || ring.length < 3) throw new Error(`The map's data has no outline of ${osmId}.`);
  const [east, north] = osm.projection.lonLat(it.centroid);
  const palette = worldPaletteAt(north, east, await countryGrid());
  const colours = worldPalette(palette);
  if (!colours) throw new Error(`No palette ${palette}.`);
  await files.write(`config/palettes/${palette}.json`, Palette.writeFile(colours));
  await files.write(`${at}palette.json`, Palette.writeTileFile(palette));
  const name = landmarkName(osm, it, [], group), id = folderName(name, it.id);
  const { landmark, footprint } = landmarkOf(id, name, group, osm.projection);
  const search: ReferenceTask = { building: it.id, name, outline: ring.map((p) => osm.projection.lonLat(p)), members: group.slice(1).map((b) => b.id), top: Math.max(0, ...group.map((b) => b.height ?? 0)) || 20, asked: new Date().toISOString(), done: false };
  await writeJSON(files, referencePath(referenceKey(it.id)), search);
  await writeJSON(files, `${at}landmarks/${id}/footprint.geojson`, footprint);
  await writeJSON(files, `${at}landmarks/${id}/landmark.json`, landmark);
  return (await building(env))!;
}

/** The photos imported set about the building, with the frames their review gave them, and whom each is owed to. Answers how many. */
export async function usePhotos(env: Environment, entry: LandmarkEntry): Promise<number> {
  const { files } = env, at = entry.folder;
  const source = new LandmarkSource(await readJSON<unknown>(files, `${at}landmark.json`));
  const osmId = source.buildings.find((b) => !b.part)?.osm ?? source.buildings[0]!.osm;
  const search = await readJSON<ReferenceTask>(files, referencePath(referenceKey(osmId)));
  if (!search?.done) throw new Error("finish_references first: every side searched and every frame looked at.");
  // A photo of a side no other shows comes before a further one of the same side.
  const shows = new Map(Object.entries(search.imported ?? {}).map(([name, id]) => [id, search.shows?.[name] ?? []]));
  const all = (await env.photos.all()).filter((p) => shows.has(p.pose.id)), seen = new Set<string>();
  const first = all.filter((p) => shows.get(p.pose.id)!.filter((side) => !seen.has(side) && seen.add(side)).length > 0);
  const chosen = [...first, ...all.filter((p) => !first.includes(p))].slice(0, photosMost);
  if (chosen.length === 0) throw new Error("No photo is imported: a building is modelled from photos, so import_references some, or stop and say that none was found.");
  const before = (await readJSON<PhotosFile>(files, `${at}photos.json`))?.photos ?? [];
  const photos = buildingPhotos(source, chosen.map((p) => p.pose)).map((p) => {
    const was = before.find((b) => b.id === p.id), frame = search.frames?.[String(p.id)];
    // One placed on a side by hand stays there.
    const { frame: _before, ...placed } = was?.placed ? was : p;
    return isFrame(frame) ? { ...placed, frame } : placed;
  }).sort((a, b) => a.id - b.id);
  await writeJSON(files, `${at}photos.json`, { photos, detail: "close" } satisfies PhotosFile);
  await writeJSON(files, `${at}credits.json`, {
    model: modelLicense, written: new Date().toISOString(),
    photos: chosen.map((p) => ({ id: p.pose.id, source: p.source, author: p.author, license: p.license, link: p.link })),
  });
  return photos.length;
}
