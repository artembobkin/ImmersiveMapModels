// A toy's outline put in order. The courtyards of a real block are what its houses leave between them: wedges, clefts,
// small shafts, a wall's breadth apart. Seen from above they tell nothing and look broken. Here clefts and sharp ends are
// built over, small shafts are roofed, and round each yard there is a house of a full breadth, so that the roof has room to
// slope to it as it does to the street. It is the yard that gives way and never the house: a block whose wings are taken
// out for a plainer yard is a thin wall round a square, and no block of Paris.

import { isValidRing } from "../../../generator/geometry/Measures.ts";
import { convexHull } from "../../../generator/geometry/Hull.ts";
import { area, buffer, difference, intersection, largest, polygon, type Polygon } from "../../../generator/geometry/Planar.ts";
import { simplifyLine } from "../../../generator/geometry/Simplify.ts";
import { signedArea, type P2 } from "../../../generator/Vec.ts";
import type { Site } from "./Site.ts";

/** In metres: the least breadth of a house between a yard and the street, and between two yards. */
export const breadth = { street: 10.5, yards: 10.5 };
/** The narrowest a yard is, and the least it covers in square metres. */
const narrowest = 7.5, leastYard = 90;
/** A wall between two yards thinner than this is no house, and neither is what juts into one so thinly. */
const thin = 4;
/** A yard that fills so much of its hull is drawn as the hull. */
const whole = 0.9;
/** A notch of the street front narrower than twice this is built over, and a spur thinner than that is taken off. */
const notch = 3.5;
/** A corner drawn out again is cut across where it is sharper than some 80 degrees. */
const blunt = 1.55;

const left = (ring: readonly P2[]): P2[] => (signedArea(ring) > 0 ? [...ring] : [...ring].reverse());
const grown = (shapes: readonly Polygon[], by: number): Polygon[] => buffer(shapes, by, "mitre", blunt);
/** What is narrower than `width` filled, and what is narrower than it taken off. */
const closed = (shapes: readonly Polygon[], width: number): Polygon[] => grown(grown(shapes, width / 2), -width / 2);
/** Within what it was: a shape smaller than the measure comes out of the offsets turned inside out, and larger. */
const opened = (shapes: readonly Polygon[], width: number): Polygon[] => intersection(grown(grown(shapes, -width / 2), width / 2), shapes);

function plain(ring: readonly P2[], tolerance: number): P2[] {
  const line = simplifyLine([...ring, ring[0]!], tolerance, true).slice(0, -1);
  return line.length >= 3 && isValidRing(line) ? line : [...ring];
}

const done = new WeakMap<Site, Site>();

/** The site with its front and its yards in order. */
export function inOrder(site: Site): Site {
  const before = done.get(site);
  if (before) return before;
  const outer = frontOf(site), room = grown([polygon(left(outer))], -breadth.street), size = (p: Polygon) => area([p]);
  const plainly = (shapes: readonly Polygon[]) => opened(shapes, narrowest).map((p) => polygon(p.outer)).filter((p) => size(p) >= leastYard);
  const found = plainly(intersection(closed(site.holes.map((h) => polygon(left(h))), thin), room)).sort((p, q) => size(q) - size(p));
  // The larger first, and the next one draws back from it.
  const yards: Polygon[] = [];
  for (const yard of found) {
    const clear = (shapes: readonly Polygon[]) => (yards.length ? difference(shapes, grown(yards, breadth.yards)) : [...shapes]);
    for (const p of plainly(clear([yard]))) {
      const hull = polygon(left(convexHull(p.outer))), fits = size(p) >= whole * size(hull) && area(intersection(clear([hull]), room)) > size(hull) - 1;
      yards.push(fits ? hull : p);
    }
  }
  const ordered = { ...site, outer, holes: yards.map((p) => plain(p.outer, 2.5)) };
  done.set(site, ordered);
  return ordered;
}

/** A block's street front without its notches and spurs. A house by itself keeps its own, and so does a front whose notch is a neighbour's ground. */
function frontOf(site: Site): readonly P2[] {
  if (!site.tags["block"]) return site.outer;
  const smooth = largest(grown(grown(closed([polygon(left(site.outer))], 2 * notch), -notch), notch));
  if (!smooth) return site.outer;
  const own = area(intersection([polygon(left(site.outer))], site.neighbours.map((n) => polygon(left(n)))));
  return area(intersection([polygon(smooth.outer)], site.neighbours.map((n) => polygon(left(n))))) > own + 5 ? site.outer : smooth.outer;
}

/** A ring with its corners round: each drawn as so many short walls. */
export function rounded(ring: readonly P2[], radius: number, parts: number): P2[] {
  const n = ring.length, out = ring.flatMap((p, i) => {
    const a = ring[(i + n - 1) % n]!, b = ring[(i + 1) % n]!, la = Math.hypot(a.x - p.x, a.y - p.y), lb = Math.hypot(b.x - p.x, b.y - p.y);
    const turn = ((a.x - p.x) * (b.x - p.x) + (a.y - p.y) * (b.y - p.y)) / (la * lb);
    // Nearly straight on.
    if (turn < -0.94) return [p];
    const by = Math.min(radius, la * 0.4, lb * 0.4), from = { x: p.x + ((a.x - p.x) * by) / la, y: p.y + ((a.y - p.y) * by) / la }, to = { x: p.x + ((b.x - p.x) * by) / lb, y: p.y + ((b.y - p.y) * by) / lb };
    return Array.from({ length: parts + 1 }, (_, k) => {
      const t = k / parts, u = 1 - t;
      return { x: u * u * from.x + 2 * u * t * p.x + t * t * to.x, y: u * u * from.y + 2 * u * t * p.y + t * t * to.y };
    });
  });
  return isValidRing(out) ? out : [...ring];
}
