// Complement OSM tags with NYC Open Data. Source records stay with the
// local survey. Nothing from a nearby lot is copied by address or distance.
import { contains, polygonArea, type Polygon } from "../generator/geometry/Planar.ts";
import { centroid } from "../generator/geometry/Measures.ts";
import { centre, bounds, Grid, type Address, type Footprint } from "../architecture/area/Plan.ts";
import type { Place } from "../architecture/Project.ts";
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
export async function citySurvey(files: Files, dir: string, ring: Place[], refresh: boolean) {
  const lats = ring.map(p => p[0]), lons = ring.map(p => p[1]);
  const s = Math.min(...lats) - 0.001, n = Math.max(...lats) + 0.001;
  const w = Math.min(...lons) - 0.0015, e = Math.max(...lons) + 0.0015;
  async function data(path: string, id: string, select: string, where: string) {
    const file = dir + "data/" + path + ".json";
    if (!refresh && await files.read(file)) return;
    const rows: unknown[] = [];
    for (;;) {
      const query = new URLSearchParams({ $select: select, $where: where, $order: ":id", $limit: "25000", $offset: String(rows.length) });
      const response = await fetch("https://data.cityofnewyork.us/resource/" + id + ".json?" + query, { redirect: "error" });
      if (!response.ok) throw new Error("NYC Open Data " + id + " returned " + response.status);
      const records = await response.json() as unknown[];
      if (!Array.isArray(records)) throw new Error("Missing city records for " + id);
      rows.push(...records);
      if (records.length < 25000) break;
    }
    await files.write(file, JSON.stringify(rows));
    console.log(id + " (" + path + "): " + rows.length);
  }
  const box = "within_box(the_geom," + [n, w, s, e].join(",") + ")";
  await data("city-buildings", "5zhs-2jue", "the_geom,bin,construction_year,base_bbl,mappluto_bbl,height_roof", box);
  await data("lots", "64uk-42ks", "bbl,address,yearbuilt,bldgclass,landuse,numfloors,histdist",
    "latitude between " + s + " and " + n + " AND longitude between " + w + " and " + e);
}

export async function cityRecords(files: Files, dir: string, frame: TileProjection) {
  const lots = await readJSON<Lot[]>(files, dir + "data/lots.json") ?? [];
  const byLot = new Map(lots.map(v => [+v.bbl, v]));
  const rows = await readJSON<Building[]>(files, dir + "data/city-buildings.json") ?? [];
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
