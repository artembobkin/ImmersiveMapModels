// A road's description built and shown: `npx tsx src/roads/main.ts FILE.road.json OUT`.
// Writes the report and pictures into the folder OUT.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { nodeImaging } from "../cli/NodeImaging.ts";
import { v3 } from "../generator/Vec.ts";
import { buildRoads, roadZooms } from "./Build.ts";
import { RoadRefusal, readRoads } from "./Description.ts";
import { type View, view } from "./Preview.ts";

const [file, out] = process.argv.slice(2);
if (!file || !out) throw new Error("give the description and the folder for what comes of it");
try {
  const read = readRoads(JSON.parse(await readFile(file, "utf8"))), built = buildRoads(read), imaging = nodeImaging();
  await mkdir(out, { recursive: true });
  await writeFile(join(out, "report.json"), JSON.stringify(built.report, null, 1));
  const all = built.tiles.filter((t) => t.zoom === 16).flatMap((t) => t.objects).flatMap((o) => o.positions), axis = (k: number) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < all.length; i += 3) { lo = Math.min(lo, all[i]!); hi = Math.max(hi, all[i]!); } return [lo, hi] as const; };
  const [x, y, z] = [axis(0), axis(1), axis(2)], cx = (x[0] + x[1]) / 2, cy = (y[0] + y[1]) / 2, across = Math.max((x[1] - x[0]) * 0.65, y[1] - y[0]) * 1.08, w = 1400, h = 910;
  const above = (zoom: number, more: Partial<View> = {}) => ({ zoom, at: { eye: v3(cx, cy, z[1] + 100), look: v3(cx, cy, 0), field: across, flat: true, ...more } });
  const views: Record<string, { zoom: number; at: View }> = {
    above: above(16),
    "south-east": { zoom: 16, at: { eye: v3(cx + across * 0.6, cy - across * 0.8, across * 0.45), look: v3(cx, cy, z[1] / 2), field: 42 } },
    "north-west": { zoom: 16, at: { eye: v3(cx - across * 0.6, cy + across * 0.8, across * 0.3), look: v3(cx, cy, z[1] / 2), field: 42 } },
    ...Object.fromEntries(roadZooms.map((zoom) => [`mesh-${zoom}`, above(zoom, { tiles: true, edges: true })])),
  };
  for (const [name, { zoom, at }] of Object.entries(views)) {
    const s = imaging.surface(w, h);
    s.context.drawPicture(await imaging.fromPixels(view(built, built.tiles.filter((t) => t.zoom === zoom), read.road, at, w, h), w, h), 0, 0, w, h);
    await writeFile(join(out, `${name}.png`), await imaging.encode(s, "image/png"));
  }
  for (const t of built.report.tiles) console.log(`${t.zoom}/${t.x}/${t.y}: ${t.objects} objects, ${t.triangles} triangles, ${t.vertices} vertices, about ${(t.bytes / 1024).toFixed(1)} KB`);
  for (const c of built.report.clearances) console.log(`${c.over} is ${c.metres.toFixed(2)} m clear over ${c.under}`);
  console.log("numbers:", JSON.stringify(built.report.known), "\npictures in", out);
} catch (e) {
  if (!(e instanceof RoadRefusal)) throw e;
  console.error(e.message);
  process.exitCode = 1;
}
