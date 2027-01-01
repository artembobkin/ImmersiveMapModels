// A building made ready to model: its outline and its parts out of the map's
// data, local material colours, the list of its photos begun. And the photos
// taken for it set about it, as its modelling reads them.

import { LandmarkSource } from "../generator/LandmarkSource.ts";
import { listLandmarks, landmarkOf, type LandmarkEntry, type LandmarkJSON } from "../landmarks/LandmarkFolders.ts";
import { landmarkName } from "../landmarks/LandmarkMaker.ts";
import { slug } from "../landmarks/Slug.ts";
import { tileAt, tileName, type TileKey } from "../map/TileGrid.ts";
import { buildingPhotos } from "../modelling/Photos.ts";
import { isFrame } from "../modelling/Views.ts";
import { blockOf, type Block } from "../osm/Block.ts";
import { OsmBuilding } from "../osm/OsmBuilding.ts";
import { keepMap, mapAround } from "../osm/MapData.ts";
import { TileOsm, type FeatureCollection } from "../osm/TileOsm.ts";
import { TileProjection } from "../osm/TileProjection.ts";
import { projectPalette } from "../palette/ProjectPalette.ts";
import { readJSON, writeJSON } from "../project/Files.ts";
import type { Environment } from "../tools/Environment.ts";
import { referenceKey, referencePath, type ReferenceTask } from "../tools/References.ts";
import type { PhotosFile } from "../tools/Tools.ts";

/** The most photos a building is modelled from. */
const photosMost = 60;

/** The licence a model is made under. */
const modelLicense = { license: "CC0 1.0", credit: "ImmersiveMap contributors" };

/** The building this folder is of: null before it is begun. */
export async function building(env: Environment): Promise<LandmarkEntry | null> {
  const file = (await env.files.list("tiles/")).find((f) => f.path.endsWith("/landmark.json"));
  const m = file && /^tiles\/15\/(\d+)\/(\d+)\//.exec(file.path);
  return m ? (await listLandmarks(env.files, { x: Number(m[1]), y: Number(m[2]) }))[0] ?? null : null;
}

/** How much of the map's data round a building is kept with it and read, in metres. */
const kept = 600;

/** The building in the tile its middle is in, where its files are: the mean of its outer rings' corners. */
function home(map: FeatureCollection, osmId: string, near: TileKey): { osm: TileOsm; building: OsmBuilding } {
  const find = (osm: TileOsm) => osm.buildings.find((b) => b.id === osmId && !b.isPart) ?? osm.buildings.find((b) => b.id === osmId);
  const osm = TileOsm.read(new TileProjection(near), map), at = find(osm);
  if (!at) throw new Error(`The map's data given has no building ${osmId} there.`);
  const corners = at.polygons.flatMap((p) => p[0] ?? []), n = Math.max(1, corners.length);
  const [lon, lat] = osm.projection.lonLat({ x: corners.reduce((s, p) => s + p.x, 0) / n, y: corners.reduce((s, p) => s + p.y, 0) / n });
  const own = tileAt(lat, lon);
  return tileName(own) === tileName(near) ? { osm, building: at } : home(map, osmId, own);
}

/** The name of a model's folder: the building's name and its OSM id, so that no two buildings share one. */
export function folderName(name: string, osmId: string): string {
  const [kind, id] = osmId.split("/");
  return `${slug(name, new Set()).slice(0, 80)}-${kind}-${id}`;
}

/** A building with all that is one with it (`TileOsm.group`), its outline first, in the tile the outline's middle is in: one named by a building that stands in another is that other. */
export function wholeOf(map: FeatureCollection, osmId: string, lon: number, lat: number): { osm: TileOsm; group: OsmBuilding[] } {
  const round = mapAround(map, lat, lon, kept), { osm, building: named } = home(round, osmId, tileAt(lat, lon)), whole = osm.group(named)[0]!;
  const at = whole.id === named.id ? { osm, building: named } : home(round, whole.id, osm.projection.tile);
  return { osm: at.osm, group: at.osm.group(at.building) };
}

/** The work on a building begun, out of the map's data round it; one begun before is gone on with. */
export async function begin(env: Environment, map: FeatureCollection, osmId: string, lon: number, lat: number): Promise<LandmarkEntry> {
  const before = await building(env);
  if (before) {
    await projectPalette(env.files);
    return before;
  }
  const { osm, group } = wholeOf(map, osmId, lon, lat);
  return write(env, map, osm, group, lon, lat, landmarkName(osm, group[0]!, [], group));
}

/** The block of houses a building stands in, wall to wall with it, out of the map's data round it. */
export function blockAt(map: FeatureCollection, osmId: string, lon: number, lat: number, without: readonly string[]): { osm: TileOsm; block: Block } {
  const { osm } = home(mapAround(map, lat, lon, kept), osmId, tileAt(lat, lon));
  return { osm, block: blockOf(osm.buildings, osmId, without) };
}

/** The work on a block begun: one model that stands for all its houses. */
export async function beginBlock(env: Environment, map: FeatureCollection, { osm, block }: { osm: TileOsm; block: Block }, lon: number, lat: number): Promise<LandmarkEntry> {
  const street = osm.nearestStreet(block.whole.centroid);
  // The block is the building, and its houses are parts of it: the map takes all of them away for the model.
  const houses = block.members.filter((b) => b.id !== block.whole.id).map((b) => new OsmBuilding(b.id, b.tags, b.polygons, true));
  return write(env, map, osm, [block.whole, ...houses], lon, lat, street === undefined ? "Block" : `Block ${street}`);
}

async function write(env: Environment, map: FeatureCollection, osm: TileOsm, group: readonly OsmBuilding[], lon: number, lat: number, name: string): Promise<LandmarkEntry> {
  const it = group[0]!, { files } = env, tile = osm.projection.tile, at = `tiles/${tileName(tile)}/`;
  const ring = it.polygons[0]?.[0];
  if (!ring || ring.length < 3) throw new Error(`The map's data has no outline of ${it.id}.`);
  await projectPalette(files);
  const id = folderName(name, it.id);
  const { landmark, footprint } = landmarkOf(id, name, group, osm.projection);
  const photos: ReferenceTask = { building: it.id, name, outline: ring.map((p) => osm.projection.lonLat(p)), members: group.slice(1).map((b) => b.id), top: Math.max(0, ...group.map((b) => b.height ?? 0)) || 20, asked: new Date().toISOString(), done: false };
  await keepMap(files, mapAround(map, lat, lon, kept));
  await writeJSON(files, referencePath(referenceKey(it.id)), photos);
  await writeJSON(files, `${at}landmarks/${id}/footprint.geojson`, footprint);
  await writeJSON(files, `${at}landmarks/${id}/landmark.json`, landmark);
  return (await building(env))!;
}

/** An object's place: its tile, its folder's name there, its longitude and latitude, and how far from it the model may reach, in metres. */
export interface ObjectPlace {
  tile: string;
  slug: string;
  id: string;
  centre: [number, number];
  reach: number;
}

/** Where an object of this name at this place is filed: both are in its name, so another place is another object. */
export function objectAt(name: string, lat: number, lon: number): ObjectPlace {
  const tile = tileAt(lat, lon), at = (v: number, plus: string, minus: string) => `${Math.abs(Math.round(v * 1e5))}${v < 0 ? minus : plus}`;
  const named = `${slug(name, new Set()).slice(0, 80)}-at-${at(lat, "n", "s")}-${at(lon, "e", "w")}`;
  return { tile: tileName(tile), slug: named, id: `${tile.x}-${tile.y}-${named}`, centre: [lon, lat], reach: 250 };
}

/** The plot an object stands on, in metres: how long and wide it is, how tall the object, and the compass bearing its length runs along. */
export interface Plot {
  length: number;
  width: number;
  height: number;
  bearing: number;
}

/** The plot's corners round a place, [longitude, latitude] each, counter-clockwise. */
export function plotCorners([lon, lat]: readonly [number, number], { length, width, bearing }: Plot): [number, number][] {
  const b = (bearing * Math.PI) / 180, k = Math.cos((lat * Math.PI) / 180) * 111_320;
  return ([[-1, -1], [-1, 1], [1, 1], [1, -1]] as const).map(([along, across]) => {
    const u = (along * length) / 2, v = (across * width) / 2;
    // Along the bearing, and to the left of it: clockwise in this order, so turned round after.
    return [lon + (Math.sin(b) * u - Math.cos(b) * v) / k, lat + (Math.cos(b) * u + Math.sin(b) * v) / 110_574] as [number, number];
  }).reverse();
}

const same = (a: Plot, b: Plot) => a.length === b.length && a.width === b.width && a.height === b.height && a.bearing === b.bearing;

/**
 * The work on an object begun, a thing the map's data has no building for, on a plot of the size given. Begun before, it is
 * gone on with, its plot set anew when another is given: `resized` says so, for its photos are then to be set about it again.
 * With `words` it is a thing made up, modelled as the person describes it and from no photo.
 */
export async function beginObject(env: Environment, name: string, place: ObjectPlace, given: Plot | null, words?: string): Promise<{ entry: LandmarkEntry; resized: boolean }> {
  const { files } = env, id = `object/${place.id}`, folder = `tiles/${place.tile}/landmarks/${place.slug}/`, search = referencePath(referenceKey(id));
  const [lon, lat] = place.centre;
  await projectPalette(files);
  const before = await readJSON<LandmarkJSON & { plot: Plot }>(files, `${folder}landmark.json`), plot = given ?? before?.plot;
  if (!plot) throw new Error("Say how large the object is, in metres: --size LENGTHxWIDTHxHEIGHT, as 12x12x20. A long one's length runs along --bearing, degrees clockwise from north.");
  if (Math.hypot(plot.length, plot.width) / 2 > place.reach) throw new Error(`An object may reach ${place.reach} m from its place, and one of ${plot.length} by ${plot.width} m reaches farther: check --size, it is in metres.`);
  const resized = !!before && !same(before.plot, plot);
  const described = words ?? before?.object?.described, object = { reach: place.reach, ...(described ? { described } : {}) };
  if (words) {
    await writeJSON(files, `${folder}photos.json`, { photos: [], detail: "close" } satisfies PhotosFile);
    await writeJSON(files, `${folder}credits.json`, { model: modelLicense, written: new Date().toISOString(), photos: [] });
  }
  if (before && !resized) {
    await writeJSON(files, `${folder}landmark.json`, { ...before, object });
    return { entry: (await building(env))!, resized };
  }
  const outline = plotCorners(place.centre, plot), tags = { name };
  const landmark: LandmarkJSON & { plot: Plot } = {
    id: place.slug, name, tile: place.tile, created: before?.created ?? new Date().toISOString(), centre: place.centre, attribution: "", plot,
    object,
    buildings: [{ osm: id, part: false, tags, min_height_m: 0, height_m: plot.height, outline: [[[...outline, outline[0]!]]], monument: true }],
  };
  const task: ReferenceTask = {
    asked: new Date().toISOString(), done: false, ...(await readJSON<ReferenceTask>(files, search) ?? {}),
    building: id, name, object: { name, lat, lon }, outline, top: plot.height,
  };
  await writeJSON(files, search, task);
  await writeJSON(files, `${folder}landmark.json`, landmark);
  return { entry: (await building(env))!, resized };
}

/** The photos imported set about the building, with the frames their review gave them, and whom each is owed to. Answers how many. */
export async function usePhotos(env: Environment, entry: LandmarkEntry): Promise<number> {
  const { files } = env, at = entry.folder;
  const source = new LandmarkSource(await readJSON<unknown>(files, `${at}landmark.json`));
  if (source.object?.described) throw new Error("This object is modelled as the person described it, from no photo: go on with get_task.");
  const osmId = source.buildings.find((b) => !b.part)?.osm ?? source.buildings[0]!.osm;
  const search = await readJSON<ReferenceTask>(files, referencePath(referenceKey(osmId)));
  if (!search?.done) throw new Error("finish_references first: photos of every side imported and every frame looked at.");
  // A photo of a side no other shows comes before a further one of the same side.
  const shows = new Map(Object.entries(search.imported ?? {}).map(([name, id]) => [id, search.shows?.[name] ?? []]));
  const all = (await env.photos.all()).filter((p) => shows.has(p.pose.id)), seen = new Set<string>();
  const first = all.filter((p) => shows.get(p.pose.id)!.filter((side) => !seen.has(side) && seen.add(side)).length > 0);
  const chosen = [...first, ...all.filter((p) => !first.includes(p))].slice(0, photosMost);
  if (chosen.length === 0) throw new Error("No photo is imported: a building is modelled from photos, so import_photos some, or stop and say that none was found.");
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
