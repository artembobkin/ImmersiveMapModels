// Complement OSM tags with records of NYC Open Data, given as files: the
// building footprints (5zhs-2jue) and the tax lots (64uk-42ks). They stay
// with the local survey. Nothing from a nearby lot is copied by address or distance.
import { contains, polygonArea, type Polygon } from "../generator/geometry/Planar.ts";
import { centroid } from "../generator/geometry/Measures.ts";
import { centre, bounds, Grid, type Address, type Footprint } from "../architecture/area/Plan.ts";
import type { TileProjection } from "../osm/TileProjection.ts";
import type { Files } from "../project/Files.ts";
import { readJSON } from "../project/Files.ts";

interface Building {
  the_geom: { type: "MultiPolygon"; coordinates: number[][][][] };
  bin: string; mappluto_bbl: string; base_bbl: string; construction_year: string; height_roof: string;
}
interface Lot {
  bbl: string; address: string; yearbuilt: string; bldgclass: string; landuse: string; numfloors: string; histdist: string;
}
/** The records given, as JSON lists of rows, kept with the survey; those of a survey before are let go. Answers how many. */
export async function keepCity(files: Files, folder: string, buildings: unknown, lots: unknown): Promise<number> {
  let count = 0;
  for (const [name, given] of [["city-buildings", buildings], ["lots", lots]] as const) {
    if (given === undefined) { await files.remove(folder + name + ".json"); continue; }
    const rows = (typeof given === "string" ? JSON.parse(given.replace(/^\uFEFF/, "")) : given) as unknown;
    if (!Array.isArray(rows)) throw new Error("The city's records are a JSON list of rows, as NYC Open Data gives them: " + name);
    await files.write(folder + name + ".json", JSON.stringify(rows));
    count += rows.length;
  }
  return count;
}

export async function cityRecords(files: Files, folder: string, frame: TileProjection) {
  const lots = await readJSON<Lot[]>(files, folder + "lots.json") ?? [];
  const byLot = new Map(lots.map(v => [+v.bbl, v]));
  const rows = await readJSON<Building[]>(files, folder + "city-buildings.json") ?? [];
  const byBin = new Map<string, { info: Address; area: number }>();
  const grid = new Grid<{ poly: Polygon; info: Address }>(25);
  for (const row of rows) {
    const lot = byLot.get(+row.mappluto_bbl) ?? byLot.get(+row.base_bbl);
    const info: Address = { bin: row.bin, address: lot?.address, year: +row.construction_year || Number(lot?.yearbuilt) || undefined,
      floors: Number(lot?.numfloors) || undefined, height: +row.height_roof * 0.3048 || undefined,
      use: lot?.bldgclass, land: Number(lot?.landuse) || undefined, district: lot?.histdist };
    let area = 0;
    for (const rings of row.the_geom?.coordinates ?? []) {
      const converted = rings.map(r => r.map(p => frame.metres(p[1]!, p[0]!)));
      if (!converted[0]?.length) continue;
      const poly: Polygon = { outer: converted[0], holes: converted.slice(1) };
      grid.put(bounds(poly.outer), { poly, info });
      area += polygonArea(poly);
    }
    if (row.bin && !/000000$/.test(row.bin)) byBin.set(row.bin, { info, area });
  }
  return (v: Footprint): Address | undefined => {
    const bin = v.tags["nycdoitt:bin"];
    const direct = bin && byBin.get(bin);
    if (direct && v.area > direct.area * 0.28 && v.area < direct.area * 3.8) return direct.info;
    const poly = v.polygons[0]!, c = centroid(poly);
    // Resolve untitled sites only by an unambiguous spatial match, with
    // an inward sample on each side to disambiguate adjacent rowhouses.
    const p = contains(poly, c) ? c : centre(v.bounds);
    const matches = grid.at(p).filter(t => contains(t.poly, p));
    if (matches.length !== 1) return;
    const candidate = matches[0]!;
    // Small canopies and entrance structures often lie wholly inside a
    // high-rise tax lot. Never give them the entire tower's height.
    const ratio = v.area / polygonArea(candidate.poly);
    if (ratio < 0.52 || ratio > 1.9) return;
    const points = poly.outer;
    const inside = points.filter(q => contains(candidate.poly, { x: 0.45 * q.x + 0.55 * p.x, y: 0.45 * q.y + 0.55 * p.y }));
    if (inside.length < 0.7 * points.length) return;
    return candidate.info;
  };
}
