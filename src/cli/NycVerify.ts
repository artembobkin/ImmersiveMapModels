// Inspect the same building tiles as the public map. Comparing the entire
// MVT byte-for-byte would flag normal changes to neighbouring buildings.
import { createHash } from "node:crypto";
import Pbf from "pbf";
import { modelIDs, readPiece } from "../archive/PieceTile.ts";
import { publication } from "../architecture/Publication.ts";
import { validName, type Project } from "../architecture/Project.ts";
import { tileAt } from "../map/TileGrid.ts";
import { TileProjection } from "../osm/TileProjection.ts";
import { readJSON, type Files } from "../project/Files.ts";
import { fromMap } from "./NycSurvey.ts";
import type { Receipt } from "./NycPublish.ts";

const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const template = "https://tiles.immersivemap.dev/buildings/2/{z}/{x}/{y}.mvt";

function fingerprints(tile: Uint8Array, name: string, path: string) {
  const streams = new Map<number, Uint8Array>();
  new Pbf(tile).readFields((tag, _, reader) => {
    if (tag === 16 || tag === 17) {
      if (streams.has(tag)) throw new Error("Duplicate model field in " + path);
      streams.set(tag, reader.readBytes());
    }
  }, null);
  const painted = streams.get(16), data = streams.get(17);
  if (!painted || !data) throw new Error("The map has no model streams in " + path);
  const piece = readPiece(painted);
  if (path !== "buildings/2/" + piece.zoom + "/" + piece.x + "/" + piece.y + ".mvt")
    throw new Error("Unexpected tile address in " + path);
  const result = new Map<string, { model: string; details: string[] }>();
  modelIDs(piece).forEach((id, i) => {
    if (!id.startsWith("nyc/" + name + "/")) return;
    if (result.has(id)) throw new Error("Duplicate map model " + id);
    result.set(id, { model: sha(piece.models[i]!), details: [] });
  });

  // An ordinary landmark can share field 16. Read the independent owner
  // table in IMSI. Rebasing forms or sorting runs must not change a match.
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.length);
  const u = (start: number) => bytes.readUInt32LE(start);
  const invalid = () => new Error("Invalid instance stream in " + path);
  if (bytes.length < 32 || bytes.toString("ascii", 0, 4) !== "IMSI" || u(4) !== 1 || u(28) !== 0) throw invalid();
  const count = u(8), runs = u(12), vertices = u(16), indices = u(20), copies = u(24);
  if (count > (bytes.length - 32) / 8 || runs > copies || copies > count * 288) throw invalid();
  let offset = 32;
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const length = u(offset);
    if (!length || length > 102 || offset + 4 + length > bytes.length) throw invalid();
    names.push(bytes.toString("utf8", offset + 4, offset + 4 + length));
    offset += 4 + ((length + 3) & ~3);
  }
  const vertexBase = offset + runs * 16, indexBase = vertexBase + 24 * vertices;
  let at = indexBase + 4 * indices;
  if (at + 64 * copies !== bytes.length || new Set(names).size !== count) throw invalid();
  const forms = new Map<number, { length: number; hash: string }>();
  let nextIndex = 0, nextVertex = 0;
  for (let i = 0; i < runs; i++, offset += 16) {
    const id = names[u(offset)], start = u(offset + 4), n = u(offset + 8), instances = u(offset + 12);
    if (!id || !n || n % 3 || start + n > indices || !instances || at + 64 * instances > bytes.length) throw invalid();
    let form = forms.get(start);
    if (!form) {
      if (start !== nextIndex || n > 1536 * 3) throw invalid();
      nextIndex += n;
      const local = Buffer.alloc(n * 4), base = nextVertex;
      for (let k = 0; k < n; k++) {
        const index = u(indexBase + 4 * (start + k));
        if (index < base || index >= vertices) throw invalid();
        local.writeUInt32LE(index - base, k * 4);
        nextVertex = Math.max(nextVertex, index + 1);
      }
      const shape = bytes.subarray(vertexBase + 24 * base, vertexBase + 24 * nextVertex);
      form = { length: n, hash: sha(shape) + sha(local) };
      forms.set(start, form);
    }
    if (n !== form.length) throw invalid();
    const owner = result.get(id);
    for (let k = 0; k < instances; k++, at += 64)
      if (owner) owner.details.push(form.hash + sha(bytes.subarray(at, at + 64)));
  }
  if (at !== bytes.length || nextIndex !== indices || nextVertex !== vertices) throw invalid();
  return result;
}

// A reviewed subset can be on the edge of the original search circle.
// Fit the actual lots and use the map camera's sign for the frontage,
// as in the Swift preview. Project the target down to the ground plane.
export function blockView(project: Project, houses: Awaited<ReturnType<typeof publication>>["houses"]) {
  const grid = new TileProjection(tileAt(...project.at)), rad = Math.PI / 180;
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity, height = 0;
  let facing = houses[0]!;
  for (const h of houses) {
    const p = grid.metres(h.latitude, h.longitude), c = Math.cos(h.bearing * rad), s = Math.sin(h.bearing * rad);
    for (const u of [-h.width / 2, h.width / 2]) for (const v of [0, h.depth]) {
      const x = p.x + c * u + s * v, y = p.y - s * u + c * v;
      west = Math.min(west, x); east = Math.max(east, x);
      south = Math.min(south, y); north = Math.max(north, y);
    }
    height = Math.max(height, h.height);
    if (Math.cos((h.bearing - project.bearing) * rad) > Math.cos((facing.bearing - project.bearing) * rad)) facing = h;
  }
  const bearing = (720 - facing.bearing) % 360, pitch = 55, reach = height * 0.365 * Math.tan(pitch * rad);
  const [lon, lat] = grid.lonLat({ x: (west + east) / 2 - Math.sin(bearing * rad) * reach,
    y: (north + south) / 2 + Math.cos(bearing * rad) * reach });
  const span = Math.max(42, 2.5 * height, 1.2 * Math.hypot(east - west, north - south));
  const zoom = Math.log2(grid.size * 2 ** grid.z / span);
  return "/map/?lon=" + lon.toFixed(7) + "&lat=" + lat.toFixed(7) + "&zoom=" + zoom.toFixed(2) +
    "&bearing=" + bearing.toFixed(2) + "&pitch=" + pitch;
}

export async function verifyBlock(files: Files, site: string, args: Record<string, unknown>) {
  const { name } = args;
  if (!validName(name) || Object.keys(args).length !== 1) throw new Error("Give just the surveyed block name.");
  const receipt = await readJSON<Receipt>(files, name + ".map.receipt.json");
  const project = await readJSON<Project>(files, name + ".project.json");
  if (!receipt || receipt.site !== site || receipt.target !== "map" || receipt.template !== template ||
      receipt.name !== name || !project?.sites || project.name !== name)
    throw new Error("Need the local survey and its public map receipt for " + name + ".");
  const { bytes, houses, tiles } = await publication(project);
  // The receipt of a block published before IMNY identified the project.
  if (sha(bytes) !== receipt.revision && sha(JSON.stringify(project)) !== receipt.revision)
    throw new Error("The local build differs from the published revision of " + name + ".");
  let checked = 0;
  for (const { path, data } of tiles) {
    const actual = fingerprints(await fromMap(path), name, path);
    const expected = fingerprints(data, name, path);
    for (const [id, model] of expected) {
      const found = actual.get(id);
      if (!found) throw new Error(id + " is absent from " + path + ". Check map priority and cache freshness.");
      if (found.model !== model.model || !model.details.length || found.details.sort().join() !== model.details.sort().join())
        throw new Error("The public geometry of " + id + " differs in " + path + ".");
      checked++;
    }
    if (actual.size !== expected.size) throw new Error("Unexpected buildings of " + name + " in " + path);
  }
  console.log(name + ": verified " + houses.length + (houses.length === 1 ? " house in " : " houses in ") + tiles.length + " public tiles (" + checked + " model comparisons).\n" +
    site + blockView(project, houses));
}
