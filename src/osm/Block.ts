// A block of houses that stand wall to wall, as one building: its outline is theirs together with the courtyards left
// between them. Built house by house it would show a seam at each joint, and hide walls nobody sees.

import { boundaryDistance, contains } from "../generator/geometry/Measures.ts";
import { buffer, largest, polygon, unaryUnion, type Polygon } from "../generator/geometry/Planar.ts";
import { OsmBuilding } from "./OsmBuilding.ts";

export interface Block {
  /** The whole block, under the name of its largest house. */
  whole: OsmBuilding;
  /** All the houses it stands for, sheds in its yards and against its walls too. */
  members: OsmBuilding[];
  /** Houses that touch it and are no part of it, each with the reason. */
  left: { id: string; why: string }[];
}

/** Kinds that are never one of the houses of a block, whatever they touch. */
const apart = new Set(["church", "cathedral", "chapel", "synagogue", "mosque", "temple", "museum", "tower", "train_station", "stadium", "palace", "castle"]);
/** Walls nearer than this are one wall, and two houses share one from so many metres on. */
const near = 0.6, shared = 2;
/** A house with so many storeys more or fewer than the block is no part of its volume. */
const storeysOff = 3;

const shapeOf = (b: OsmBuilding): Polygon => polygon(b.polygons[0]![0]!, b.polygons[0]!.slice(1));
/** A house mapped with its parts is as high as they are, on the average of their ground: its own tag is often a guess. */
const levelsOf = (b: OsmBuilding, parts: readonly { shape: Polygon; b: OsmBuilding }[]): number | null => {
  const own = parts.filter((p) => p.b.height !== null && contains(shapeOf(b), p.b.middle)), ground = own.reduce((s, p) => s + p.b.area, 0);
  if (ground >= b.area / 2) return Math.max(1, Math.round(own.reduce((s, p) => s + p.b.height! * p.b.area, 0) / ground / 3.4));
  const n = Number(b.tags["building:levels"]); return Number.isFinite(n) && n >= 1 ? n : b.height !== null ? Math.max(1, Math.round(b.height / 3.4)) : null; };

interface House { b: OsmBuilding; shape: Polygon; box: [number, number, number, number]; levels: number | null }

/** Whether two houses share a wall: the one's outline runs along the other's for a stretch. */
function touch(p: House, q: House): boolean {
  if (p.box[0] > q.box[2] + near || q.box[0] > p.box[2] + near || p.box[1] > q.box[3] + near || q.box[1] > p.box[3] + near) return false;
  const along = (ring: Polygon["outer"], other: Polygon): number => {
    let sum = 0;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!, len = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(len));
      for (let k = 0; k < n; k++) if (boundaryDistance(other, { x: a.x + ((b.x - a.x) * (k + 0.5)) / n, y: a.y + ((b.y - a.y) * (k + 0.5)) / n }) < near) sum += len / n;
    });
    return sum;
  };
  return Math.max(along(p.shape.outer, q.shape), along(q.shape.outer, p.shape)) >= shared;
}

/** All reached from one house through others it touches. */
function reached(from: House, all: readonly House[]): House[] {
  const found = new Set([from]), next = [from];
  for (let h = next.pop(); h; h = next.pop()) for (const o of all) if (!found.has(o) && touch(h, o)) { found.add(o); next.push(o); }
  return [...found];
}

/** The block a building stands in, out of the buildings round it. `without`: houses to leave out. */
export function blockOf(buildings: readonly OsmBuilding[], id: string, without: readonly string[] = []): Block {
  const parts = buildings.filter((b) => b.isPart && (b.polygons[0]?.[0]?.length ?? 0) >= 3).map((b) => ({ b, shape: shapeOf(b) }));
  const houses = buildings.filter((b) => !b.isPart && !b.monument && !b.point && !b.underground && (b.polygons[0]?.[0]?.length ?? 0) >= 3).map((b): House => {
    const shape = shapeOf(b), x = shape.outer.map((p) => p.x), y = shape.outer.map((p) => p.y);
    return { b, shape, box: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)], levels: levelsOf(b, parts) };
  });
  const named = houses.find((h) => h.b.id === id);
  if (!named) throw new Error(`The map's data given has no building ${id} there.`);
  const why = (h: House): string | null => (without.includes(h.b.id) ? "left out as said" : apart.has(h.b.tags["building"] ?? "") || h.b.tags["tourism"] === "museum" || h.b.tags["amenity"] === "place_of_worship" ? "a building of its own kind" : null);
  if (why(named)) throw new Error(`${id} is no house of a block: ${why(named)}. Model it by itself with start --building.`);
  const touching = reached(named, houses.filter((h) => !why(h)));
  // As many storeys as half of the ground stands under.
  const counted = touching.filter((h) => h.levels !== null).sort((p, q) => p.levels! - q.levels!), ground = counted.reduce((s, h) => s + h.b.area, 0);
  let sum = 0;
  const levels = counted.find((h) => (sum += h.b.area) >= ground / 2)?.levels ?? 6;
  const alike = (h: House) => (h.levels === null ? h.b.area >= 60 : Math.abs(h.levels - levels) <= storeysOff);
  if (!alike(named)) throw new Error(`${id} has ${named.levels ?? "few"} storeys where its block has ${levels}: name another house of the block, or model this one by itself with start --building.`);
  const main = reached(named, touching.filter(alike));
  // Drawn out and in again, so that houses drawn a hand's breadth apart are one.
  const joined = largest(buffer(buffer(unaryUnion(main.map((h) => h.shape)), near / 2, "mitre"), -near / 2, "mitre"));
  if (!joined) throw new Error(`The houses round ${id} make no outline.`);
  const around: Polygon = { outer: joined.outer, holes: [] }, rest = houses.filter((h) => !main.includes(h));
  const inYard = (h: House) => !why(h) && (h.levels ?? 1) <= levels && contains(around, h.b.middle);
  // A shed of no known height against the block goes with it: left alone it would be a white box on its wall.
  const shed = (h: House) => !why(h) && h.levels === null && main.some((m) => touch(m, h));
  const yards = rest.filter((h) => inYard(h) || shed(h)), largestHouse = main.reduce((p, q) => (q.b.area > p.b.area ? q : p)).b;
  return {
    whole: new OsmBuilding(largestHouse.id, { building: "apartments", "building:levels": String(levels), block: String(main.length) }, [[joined.outer, ...joined.holes]], false),
    members: [...main, ...yards].map((h) => h.b).sort((p, q) => q.area - p.area),
    left: rest.filter((h) => !yards.includes(h) && main.some((m) => touch(m, h))).map((h) => ({ id: h.b.id, why: why(h) ?? `${h.levels} storeys, where the block has ${levels}` })),
  };
}
