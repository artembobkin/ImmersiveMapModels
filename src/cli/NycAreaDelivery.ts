import { gunzipSync } from "node:zlib";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";
import { modelIDs, readPiece } from "../archive/PieceTile.ts";
import { validName } from "../architecture/Project.ts";
import { digest, keyOf, unpack } from "../architecture/area/Package.ts";
import { readJSON, type Files } from "../project/Files.ts";
import { generatorApi } from "./Host.ts";
import { fromMap } from "./NycSurvey.ts";
import { district } from "./NycAreaSurvey.ts";
import type { Receipt } from "./NycPublish.ts";
import type { SavedArea } from "./NycArea.ts";

const template = "https://tiles.immersivemap.dev/buildings/2/{z}/{x}/{y}.mvt";
const sha = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
export const keyForArea = (name: string, packets: string[]) => digest(JSON.stringify({ name, packets }));

function modelsIn(bytes: Uint8Array, key: string) {
  let models: Uint8Array | undefined;
  new Pbf(bytes).readFields((field, _, r) => {
    if (field !== 16) return;
    if (models) throw new Error("Duplicate compact model stream in " + key);
    models = r.readBytes();
  }, null);
  if (!models) throw new Error("No model stream in " + key);
  const piece = readPiece(models);
  if (key !== keyOf(piece)) throw new Error("Misplaced models in " + key);
  return piece;
}

const tileKey = (path: string) => {
  if (!/^buildings\/2\/1[3-7]\/\d{1,6}\/\d{1,6}\.mvt$/.test(path)) throw new Error("Unexpected tile path.");
  return path.slice(12, -4);
};

async function packetBytes(files: Files, dir: string, p: SavedArea["packets"][number]) {
  if (!sha(p.sha)) throw new Error("Invalid packet name.");
  const bytes = await files.read(dir + "packets/" + p.sha + ".imna.gz");
  if (!bytes || bytes.length !== p.bytes) throw new Error("Rebuild with nyc_area. A packet is missing or changed.");
  const raw = gunzipSync(bytes, { maxOutputLength: 16 * 1024 * 1024 });
  if (digest(raw) !== p.sha) throw new Error("A packet changed after preparation.");
  return { bytes, raw };
}

/** Verify the whole reviewed export, including every replacement and every
 * zoom. A local edit, an interrupted rebuild or a missing slice stops here. */
export async function inspectArea(files: Files, name: string) {
  const dir = district(name), folder = dir + "preview.tiles/";
  const manifest = await readJSON<SavedArea>(files, folder + "manifest.json");
  const survey = await files.read(dir + "survey.json");
  if (!manifest || manifest.version !== 1 || manifest.name !== name || !manifest.complete || !manifest.ids.length ||
    !survey || digest(survey) !== manifest.survey) throw new Error("Survey and build the complete area before publication.");
  const firstZoom = manifest.firstZoom ?? 13;
  if (firstZoom !== 13 && firstZoom !== 15) throw new Error("Invalid district zoom range.");
  const countLevels = 18 - firstZoom;
  const packets = manifest.packets.map(p => p.sha);
  if (!packets.length || new Set(packets).size !== packets.length) throw new Error("Missing or repeated packets.");
  const expected = new Map<string, Map<string, string>>();
  const unique = new Map(manifest.ids.map(id => [id, 0]));
  if (unique.size !== manifest.ids.length) throw new Error("Repeated building in area.");
  for (const p of manifest.packets) {
    const { raw } = await packetBytes(files, dir, p);
    const cells = unpack(name, raw, firstZoom);
    let count = 0;
    for (const [key, piece] of cells) {
      if (piece.zoom < firstZoom || piece.zoom > 17) throw new Error("Invalid area zoom.");
      let group = expected.get(key);
      if (!group) expected.set(key, group = new Map());
      for (const [i, id] of modelIDs(piece).entries()) {
        const seen = unique.get(id), flag = 1 << (piece.zoom - firstZoom);
        if (seen === undefined || (seen & flag) || !id.startsWith("area/" + name + "/")) throw new Error("Unexpected building " + id);
        unique.set(id, seen | flag);
        group.set(id, digest(piece.models[i]!));
        count++;
      }
    }
    if (count !== p.models * countLevels) throw new Error("Incomplete building pyramid.");
  }
  if ([...unique.values()].some(n => n !== (1 << countLevels) - 1)) throw new Error("Missing building zoom.");
  for (const tile of manifest.tiles) {
    const key = tileKey(tile.path), wanted = expected.get(key), data = await files.read(folder + tile.path);
    if (!data || !wanted || digest(data) !== tile.sha || data.length !== tile.bytes) throw new Error("Changed preview tile " + key);
    const piece = modelsIn(data, key);
    for (const [i, id] of modelIDs(piece).entries()) {
      if (wanted.get(id) !== digest(piece.models[i]!)) throw new Error("Review and rebuild " + key);
      wanted.delete(id);
    }
    if (wanted.size) throw new Error("Missing models in preview " + key);
    expected.delete(key);
  }
  if (expected.size) throw new Error("Packets contain unreviewed cells.");
  return { dir, manifest, packets, revision: keyForArea(name, packets) };
}

export async function publishArea(files: Files, site: string, args: Record<string, unknown>, remove: boolean) {
  const { name, target = "map", check = false } = args;
  if (!validName(name) || target !== "map" || typeof check !== "boolean" || (remove && args.check !== undefined) ||
      Object.keys(args).some(k => !["name", "check", "target"].includes(k))) throw new Error("Give an area name. Use check:true for offline checks.");
  const folder = district(name), receipt = folder + "map.receipt.json";
  const prior = await readJSON<Receipt>(files, receipt);
  if (prior && !check && (prior.target !== target || prior.name !== name || prior.site !== site || !sha(prior.revision)))
    throw new Error("Unexpected area receipt.");
  async function send(body: string | Uint8Array<ArrayBuffer>, method = "POST") {
    const type = typeof body === "string" ? "application/json" : "application/vnd.immersivemap.imna+gzip";
    const r = await fetch(generatorApi + "nyc/area", { method, body, headers: { "Content-Type": type }, signal: AbortSignal.timeout(180_000) });
    const response = await r.json().catch(() => null) as (Receipt & { error?: string; staged?: boolean; removed?: boolean; models?: number }) | null;
    if (!r.ok || !response || response.name !== name) throw new Error(response?.error ?? "Unexpected district response (HTTP " + r.status + ").");
    return response;
  }
  if (remove) {
    if (!prior) throw new Error("Missing area receipt.");
    const response = await send(JSON.stringify({ name, target, revision: prior.revision }), "DELETE");
    if (!response.removed || response.target !== target) throw new Error("The site did not confirm removal.");
    await files.remove(receipt);
    console.log("Removed " + name + " from the public map. Local files remain.");
    return;
  }
  const { dir, manifest, packets, revision } = await inspectArea(files, name);
  const buildings = manifest.ids.length, tiles = manifest.tiles.length;
  if (check) {
    console.log("Offline check passed for " + buildings + " models, " + tiles + " cells, " + packets.length + " packets. Nothing sent.");
    return;
  }
  const record = dir + "staged.json";
  const log = await readJSON<{ site: string; revision: string; staged: string[] }>(files, record);
  const staged = new Set(log?.site === site && log.revision === revision ? log.staged : []);
  for (const p of manifest.packets) {
    if (staged.has(p.sha)) continue;
    const { bytes } = await packetBytes(files, dir, p);
    const result = await send(new Uint8Array(bytes));
    if (!result.staged || result.revision !== p.sha || result.models !== p.models) throw new Error("The staged models do not match this district.");
    staged.add(p.sha);
    await files.write(record, JSON.stringify({ site, revision, staged: [...staged] }));
    console.log("Checked and stored " + staged.size + "/" + packets.length + " packets.");
  }
  const result = await send(JSON.stringify({ name, target, revision: prior?.revision, packets }));
  if (result.target !== target || result.revision !== revision || result.tiles !== tiles || result.buildings !== buildings || result.template !== template)
    throw new Error("The area receipt differs from this build.");
  await files.write(receipt, JSON.stringify({ name, site, target, revision, buildings, tiles, template } satisfies Receipt));
  await files.remove(record);
  console.log("Published " + name + " with " + buildings + " models in " + tiles + " tiles. Verify with nyc_area_verify.");
}

/** Compare the public tile's finished bytes per owner. Also check every
 * visible copy of an OSM footprint, including copies at a tile boundary. */
export async function verifyArea(files: Files, site: string, args: Record<string, unknown>, read = fromMap) {
  const { name } = args;
  if (!validName(name) || Object.keys(args).length !== 1) throw new Error("Give the area name.");
  const { dir, revision, manifest } = await inspectArea(files, name);
  const receipt = await readJSON<Receipt>(files, dir + "map.receipt.json");
  if (!receipt || receipt.name !== name || receipt.target !== "map" || receipt.site !== site || receipt.revision !== revision ||
      receipt.tiles !== manifest.tiles.length || receipt.buildings !== manifest.ids.length || receipt.template !== template)
    throw new Error("Missing publication receipt for this build.");
  const sites = await readJSON<{ id: string; osm: string[] }[]>(files, dir + "buildings.json");
  if (!sites) throw new Error("No surveyed buildings.");
  const marks = new Map<number, string>();
  for (const { id, osm } of sites) for (const ref of osm) {
    const [kind, value] = ref.split("/");
    marks.set((kind === "way" ? 2 : 3) * 2 ** 44 + Number(value), id);
  }
  if (marks.size !== manifest.sources) throw new Error("The replacement list changed.");
  const pending = manifest.tiles.slice(), checked = new Map<number, Set<number>>();
  let verified = 0, models = 0;
  const errors: string[] = [];
  async function check() {
    while (pending.length) {
      const { path } = pending.shift()!, key = tileKey(path);
      try {
        const actual = await read(path), piece = modelsIn(actual, key);
        const local = modelsIn((await files.read(dir + "preview.tiles/" + path))!, key);
        const wanted = new Map(modelIDs(local).map((id, i) => [id, local.models[i]!]));
        for (const [i, id] of modelIDs(piece).entries()) {
          if (!id.startsWith("area/" + name + "/")) continue;
          const expected = wanted.get(id);
          if (!expected || digest(piece.models[i]!) !== digest(expected)) throw new Error("Changed model " + id);
          wanted.delete(id);
          models++;
        }
        if (wanted.size) throw new Error(wanted.size + " missing owners.");
        const layer = new VectorTile(new Pbf(actual)).layers.buildings;
        if (!checked.has(piece.zoom)) checked.set(piece.zoom, new Set());
        if (layer) for (let i = 0; i < layer.length; i++) {
          const feature = layer.feature(i), id = feature.id;
          if (!id || !marks.has(id)) continue;
          if (feature.properties.model !== marks.get(id)) throw new Error("Missing map mark for " + marks.get(id));
          checked.get(piece.zoom)!.add(id);
        }
        verified++;
        if (verified % 50 === 0) console.log("Verified " + verified + "/" + manifest.tiles.length + " published cells.");
      } catch (e) { errors.push(key + " " + (e instanceof Error ? e.message : String(e))); }
    }
  }
  await Promise.all([check(), check(), check()]);
  if (errors.length) throw new Error(errors.length + " public cells differ: " + errors.slice(0, 8).join(", "));
  for (const z of [15, 16, 17]) if (checked.get(z)?.size !== marks.size) throw new Error("Incomplete replacement coverage at zoom " + z + ".");
  const counts = Object.fromEntries([...checked].sort(([a], [b]) => a - b).map(([z, ids]) => [z, ids.size]));
  const report = { revision, buildings: sites.length, sources: marks.size, models, verified, counts };
  await files.write(dir + "verified.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  const [lat, lon] = manifest.at;
  console.log(site + "/map/?lon=" + lon.toFixed(7) + "&lat=" + lat.toFixed(7) + "&zoom=15.5&bearing=0&pitch=55");
}
