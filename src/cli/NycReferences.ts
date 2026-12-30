// Read-only survey notes, kept separate from the publishable project. A
// nearby address or the house across the street must never supply its tags.
import { projectHouses, validName, type Project } from "../architecture/Project.ts";
import { tileAt, tileName } from "../map/TileGrid.ts";
import { TileOsm, type FeatureCollection } from "../osm/TileOsm.ts";
import { TileProjection } from "../osm/TileProjection.ts";
import { archiveAddress } from "../photos/Subject.ts";
import { readJSON, writeJSON, type Files } from "../project/Files.ts";
import type { ArchivePhoto } from "../tools/sources/ArchiveSearch.ts";
import { tileCut } from "./Site.ts";

const fields = new Set(["addr:housenumber", "addr:street", "addr:postcode", "name", "building", "building:levels",
  "building:colour", "building:material", "building:architecture", "building:flats", "building:use", "height",
  "nycdoitt:bin", "nycdoitt:bl", "roof:shape", "roof:levels", "roof:colour", "start_date", "shop", "amenity"]);

export async function nycReferences(files: Files, args: Record<string, unknown>) {
  const { name, refresh = false } = args;
  if (!validName(name) || typeof refresh !== "boolean" || Object.keys(args).some((k) => k !== "name" && k !== "refresh"))
    throw new Error("nyc_references needs a surveyed block name and optional boolean refresh.");
  const project = await readJSON<Project>(files, name + ".project.json");
  if (project?.name !== name || !project.sites) throw new Error("Use nyc_block to survey these lots first.");
  projectHouses(project);
  const sites = Object.entries(project.sites);
  const tiles = new Map(sites.map(([, site]) => {
    const tile = tileAt(...site.at);
    return [tileName(tile), tile];
  }));
  const tags = new Map<string, Record<string, string>>();
  for (const [key, tile] of tiles) {
    const file = "survey/osm-" + key.replaceAll("/", "-") + ".json";
    const cache = refresh ? null : await readJSON<{ time: number; data: FeatureCollection }>(files, file);
    const fresh = cache && cache.time > Date.now() - 3600_000;
    const data = fresh ? cache.data : await tileCut(tile);
    if (!data) continue;
    if (!fresh) await writeJSON(files, file, { time: Date.now(), data });
    for (const b of TileOsm.read(new TileProjection(tile), data).buildings)
      tags.set(b.id, Object.fromEntries(Object.entries(b.tags).filter(([k]) => fields.has(k))));
  }
  const path = name + ".references.json";
  type Notes = Record<string, { osm: string; tags: Record<string, string> | null; archive: ArchivePhoto[] | null }>;
  const saved = refresh ? null : await readJSON<Notes>(files, path);
  const notes: Notes = {};
  for (const [id, { osm }] of sites) {
    const old = saved?.[id];
    let archive = old?.osm === osm ? old.archive : null;
    if (!archive) {
      const response = await fetch(archiveAddress(osm), { signal: AbortSignal.timeout(15_000) }).catch(() => null);
      if (response?.ok) {
        const data = await response.json().catch(() => null) as { photos?: ArchivePhoto[] } | null;
        if (Array.isArray(data?.photos)) archive = data.photos;
      } else if (response && [401, 403, 429].includes(response.status)) throw new Error("Photo archive HTTP " + response.status);
    }
    const t = tags.get(osm);
    notes[id] = { osm, tags: t ?? null, archive };
    console.log(id, [t?.["addr:housenumber"], t?.["addr:street"]].filter(Boolean).join(" ") || "(no address)",
      "levels", t?.["building:levels"] ?? "?", "archive", archive?.length ?? "unavailable");
  }
  await writeJSON(files, path, notes);
  console.log("Local references: " + path + ". © OpenStreetMap contributors. Check the actual frontage before editing the recipe.");
  return notes;
}
