// A photo's place on a plan, shown to the agent beside the photo: the building from above with its
// walls numbered, the houses and named streets round it, and where the photo is said to have been
// taken, with what its lens saw. The agent sets the plan against the photo (a street to the right, a
// tower behind) and says so when they disagree (`place_photo`). North is up.

import type { Imaging } from "../imaging/Images.ts";
import type { FeatureCollection } from "../osm/TileOsm.ts";
import type { BuildingPhoto } from "./Views.ts";

interface Point {
  x: number;
  y: number;
}

/** What stands round a building, in its own metres: the other buildings' outlines and the named streets' lines. */
export interface Surroundings {
  buildings: Point[][];
  streets: { name: string; line: Point[] }[];
}

/** How far round the building's centre its surroundings are taken, in metres. */
const around = 220;

/** The map's data read into what stands round a building: `centre` is its longitude and latitude, `own` its OSM names, left out, `reach` how far each way. */
export function surroundingsOf(map: FeatureCollection | null, centre: readonly [number, number], own: readonly string[], reach = around): Surroundings {
  const out: Surroundings = { buildings: [], streets: [] };
  const k = Math.cos((centre[1] * Math.PI) / 180) * 111_320;
  const metres = (line: unknown): Point[] => (Array.isArray(line) ? line : []).filter((p): p is number[] => Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number")
    .map((p) => ({ x: (p[0]! - centre[0]) * k, y: (p[1]! - centre[1]) * 110_574 }));
  const near = (line: Point[]) => line.some((p) => Math.abs(p.x) < reach && Math.abs(p.y) < reach);
  for (const f of map?.features ?? []) {
    const tags = f.properties ?? {}, g = f.geometry;
    if (!g) continue;
    if ((g.type === "Polygon" || g.type === "MultiPolygon") && typeof tags["building"] === "string" && tags["building"] !== "no" && !own.includes(String(f.id))) {
      for (const polygon of (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as unknown[][]) {
        const ring = metres(polygon?.[0]);
        if (ring.length >= 3 && near(ring)) out.buildings.push(ring);
      }
    } else if ((g.type === "LineString" || g.type === "MultiLineString") && typeof tags["highway"] === "string" && typeof tags["name"] === "string") {
      for (const part of (g.type === "LineString" ? [g.coordinates] : g.coordinates) as unknown[]) {
        const line = metres(part);
        if (line.length >= 2 && near(line)) out.streets.push({ name: tags["name"], line });
      }
    }
  }
  return out;
}

/**
 * The plan: `outline` is the building's, counter-clockwise, as its walls
 * are numbered. As much is drawn as holds the building and the camera with
 * room to spare, 60 m each way at least.
 */
export function photoPlan(imaging: Imaging, p: BuildingPhoto, outline: readonly Point[], round: Surroundings, side = 560): Promise<Uint8Array> {
  const s = imaging.surface(side, side);
  const c = s.context;
  const reach = Math.min(around, Math.max(60, ...[...outline, { x: p.eye[0], y: p.eye[1] }].map((q) => Math.max(Math.abs(q.x), Math.abs(q.y)) * 1.25)));
  const scale = side / 2 / reach;
  const X = (x: number) => side / 2 + x * scale, Y = (y: number) => side / 2 - y * scale;
  const path = (line: readonly Point[], closed: boolean) => {
    c.beginPath();
    line.forEach((q, i) => (i === 0 ? c.moveTo(X(q.x), Y(q.y)) : c.lineTo(X(q.x), Y(q.y))));
    if (closed) c.closePath();
  };
  c.fillStyle = "rgb(246, 244, 238)";
  c.fillRect(0, 0, side, side);
  // The streets, each named once, where it is nearest the building.
  c.strokeStyle = "rgb(255, 255, 255)";
  c.lineWidth = Math.max(6, 9 * scale);
  for (const street of round.streets) {
    path(street.line, false);
    c.stroke();
  }
  c.fillStyle = "rgb(205, 200, 190)";
  c.strokeStyle = "rgb(150, 145, 135)";
  c.lineWidth = 1;
  for (const ring of round.buildings) {
    path(ring, true);
    c.fill();
    c.stroke();
  }
  c.font = "13px sans-serif";
  c.textBaseline = "middle";
  c.fillStyle = "rgb(90, 90, 100)";
  const named = new Set<string>();
  for (const street of [...round.streets].sort((a, b) => nearest(a.line) - nearest(b.line))) {
    if (named.has(street.name)) continue;
    named.add(street.name);
    const at = street.line.reduce((best, q) => (Math.hypot(q.x, q.y) < Math.hypot(best.x, best.y) ? q : best));
    if (Math.abs(at.x) < reach * 0.92 && Math.abs(at.y) < reach * 0.92) c.fillText(street.name, Math.min(side - 150, X(at.x) + 4), Y(at.y));
  }
  // The building, its walls numbered on their outer side.
  c.fillStyle = "rgb(235, 140, 70)";
  c.strokeStyle = "rgb(180, 80, 20)";
  c.lineWidth = 2;
  path(outline, true);
  c.fill();
  c.stroke();
  c.font = "bold 15px sans-serif";
  c.fillStyle = "rgb(20, 20, 20)";
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    c.fillText(String(i), X((a.x + b.x) / 2 + ((b.y - a.y) / l) * 9 / scale) - 4, Y((a.y + b.y) / 2 - ((b.x - a.x) / l) * 9 / scale));
  });
  // The camera: what its lens saw, 45 m out, and where it stood.
  const flat = Math.hypot(p.forward[0], p.forward[1]) || 1;
  const bearing = Math.atan2(p.forward[0] / flat, p.forward[1] / flat), half = (p.fov * Math.PI) / 360;
  const ray = (a: number): Point => ({ x: p.eye[0] + Math.sin(a) * 45, y: p.eye[1] + Math.cos(a) * 45 });
  c.fillStyle = "rgb(220, 30, 30)";
  c.strokeStyle = "rgb(220, 30, 30)";
  c.lineWidth = 2;
  path([ray(bearing - half), { x: p.eye[0], y: p.eye[1] }, ray(bearing + half)], false);
  c.stroke();
  c.fillRect(X(p.eye[0]) - 5, Y(p.eye[1]) - 5, 10, 10);
  c.fillStyle = "rgb(20, 20, 20)";
  c.fillText("N ↑", 10, 16);
  c.font = "13px sans-serif";
  c.fillText(`${Math.round(reach * 2)} m across`, 10, side - 12);
  return imaging.encode(s, "image/jpeg", 0.9);
}

/** How near a line comes to the building's centre. */
function nearest(line: readonly Point[]): number {
  return Math.min(...line.map((q) => Math.hypot(q.x, q.y)));
}
