// What was built, as the engines' tiles, and those as an archive; and a tile
// read back as what was built, to look at what was in fact written.

import { type ArchiveTile, archiveBounds, readArchive, writeArchive } from "./Archive.ts";
import type { Built, SurfaceObject, PlainObject, Tile, RoadZoom } from "./Build.ts";
import type { HatchStyle, LineStyle, Mark, MarkKind, RoadDescription } from "./Description.ts";
import type { Plane } from "./Plane.ts";
import { type RoadTile, type TileMark, type TileObject, colourCodes, decodeRoadTile, encodeRoadTile, fromOctahedral, gridShare, gridStep, markCodes, materials, objectKinds, octahedral } from "./RoadTile.ts";

const rad = Math.PI / 180, arrowDetail = { through: 1, left: 2, right: 4 } as const;
/** A crosswalk's bar and the space after it, unless told. */
export const crosswalkStep = 1.2;

/** Shares of a tile, from its west edge and its south one. */
const shares = (plane: Plane, t: { zoom: number; x: number; y: number }, x: number, y: number) => { const [gx, gy] = plane.grid(t.zoom, x, y); return [gx - t.x, t.y + 1 - gy] as const; };
const centimetres = (metres: number) => Math.sign(metres) * Math.round(Math.abs(metres) * 100);

const prefix = "road:";
/** The name of an object in the tiles: the same in every tile and at every zoom, and none of a building's. */
export const objectId = (of: string): string => prefix + of;

/** Which object stands for which of the map's buildings, by the buildings' OSM names: those that are in the archive. */
export function replacesOf(built: Built, d: RoadDescription): Record<string, string> {
  const there = new Set(built.tiles.filter((t) => t.missing === null).flatMap((t) => t.objects.map((o) => o.road)));
  return Object.fromEntries((d.bridges ?? []).flatMap((b) => b.parts.flatMap((p) => (there.has(`${b.id}/${p.id}`) ? (p.replaces ?? []).map((osm) => [osm, objectId(`${b.id}/${p.id}`)] as const) : []))).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** An object, the tiles of zoom 15 its buildings are in, [west, north, east, south], and the buildings. */
export type BuildingMark = [object: string, tiles: [number, number, number, number], buildings: string[]];

/**
 * The same as the site bakes it into the buildings' tiles. Where a building is, is taken from the part that stands for it,
 * with an eighth of a tile more on every side, by which its outline may be larger.
 */
export function buildingMarks(built: Built, d: RoadDescription): BuildingMark[] {
  const mine = new Map<string, string[]>();
  for (const [osm, id] of Object.entries(replacesOf(built, d))) mine.set(id, [...(mine.get(id) ?? []), osm]);
  return [...mine].map(([id, buildings]) => {
    let [west, north, east, south] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const t of built.tiles) for (const o of t.objects) if (t.zoom === 16 && objectId(o.road) === id) for (let i = 0; i < o.positions.length; i += 3) {
      const [x, y] = built.plane.grid(15, o.positions[i]!, o.positions[i + 1]!);
      [west, north, east, south] = [Math.min(west, x), Math.min(north, y), Math.max(east, x), Math.max(south, y)];
    }
    return [id, [Math.floor(west - 1 / 8), Math.floor(north - 1 / 8), Math.floor(east + 1 / 8), Math.floor(south + 1 / 8)], buildings];
  });
}

function markOf(m: Mark): TileMark {
  const kind = m.kind === "crosswalk" ? markCodes.crossing : m.kind === "stop-line" || m.kind === "text" ? markCodes[m.kind] : markCodes.arrow;
  const detail = m.kind.startsWith("arrow") ? Object.entries(arrowDetail).reduce((n, [way, code]) => n + (m.kind.includes(way) ? code : 0), 0) : 0;
  return { kind, detail, colour: 0, u: m.u, v: m.v, turn: (m.turn ?? 0) * rad, width: m.size[0], length: m.size[1], step: m.kind === "crosswalk" ? (m.step ?? crosswalkStep) : 0 };
}

export function roadTileOf(plane: Plane, d: RoadDescription, t: Tile): RoadTile {
  const names = [...new Set(t.objects.flatMap((o) => (o.kind === "deck" ? o.lines.map((l) => l.style) : [])))].sort();
  const base = t.objects.reduce((n, o) => [o.positions, o.shadow?.positions ?? []].reduce((k, p) => { for (let i = 2; i < p.length; i += 3) k = Math.min(k, centimetres(p[i]!)); return k; }, n), Infinity), lowest = Number.isFinite(base) ? base : 0;
  const placed = (p: readonly number[]) => { const out: number[] = []; for (let i = 0; i < p.length; i += 3) { const [x, y] = shares(plane, t, p[i]!, p[i + 1]!); out.push(gridStep(x), gridStep(y), centimetres(p[i + 2]!) - lowest); } return out; };
  return {
    zoom: t.zoom, x: t.x, y: t.y, base: lowest,
    styles: names.map((name) => { const s = d.styles[name]!, by = (k: number, x = 0) => Math.round(x * k); return { colour: colourCodes.indexOf(s.colour), widthMM: by(1000, s.width), dashCM: by(100, s.dash), gapCM: by(100, s.gap), pairMM: by(1000, s.pair) }; }),
    objects: t.objects.map((o): TileObject => ({
      id: objectId(o.road), fragment: o.fragment, kind: objectKinds.indexOf(o.kind), level: o.level, takesShadows: true, material: materials.indexOf(o.material),
      places: placed(o.positions), normals: Array.from({ length: o.normals.length / 3 }, (_, i) => octahedral([o.normals[i * 3]!, o.normals[i * 3 + 1]!, o.normals[i * 3 + 2]!])).flat(), indices: o.triangles,
      shadow: o.shadow ? { places: placed(o.shadow.positions), indices: o.shadow.triangles } : null,
      ...(o.kind === "deck"
        ? { uv: o.uv, lines: o.lines.map((l) => ({ ...l, style: names.indexOf(l.style) })), marks: o.marks.map(markOf), hatches: o.hatches.map((h) => { const s = d.hatchStyles![h.style]!; return { colour: colourCodes.indexOf(s.colour), stripe: s.stripe, gap: s.gap, turn: s.turn * rad, ring: [...h.ring] }; }) }
        : { uv: [], lines: [], marks: [], hatches: [] }),
    })),
  };
}

/** The tiles that are whole, and the archive of them; null when there is none. `all` takes the others too, for a trial. */
export function packRoads(built: Built, d: RoadDescription, all = false): { tiles: ArchiveTile[]; archive: Uint8Array | null } {
  const whole = built.tiles.filter((t) => all || t.missing === null), tiles = whole.map((t) => ({ zoom: t.zoom, x: t.x, y: t.y, bytes: encodeRoadTile(roadTileOf(built.plane, d, t)) }));
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const t of whole) for (const o of t.objects) for (let i = 0; i < o.positions.length; i += 3) {
    const [lon, lat] = built.plane.place(o.positions[i]!, o.positions[i + 1]!);
    [w, s, e, n] = [Math.min(w, lon), Math.min(s, lat), Math.max(e, lon), Math.max(n, lat)];
  }
  return { tiles, archive: tiles.length ? writeArchive(tiles, [w, s, e, n], { name: d.id, format: "IMRD", formatVersion: 1 }) : null };
}

/** One archive of the tiles of several, which have no tile in common. A tile says itself which one it is. */
export function joinArchives(archives: readonly Uint8Array[]): Uint8Array {
  const tiles = archives.flatMap((a) => [...readArchive(a).values()].map((bytes) => { const { zoom, x, y } = decodeRoadTile(bytes); return { zoom, x, y, bytes }; }));
  const [w, s, e, n] = [0, 1, 2, 3].map((k) => (k < 2 ? Math.min : Math.max)(...archives.map((a) => archiveBounds(a)[k]!))) as [number, number, number, number];
  return writeArchive(tiles, [w, s, e, n], { name: "joined", format: "IMRD", formatVersion: 1 });
}

/** A tile read back in metres of a plane, with styles named by their numbers. */
export function opened(plane: Plane, t: RoadTile): { tile: Tile; styles: Record<string, LineStyle>; hatchStyles: Record<string, HatchStyle> } {
  const name = (i: number) => `${t.zoom}/${t.x}/${t.y}/${i}`, hatchStyles: Record<string, HatchStyle> = {}, side = plane.tileSide(t.zoom), west = plane.column(t.zoom, t.x), south = plane.row(t.zoom, t.y + 1);
  const placed = (p: readonly number[]) => p.map((k, i) => (i % 3 === 2 ? (k + t.base) / 100 : (i % 3 ? south : west) + gridShare(k) * side));
  const mark = (m: TileMark): Mark => {
    const ways = Object.entries(arrowDetail).filter(([, code]) => m.detail & code).map(([way]) => way).join("-");
    const kind = (m.kind === markCodes.arrow ? `arrow-${ways}` : m.kind === markCodes.crossing ? "crosswalk" : m.kind === markCodes.text ? "text" : "stop-line") as MarkKind;
    return { kind, u: m.u, v: m.v, size: [m.width, m.length], turn: m.turn / rad, ...(m.step ? { step: m.step } : {}) };
  };
  const objects = t.objects.map((o): SurfaceObject | PlainObject => {
    const any = { road: o.id.slice(prefix.length), level: o.level, fragment: o.fragment, material: materials[o.material]!, positions: placed(o.places), normals: Array.from({ length: o.normals.length / 2 }, (_, i) => fromOctahedral(o.normals[i * 2]!, o.normals[i * 2 + 1]!)).flat(), triangles: o.indices, ...(o.shadow ? { shadow: { positions: placed(o.shadow.places), triangles: o.shadow.indices } } : {}) };
    if (o.kind) return { ...any, kind: objectKinds[o.kind] as PlainObject["kind"] };
    const hatches = o.hatches.map((h) => { const style = name(Object.keys(hatchStyles).length); hatchStyles[style] = { colour: colourCodes[h.colour]!, stripe: h.stripe, gap: h.gap, turn: h.turn / rad, from: 0 }; return { style, ring: h.ring }; });
    return { ...any, kind: "deck", uv: o.uv, lines: o.lines.map((l) => ({ ...l, style: name(l.style) })), marks: o.marks.map(mark), hatches };
  });
  const styles = Object.fromEntries(t.styles.map((s, i) => [name(i), { colour: colourCodes[s.colour]!, width: s.widthMM / 1000, from: 0, ...(s.dashCM ? { dash: s.dashCM / 100, gap: s.gapCM / 100 } : {}), ...(s.pairMM ? { pair: s.pairMM / 1000 } : {}) }]));
  return { tile: { zoom: t.zoom as RoadZoom, x: t.x, y: t.y, objects, missing: null }, styles, hatchStyles };
}
