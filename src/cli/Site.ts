// The site as the generator knows it: whose models the map has, the map's data
// of a tile, and the finished model sent to the public map.

import { modelFile, modelZooms } from "../archive/ModelZooms.ts";
import { pieceFiles } from "../archive/Pieces.ts";
import type { LandmarkEntry } from "../landmarks/LandmarkFolders.ts";
import { tileName, type TileKey } from "../map/TileGrid.ts";
import type { FeatureCollection } from "../osm/TileOsm.ts";
import type { Files } from "../project/Files.ts";
import type { FoundReferences, SavedFound } from "../tools/FoundStore.ts";
import { decided, savedKey } from "../tools/FoundStore.ts";
import { readJSON, writeJSON } from "../project/Files.ts";
import { generatorApi } from "./Host.ts";

async function said(r: Response): Promise<string> {
  const body = await r.text().catch(() => "");
  try {
    const { error } = JSON.parse(body) as { error?: unknown };
    if (typeof error === "string") return error;
  } catch {
    // Not JSON: its status says enough.
  }
  return `the site answered ${r.status}`;
}

/** Whose models the map has of these buildings: "yours", which this key may replace, or another's; one with none is left out. */
export async function modelled(buildings: readonly string[]): Promise<Record<string, "yours" | "other">> {
  const out: Record<string, "yours" | "other"> = {};
  // The site takes a hundred at once.
  for (let i = 0; i < buildings.length; i += 100) {
    const r = await fetch(`${generatorApi}modelled?osm=${buildings.slice(i, i + 100).join(",")}`);
    if (!r.ok) throw new Error(await said(r));
    Object.assign(out, await r.json());
  }
  return out;
}

export async function tileCut(tile: TileKey): Promise<FeatureCollection | null> {
  const r = await fetch(`${generatorApi}osm/tiles/${tileName(tile)}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Reading the map's data of ${tileName(tile)}: ${await said(r)}`);
  return (await r.json()) as FeatureCollection;
}

/** The palette of a place: the site keeps every colour, this generator none. */
export async function paletteAt(lat: number, lon: number): Promise<unknown> {
  const r = await fetch(`${generatorApi}palette?at=${lat.toFixed(5)},${lon.toFixed(5)}`);
  if (!r.ok) throw new Error(`Reading the palette of the place: ${await said(r)}`);
  return r.json();
}

/** The files a model is sent with: its documents, a mesh for each zoom, and the pieces the map is put together from. */
export const modelFiles: readonly string[] = [
  "recipe.json", "generated.json", "materials.json", "signs.json", "credits.json",
  ...modelZooms.map(modelFile),
  ...modelZooms.filter((z) => z !== 16).map((z) => modelFile(z).replace(/glb$/, "materials.json")),
  ...Object.values(pieceFiles),
];

/** An object as the site files it: its tile, its folder's name there, its place, and how far from it the model may reach. */
export interface ObjectPlace {
  tile: string;
  slug: string;
  id: string;
  /** Longitude and latitude. */
  centre: [number, number];
  reach: number;
  /** The map has it already, by this person. */
  yours?: boolean;
}

/** Where the site files an object of this name at this place. Refused when someone else has made it. */
export async function objectAt(name: string, lat: number, lon: number): Promise<ObjectPlace> {
  const r = await fetch(`${generatorApi}object?${new URLSearchParams({ name, at: `${lat.toFixed(6)},${lon.toFixed(6)}` })}`);
  if (!r.ok) throw new Error(await said(r));
  const got = (await r.json()) as ObjectPlace, m = /^15\/(\d+)\/(\d+)$/.exec(got.tile);
  // They name files here, and the model in its pieces.
  if (!m || !/^[a-z0-9-]+$/.test(got.slug) || got.id !== `${m[1]}-${m[2]}-${got.slug}`) throw new Error("The site names this object in a way this generator does not know: download the generator anew.");
  return got;
}

/** The files an object is sent with: it is shown from zoom 14 on, so it has none of zoom 13. */
export const objectFiles: readonly string[] = modelFiles.filter((name) => !name.includes("z13"));

/** What a model stands for on the map: a building by its OSM id, or an object by its name and place. */
export type Sent = { building: string } | { object: string; at: string };

/** A request the site turned down: its status, its answer, and how long it asked to wait, in milliseconds. */
export class Refused extends Error {
  constructor(message: string, readonly status: number, readonly body: Record<string, unknown>, readonly wait: number) {
    super(message);
  }
}

export async function refusal(r: Response): Promise<Refused> {
  const body = await r.clone().json().catch(() => null) as unknown, wait = Number(r.headers.get("Retry-After"));
  return new Refused(await said(r), r.status, body && typeof body === "object" ? (body as Record<string, unknown>) : {}, wait > 0 ? Math.min(wait, 300) * 1000 : 0);
}

/** A model sent to the public map in one request, alone or as one of a batch. Answers the page of the map that shows it. */
export async function sendModel(files: Files, folder: string, tile: string, of: Sent, batch?: string, also: readonly string[] = []): Promise<string> {
  const form = new FormData();
  for (const [name, value] of Object.entries(of)) form.set(name, value as string);
  for (const osm of also) form.append("with", osm);
  form.set("tile", tile);
  if (batch !== undefined) form.set("batch", batch);
  for (const name of "object" in of ? objectFiles : modelFiles) {
    const bytes = await files.read(folder + name);
    if (!bytes) throw new Error(`The model has no ${name}: call finish until it accepts the model.`);
    form.set(name, new Blob([bytes as Uint8Array<ArrayBuffer>]), name);
  }
  const r = await fetch(`${generatorApi}models`, { method: "POST", body: form, signal: AbortSignal.timeout(300_000) });
  if (!r.ok) throw await refusal(r);
  return ((await r.json()) as { map: string }).map;
}

export const upload = (files: Files, entry: LandmarkEntry, of: Sent): Promise<string> => sendModel(files, entry.folder, tileName(entry.tile), of);

/** What was decided of the photos found, kept in the building's folder. */
export function foundOnDisk(files: Files): FoundReferences {
  const path = "references/lists/decided.json", load = async () => (await readJSON<SavedFound[]>(files, path)) ?? [];
  return {
    load,
    async save(saves) {
      const byKey = new Map((await load()).map((r) => [savedKey(r.source, r.id), r]));
      for (const s of saves) byKey.set(savedKey(s.source, s.id), decided(byKey.get(savedKey(s.source, s.id)), s));
      await writeJSON(files, path, [...byKey.values()]);
    },
  };
}
