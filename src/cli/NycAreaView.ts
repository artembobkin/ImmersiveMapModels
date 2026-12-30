// Inspect the actual compact export in the same offline renderer as the
// street studies. It draws the two sides without asking for a map client.
import Pbf from "pbf";
import { extent, modelCounts, modelGeometry, modelIDs, readPiece, type PieceContents } from "../archive/PieceTile.ts";
import { isPlace, validName, type Place } from "../architecture/Project.ts";
import { camera } from "../architecture/Preview.ts";
import { tileOf } from "../map/TileGrid.ts";
import { readJSON } from "../project/Files.ts";
import type { V3 } from "../render/Camera.ts";
import { wallSteps } from "../render/DrawnWalls.ts";
import { signAddress } from "../render/Rooms.ts";
import { SoftwareRenderer } from "../render/SoftwareRenderer.ts";
import type { Imaging } from "../imaging/Images.ts";
import type { DiskFiles } from "./Disk.ts";
import type { SavedArea } from "./NycArea.ts";
import { district } from "./NycAreaSurvey.ts";

function attributes(m: Uint8Array) {
  const v = new DataView(m.buffer, m.byteOffset, m.byteLength), n = v.getUint32(48, true);
  const flags = v.getUint16(58, true), table = 64 + v.getUint16(56, true) + 12 * v.getUint32(60, true);
  const columns = table + 3 * (flags & 0x3fff);
  const deltas = (k: number, twice = false) => {
    const values = new Uint16Array(n);
    for (let i = 0, x = 0; i < n; i++) {
      const index = columns + k * n + i;
      const word = m[index]! | (twice ? m[index + n]! << 8 : 0);
      x = (x + ((word >> 1) ^ -(word & 1))) & (twice ? 65535 : 255);
      values[i] = x;
    }
    return values;
  };
  const palette = deltas(8), shade = deltas(9), light = deltas(10);
  const panes = flags & 0x8000 ? [deltas(11, true), deltas(13, true), deltas(15), deltas(16), deltas(17), deltas(18)] : [];
  const rgb = (i: number, k: number) => Math.round(m[table + palette[i]! * 3 + k]! * shade[i]! / 255) / 255;
  return { light, panes, rgb };
}

export function viewMesh(at: Place, items: { piece: PieceContents; index: number }[]) {
  const size = items.reduce((n, q) => n + modelCounts(q.piece.models[q.index]!).triangles * 9, 0);
  if (!size || size > 9_000_000) throw new Error("Choose a closer area view with buildings.");
  const positions = new Float32Array(size), colours = new Float32Array(size), normals = new Float32Array(size);
  const lights = new Float32Array(size), windows = new Uint32Array(size / 3);
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  const phi = at[0] * Math.PI / 180;
  let offset = 0;
  for (const { piece, index } of items) {
    const { positions: xyz, triangles } = modelGeometry(piece, index);
    const { panes, rgb, light } = attributes(piece.models[index]!);
    const side = 2 ** piece.zoom, scale = 40075016.686 * Math.cos(phi) / side / extent;
    // The compact tile starts in the southwest with Y north. The viewer
    // looks down on X east and Z south, centred on the requested point.
    const east = (piece.x - (at[1] + 180) / 360 * side) * extent;
    const south = (piece.y + 1 - (1 - Math.asinh(Math.tan(phi)) / Math.PI) * 0.5 * side) * extent;
    for (const i of triangles) {
      const p = [(xyz[3 * i]! + east) * scale, xyz[3 * i + 2]! * scale, (south - xyz[3 * i + 1]!) * scale];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k]!, p[k]!);
        hi[k] = Math.max(hi[k]!, p[k]!);
        positions[offset + k] = p[k]!;
        colours[offset + k] = rgb(i, k);
      }
      if (panes.length) {
        lights[offset] = panes[0]![i]! / wallSteps;
        lights[offset + 1] = panes[1]![i]! / wallSteps;
        windows[offset / 3] = panes[2]![i]! | panes[3]![i]! << 8 | panes[4]![i]! << 16 | panes[5]![i]! << 24;
      }
      // Drawn walls take the palette of lamps directly. For plain faces
      // the renderer reserves zero for unlit and -1 for luminous signs.
      const code = light[i]!;
      lights[offset + 2] = windows[offset / 3] ? (code === 255 ? -1 : code) : (code === 255 ? 0 : signAddress - 1 - code);
      offset += 3;
    }
  }
  for (let i = 0; i < size; i += 9) {
    const d = (k: number) => positions[i + k]! - positions[i + k % 3]!;
    const a = d(4) * d(8) - d(5) * d(7), b = d(5) * d(6) - d(3) * d(8), c = d(3) * d(7) - d(4) * d(6);
    const length = Math.hypot(a, b, c) || 1;
    for (let j = 0; j < 9; j += 3) normals.set([a / length, b / length, c / length], i + j);
  }
  return { positions, colours, normals, lights, windows, lo, hi };
}

export async function areaView(files: DiskFiles, args: Record<string, unknown>, imaging: Imaging) {
  const { name, osm, yaw = -27, pitch = 34, size = 1200, zoom = 17, radius = osm ? 0 : 90, darkness = 0 } = args;
  if (!validName(name) || typeof yaw !== "number" || Math.abs(yaw) > 360 || typeof pitch !== "number" || pitch < 0 || pitch > 90 ||
      typeof size !== "number" || !Number.isInteger(size) || size < 320 || size > 2048 ||
      typeof radius !== "number" || radius < 0 || radius > 500 || typeof zoom !== "number" || ![13, 14, 15, 16, 17].includes(zoom) ||
      typeof darkness !== "number" || darkness < 0 || darkness > 1 || (osm !== undefined && typeof osm !== "string") ||
      Object.keys(args).some(k => !["name", "at", "osm", "yaw", "pitch", "size", "zoom", "radius", "darkness"].includes(k)))
    throw new Error("Invalid area view. See nyc_help.");
  const dir = district(name), folder = dir + "preview.tiles/";
  const manifest = await readJSON<SavedArea>(files, folder + "manifest.json");
  const sites = await readJSON<{ id: string; at: Place; osm: string[] }[]>(files, dir + "buildings.json");
  if (!manifest || !sites) throw new Error("First build the area with nyc_area.");
  if (zoom < (manifest.firstZoom ?? 13)) throw new Error("The map draws ordinary blocks at this zoom. View district models at 15, 16 or 17.");
  const focus = typeof osm === "string" ? sites.find(s => s.osm.includes(osm)) : undefined;
  if (osm !== undefined && !focus) throw new Error("That building is outside this area.");
  const at = args.at ?? focus?.at ?? manifest.at;
  if (!isPlace(at)) throw new Error("Give at as [latitude, longitude].");
  const near = sites.filter(s => focus === s || (radius > 0 &&
    Math.hypot((s.at[0] - at[0]) * 111320, (s.at[1] - at[1]) * 111320 * Math.cos(at[0] * Math.PI / 180)) <= radius));
  const wanted = new Set(near.map(s => s.id)), paths = new Set(near.map(s => {
    const { x, y } = tileOf(...s.at, zoom);
    return "buildings/2/" + zoom + "/" + x + "/" + y + ".mvt";
  }));
  const items: { piece: PieceContents; index: number }[] = [];
  for (const key of paths) {
    const data = await files.read(folder + key);
    if (!data) throw new Error("Missing " + key);
    new Pbf(data).readFields((tag, _, r) => {
      if (tag !== 16) return;
      const piece = readPiece(r.readBytes());
      modelIDs(piece).forEach((id, index) => { if (wanted.delete(id)) items.push({ piece, index }); });
    }, null);
  }
  if (wanted.size) throw new Error("Missing models in this view.");
  const mesh = viewMesh(at, items), renderer = new SoftwareRenderer(), height = Math.round(size * 0.77);
  const base = dir + "views/" + at.map(n => n.toFixed(6)).join("_") + ".z" + zoom + "." + yaw + "." + pitch + "." + radius + "." + darkness;
  for (const turn of [0, 180]) {
    const pixels = await renderer.render(mesh, camera(mesh, size / height, yaw + turn, pitch), size, height, darkness);
    const canvas = imaging.surface(size, height), file = base + (turn ? ".return.png" : ".street.png");
    canvas.context.drawPicture(await imaging.fromPixels(pixels, size, height), 0, 0, size, height);
    await files.write(file, await imaging.encode(canvas, "image/png"));
    console.log("PICTURE " + files.at(file));
  }
}
