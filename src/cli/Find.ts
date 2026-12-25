// The buildings round a place, by the map's data: the person names a building,
// the agent finds where it stands, and here it learns which of the map's it is
// and whether the map has a model of it already.

import { tileAt, tileName, type TileKey } from "../map/TileGrid.ts";
import { calledOf } from "../landmarks/LandmarkMaker.ts";
import { TileOsm, type FeatureCollection } from "../osm/TileOsm.ts";
import { TileProjection } from "../osm/TileProjection.ts";

export interface Near {
  osm: string;
  label: string;
  lon: number;
  lat: number;
  /** Metres from the place to the building's middle. */
  far: number;
  /** Metres across its outline, and its height with that of all that is one with it, where the data says it. */
  across: number;
  height: number | null;
}

/** The most buildings listed, and how far they are looked for, in metres. */
export const listed = 25, farthest = 500;

/** The buildings within `radius` metres of a place, the ones whose name has the words asked first, then the nearest. */
export async function buildingsNear(cut: (tile: TileKey) => Promise<FeatureCollection | null>, lat: number, lon: number, radius: number, name = ""): Promise<Near[]> {
  const here = new TileProjection(tileAt(lat, lon)), at = here.metres(lat, lon);
  const tiles = new Map<string, TileKey>();
  // Tiles are wider than the radius: the corners and the middle meet every one of them.
  for (const [x, y] of [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const [e, n] = here.lonLat({ x: at.x + x * radius, y: at.y + y * radius }), tile = tileAt(n, e);
    tiles.set(tileName(tile), tile);
  }
  const words = name.toLowerCase().split(/\s+/).filter(Boolean), found = new Map<string, Near & { named: boolean }>();
  for (const tile of tiles.values()) {
    const data = await cut(tile);
    if (!data) continue;
    const osm = TileOsm.read(new TileProjection(tile), data);
    for (const b of osm.buildings) {
      if (b.isPart || b.point || found.has(b.id)) continue;
      const [e, n] = osm.projection.lonLat(b.centroid), p = here.metres(n, e), far = Math.hypot(p.x - at.x, p.y - at.y);
      if (far > radius) continue;
      const ring = b.polygons.flatMap((r) => r[0] ?? []), size = (k: "x" | "y") => Math.max(...ring.map((c) => c[k])) - Math.min(...ring.map((c) => c[k]));
      const group = osm.group(b), called = Object.entries(b.tags).filter(([k]) => /^(name|alt_name|old_name|addr:)/.test(k)).map(([, v]) => v).join(" ").toLowerCase();
      found.set(b.id, { osm: b.id, label: calledOf(group) ?? "no name", lon: e, lat: n, far, across: Math.hypot(size("x"), size("y")), height: Math.max(0, ...group.map((g) => g.height ?? 0)) || null, named: words.length > 0 && words.every((w) => called.includes(w)) });
    }
  }
  return [...found.values()].sort((a, b) => Number(b.named) - Number(a.named) || a.far - b.far).slice(0, listed).map(({ named: _named, ...near }) => near);
}
