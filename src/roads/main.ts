// A road's description built and shown: `npx tsx src/roads/main.ts FILE.road.json OUT`.
// Writes the archive, its tiles one by one, the report and pictures of what
// is read back from the tiles into the folder OUT. With `trial` after them it builds
// what would be refused too, withholding the archive if there are problems. NAME=x,y,z,x,y,z is one more
// picture, from the first place towards the second. Add "paint" for a
// proof of the actual z16 strokes without launching the map engine.
// `cells=WEST,NORTH,EAST,SOUTH` builds it as a project of those cells of zoom 16
// is sent: at zooms 15 and 14 its part of every tile the cells are in.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { nodeImaging } from "../cli/NodeImaging.ts";
import { v3 } from "../generator/Vec.ts";
import { type Cells, bridgeZoom, buildRoads, roadZooms } from "./Build.ts";
import { RoadRefusal, readRoads } from "./Description.ts";
import { readArchive, tileNumber } from "./Archive.ts";
import { buildingMarks, opened, packRoads, replacesOf } from "./Pack.ts";
import { type View, view } from "./Preview.ts";
import { reviewPaint } from "./PaintReview.ts";
import { decodeRoadTile } from "./RoadTile.ts";

const [file, out, ...given] = process.argv.slice(2);
if (!file || !out) throw new Error("give the description and the folder for what comes of it");
const how = given.filter((h) => !h.startsWith("cells=")), cells = given.find((h) => h.startsWith("cells="))?.slice(6).split(",").map(Number) as Cells | undefined;
if (cells && !(cells.length === 4 && cells.every(Number.isInteger) && cells[0] <= cells[2] && cells[1] <= cells[3])) throw new Error("give cells=WEST,NORTH,EAST,SOUTH, tiles of zoom 16");
try {
  const asTrial = how.includes("trial"), read = readRoads(JSON.parse(await readFile(file, "utf8"))), built = buildRoads(read, asTrial, cells), imaging = nodeImaging();
  await mkdir(out, { recursive: true });
  // Everything is packed to be looked at and weighed; the archive has the whole tiles alone.
  const { archive } = packRoads(built, read.road), trial = packRoads(built, read.road, true), written = readArchive(trial.archive!);
  const sizes = trial.tiles.map((t) => ({ bytes: t.bytes.length, gzipped: gzipSync(t.bytes).length }));
  if (archive) {
    await writeFile(join(out, "roads.pmtiles"), archive);
    // Beside it, which of the map's buildings are not drawn where a road tile is, and by which object of it.
    await writeFile(join(out, "replaces.json"), `${JSON.stringify(replacesOf(built, read.road), null, 1)}\n`);
    await writeFile(join(out, "marks.json"), `${JSON.stringify(buildingMarks(built, read.road))}\n`);
  }
  await mkdir(join(out, "tiles"), { recursive: true });
  for (const t of trial.tiles) await writeFile(join(out, "tiles", `${t.zoom}-${t.x}-${t.y}.imrd`), t.bytes);
  await writeFile(join(out, "report.json"), JSON.stringify({ ...built.report, tiles: built.report.tiles.map((t, i) => ({ ...t, ...sizes[i] })) }, null, 1));
  const back = built.tiles.map((t) => opened(built.plane, decodeRoadTile(written.get(tileNumber(t.zoom, t.x, t.y))!)));
  if (how.includes("paint")) {
    // Only count what we ship. In trial mode incomplete tiles are useful too.
    const { report, sheets } = reviewPaint(read.road, back.filter((_, i) => asTrial || !built.tiles[i]!.missing));
    await writeFile(join(out, "paint-report.json"), JSON.stringify(report, null, 1));
    await writeFile(join(out, "paint.json"), JSON.stringify(sheets));
    const html = await readFile(new URL("./paint.html", import.meta.url), "utf8");
    const proof = JSON.stringify({ report, sheets }, (_, v) => typeof v === "number" ? +v.toFixed(5) : v).replaceAll("<", "\\u003c");
    await writeFile(join(out, "paint.html"), html.replace("/*PROOF*/null", () => proof));
    console.log("z16 paint:", report.joins.length, "line joins,", report.issues.length, "places to inspect in paint-report.json");
  }
  const styles = Object.assign({}, ...back.map((r) => r.styles)), hatchStyles = Object.assign({}, ...back.map((r) => r.hatchStyles));
  const all = built.tiles.filter((t) => t.zoom === 16).flatMap((t) => t.objects).flatMap((o) => o.positions), axis = (k: number) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < all.length; i += 3) { lo = Math.min(lo, all[i]!); hi = Math.max(hi, all[i]!); } return [lo, hi] as const; };
  const [x, y, z] = [axis(0), axis(1), axis(2)], cx = (x[0] + x[1]) / 2, cy = (y[0] + y[1]) / 2, across = Math.max((x[1] - x[0]) * 0.65, y[1] - y[0]) * 1.08, w = 1400, h = 910;
  const above = (zoom: number, more: Partial<View> = {}) => ({ zoom, at: { eye: v3(cx, cy, z[1] + 100), look: v3(cx, cy, 0), field: across, flat: true, ...more } });
  const views: Record<string, { zoom: number; at: View }> = {
    above: above(16),
    "south-east": { zoom: 16, at: { eye: v3(cx + across * 0.6, cy - across * 0.8, across * 0.45), look: v3(cx, cy, z[1] / 2), field: 42 } },
    "north-west": { zoom: 16, at: { eye: v3(cx - across * 0.6, cy + across * 0.8, across * 0.3), look: v3(cx, cy, z[1] / 2), field: 42 } },
    ...Object.fromEntries(how.filter((h) => h.includes("=")).map((h) => { const [name, n] = h.split("=") as [string, string], [a, b, c, d, e, f] = n.split(",").map(Number) as [number, number, number, number, number, number]; return [name, { zoom: 16, at: { eye: v3(a, b, c), look: v3(d, e, f), field: 50 } }]; })),
    ...Object.fromEntries(roadZooms.map((zoom) => [`mesh-${zoom}`, above(zoom, { tiles: true, edges: true })])),
  };
  for (const [name, { zoom, at }] of Object.entries(views)) {
    const s = imaging.surface(w, h);
    s.context.drawPicture(await imaging.fromPixels(view(back.map((r) => r.tile).filter((t) => t.zoom === zoom), { styles, hatchStyles }, at, w, h), w, h), 0, 0, w, h);
    await writeFile(join(out, `${name}.png`), await imaging.encode(s, "image/png"));
  }
  built.report.tiles.forEach((t, i) => console.log(`${t.zoom}/${t.x}/${t.y}: ${t.objects} objects, ${t.zoom === bridgeZoom ? `${t.triangles + t.bridgeTriangles} triangles of bridges, their decks and piers, of the ${t.most} it may have in all` : `${t.share < 1 ? `a piece, ${(t.share * 100).toFixed(2)}% of the tile, ` : ""}${t.triangles} triangles of roads of the ${t.most} it may have, ${t.bridgeTriangles} of bridges of ${t.bridgeMost}`}, ${t.vertices} vertices, ${t.shadowTriangles} triangles of shadow, ${sizes[i]!.bytes} bytes, ${sizes[i]!.gzipped} gzipped, ${t.ofAim.toFixed(2)} of ${t.zoom === bridgeZoom ? "its limit" : "the roads' aim"}${t.missing ? `: NOT IN THE ARCHIVE, ${t.missing}` : ""}`));
  if (built.report.problems.length) console.log(`${built.report.problems.length} problems, in the report`);
  for (const c of built.report.clearances.slice(0, 20)) console.log(`${c.over} is ${c.metres.toFixed(2)} m clear over ${c.under}`);
  console.log("numbers:", JSON.stringify(built.report.known), "\npictures in", out);
} catch (e) {
  if (!(e instanceof RoadRefusal)) throw e;
  console.error(e.message);
  process.exitCode = 1;
}
