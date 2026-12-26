// Version 1 of the engines' road tile, IMRD, written and read. The bytes'
// layout is the format's own, described in the engines' core (`road-tile`),
// whose reference tiles the tests read and write back to the byte.
// It is the format of the core's commit
// b06d4b43e26aa3450512c68ed5a7e70d3486131a.

export const objectKinds = ["deck", "underside", "side", "rail", "pier", "structure"] as const;
export type ObjectKind = (typeof objectKinds)[number];
export const materials = ["asphalt", "concrete", "boards", "cycle-lane", "body", "rail", "pier", "steel", "stone", "cable", "tunnel"] as const;
export type Material = (typeof materials)[number];
export const markCodes = { "stop-line": 0, crossing: 1, arrow: 3, text: 4 } as const;
export const colourCodes = ["white", "yellow"] as const;

/** The grid's steps across a tile, and the step its west and south edges are: a sixth of a tile more on every side. */
export const gridTile = 49_152, gridOrigin = 8_192;
export const most = { vertices: 65_535, lines: 8, marks: 8, hatches: 4, hatchPoints: 16 } as const;

export interface TileStyle { colour: number; widthMM: number; dashCM: number; gapCM: number; pairMM: number }
export interface TileLine { style: number; v0: number; v1: number; u0: number; u1: number; phase: number }
/** `turn` is in radians here, clockwise from v. */
export interface TileMark { kind: number; detail: number; colour: number; u: number; v: number; turn: number; width: number; length: number; step: number }
export interface TileHatch { colour: number; stripe: number; gap: number; turn: number; ring: (readonly [v: number, u: number])[] }
/** Places are steps of the grid, heights centimetres over the tile's base; `normals` are the octahedron's two bytes. */
export interface TileObject {
  id: string; fragment: number; kind: number; level: number; takesShadows: boolean; material: number;
  places: number[]; normals: number[]; uv: number[]; indices: number[];
  lines: TileLine[]; marks: TileMark[]; hatches: TileHatch[];
  shadow: { places: number[]; indices: number[] } | null;
}
export interface RoadTile { zoom: number; x: number; y: number; base: number; styles: TileStyle[]; objects: TileObject[] }

/** A share of the tile, from its west or south edge, as a step of the grid. */
export function gridStep(share: number): number {
  const step = Math.round(gridOrigin + share * gridTile);
  if (!(step >= 0 && step <= 65_535)) throw new Error(`a place ${share.toFixed(3)} of the way over the tile is past its grid`);
  return step;
}
export const gridShare = (step: number) => (step - gridOrigin) / gridTile;

const byte = (x: number) => Math.max(-127, Math.min(127, Math.sign(x) * Math.round(Math.abs(x) * 127)));
export function octahedral([x, y, z]: readonly [number, number, number]): [number, number] {
  const sum = Math.abs(x) + Math.abs(y) + Math.abs(z);
  if (!(sum > 0)) return [0, 0];
  const a = x / sum, b = y / sum, sign = (k: number) => (k < 0 ? -1 : 1);
  return z < 0 ? [byte((1 - Math.abs(b)) * sign(a)), byte((1 - Math.abs(a)) * sign(b))] : [byte(a), byte(b)];
}
export function fromOctahedral(a: number, b: number): [number, number, number] {
  let [x, y] = [a / 127, b / 127];
  const z = 1 - Math.abs(x) - Math.abs(y), fold = Math.max(-z, 0);
  x -= x < 0 ? -fold : fold;
  y -= y < 0 ? -fold : fold;
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

/** What is wrong with a tile, null when it is one. */
export function wrongWith(t: RoadTile): string | null {
  const whole = (x: number, lo: number, hi: number) => Number.isInteger(x) && x >= lo && x <= hi, u16 = (x: number) => whole(x, 0, 65_535);
  if (!whole(t.zoom, 0, 24) || !whole(t.x, 0, 2 ** t.zoom - 1) || !whole(t.y, 0, 2 ** t.zoom - 1)) return "the tile is outside its zoom";
  if (!whole(t.base, -(2 ** 31), 2 ** 31 - 1)) return "its base height is not whole centimetres";
  for (const [i, s] of t.styles.entries()) if (![s.widthMM, s.dashCM, s.gapCM, s.pairMM].every(u16) || s.widthMM === 0 || (s.dashCM === 0) !== (s.gapCM === 0)) return `style ${i}: its sizes are not a line's`;
  for (const o of t.objects) {
    const n = o.places.length / 3, deck = o.kind === 0, wrong = (what: string) => `${o.id}: ${what}`;
    if (!objectKinds[o.kind] || !whole(o.level, -128, 127)) return wrong("no kind or level there is");
    if (!whole(n, 0, most.vertices) || !o.places.every(u16)) return wrong(`${n} vertices, or one past the tile's grid or heights`);
    if (o.normals.length !== n * 2 || o.uv.length !== (deck ? n * 2 : 0) || !o.uv.every(Number.isFinite)) return wrong("its normals or its u and v are not its vertices'");
    if (o.indices.length % 3 || !o.indices.every((i) => whole(i, 0, n - 1))) return wrong("an index names a vertex there is not");
    if (o.lines.length > most.lines || o.marks.length > most.marks || o.hatches.length > most.hatches) return wrong(`${o.lines.length} lines, ${o.marks.length} marks and ${o.hatches.length} hatches, more than an object has`);
    if (!deck && o.lines.length + o.marks.length + o.hatches.length) return wrong("paint on what is no deck");
    for (const l of o.lines) if (!t.styles[l.style] || ![l.v0, l.v1, l.u0, l.u1, l.phase].every(Number.isFinite) || Math.fround(l.v0) >= Math.fround(l.v1)) return wrong("a line that is no run of a style there is");
    for (const m of o.marks) if (!Object.values(markCodes).includes(m.kind as 0) || ![m.u, m.v, m.turn, m.width, m.length, m.step].every(Number.isFinite) || m.width <= 0 || m.length <= 0 || m.step < 0) return wrong("a mark whose sizes are not a figure's");
    for (const h of o.hatches) if (h.ring.length < 3 || h.ring.length > most.hatchPoints || ![h.stripe, h.gap, h.turn, ...h.ring.flat()].every(Number.isFinite) || h.stripe <= 0 || h.gap < 0) return wrong(`a hatch of ${h.ring.length} points, or not stripes in a ring`);
    if (o.shadow && (o.shadow.indices.length % 3 || !o.shadow.places.every(u16) || !o.shadow.indices.every((i) => whole(i, 0, o.shadow!.places.length / 3 - 1)))) return wrong("its shadow's mesh is not one");
  }
  return null;
}

class Writer {
  private bytes = new Uint8Array(1 << 16);
  private view = new DataView(this.bytes.buffer);
  length = 0;
  private put(size: number, set: (at: number) => void): void {
    if (this.length + size > this.bytes.length) {
      const more = new Uint8Array(this.bytes.length * 2);
      more.set(this.bytes);
      this.bytes = more;
      this.view = new DataView(more.buffer);
    }
    set(this.length);
    this.length += size;
  }
  u8 = (...all: number[]) => { for (const x of all) this.put(1, (at) => this.view.setUint8(at, x & 255)); };
  u16 = (...all: number[]) => { for (const x of all) this.put(2, (at) => this.view.setUint16(at, x, true)); };
  u32 = (...all: number[]) => { for (const x of all) this.put(4, (at) => this.view.setUint32(at, x, true)); };
  i32 = (x: number) => this.put(4, (at) => this.view.setInt32(at, x, true));
  f32 = (...all: number[]) => { for (const x of all) this.put(4, (at) => this.view.setFloat32(at, x, true)); };
  get done(): Uint8Array { return this.bytes.slice(0, this.length); }
}

export function encodeRoadTile(t: RoadTile): Uint8Array {
  const wrong = wrongWith(t);
  if (wrong) throw new Error(`road tile ${t.zoom}/${t.x}/${t.y}: ${wrong}`);
  const w = new Writer(), sum = (f: (o: TileObject) => number, of = t.objects) => of.reduce((n, o) => n + f(o), 0);
  const vertices = (o: TileObject) => o.places.length / 3, decks = t.objects.filter((o) => o.kind === 0), plain = t.objects.filter((o) => o.kind !== 0);
  w.u8(0x49, 0x4d, 0x52, 0x44);
  w.u32(1, t.zoom, t.x, t.y);
  w.i32(t.base);
  w.u32(t.objects.length, sum(vertices, decks), sum(vertices, plain), sum((o) => o.indices.length), sum((o) => (o.shadow?.places.length ?? 0) / 3), sum((o) => o.shadow?.indices.length ?? 0), sum((o) => o.lines.length), sum((o) => o.marks.length));
  w.u16(t.styles.length, sum((o) => o.hatches.length));
  for (const s of t.styles) { w.u8(s.colour, 0); w.u16(s.widthMM, s.dashCM, s.gapCM, s.pairMM); }
  const at = { deck: 0, plain: 0, index: 0, line: 0, mark: 0, hatch: 0, shadow: 0 };
  for (const o of t.objects) {
    const id = new TextEncoder().encode(o.id), n = vertices(o), first = o.kind === 0 ? "deck" : "plain", cast = o.shadow?.indices.length ?? 0;
    w.u16(id.length); w.u8(...id);
    w.u32(o.fragment);
    w.u8(o.kind, o.level, (o.shadow ? 1 : 0) | (o.takesShadows ? 2 : 0), o.material);
    w.u32(at[first], n, at.index, o.indices.length, at.line);
    w.u16(o.lines.length, o.marks.length);
    w.u32(at.mark, at.hatch);
    w.u16(o.hatches.length, 0);
    w.u32(at.shadow, cast);
    at[first] += n; at.index += o.indices.length; at.line += o.lines.length; at.mark += o.marks.length; at.hatch += o.hatches.length; at.shadow += cast;
  }
  for (const o of t.objects) for (const l of o.lines) { w.u16(l.style, 0); w.f32(l.v0, l.v1, l.u0, l.u1, l.phase); }
  for (const o of t.objects) for (const m of o.marks) { w.u8(m.kind, m.detail, m.colour, 0); w.f32(m.u, m.v, m.turn, m.width, m.length, m.step); }
  for (const o of t.objects) for (const h of o.hatches) { w.u8(h.colour, h.ring.length); w.u16(0); w.f32(h.stripe, h.gap, h.turn, ...h.ring.flat()); }
  for (const list of [decks, plain]) for (const o of list) for (let k = 0; k < vertices(o); k++) {
    w.u16(o.places[k * 3]!, o.places[k * 3 + 1]!, o.places[k * 3 + 2]!);
    w.u8(o.normals[k * 2]!, o.normals[k * 2 + 1]!);
    if (o.kind === 0) w.f32(o.uv[k * 2]!, o.uv[k * 2 + 1]!);
  }
  for (const o of t.objects) for (const i of o.indices) w.u16(i);
  for (const o of t.objects) for (let k = 0; k < (o.shadow?.places.length ?? 0); k += 3) w.u16(o.shadow!.places[k]!, o.shadow!.places[k + 1]!, o.shadow!.places[k + 2]!, 0);
  let base = 0;
  for (const o of t.objects) if (o.shadow) { for (const i of o.shadow.indices) w.u32(base + i); base += o.shadow.places.length / 3; }
  return w.done;
}

/** A tile read back, whole and checked. Its objects' vertices, indices and shadows are to lie in the objects' order, as `encodeRoadTile` and the core's builder write them. */
export function decodeRoadTile(bytes: Uint8Array): RoadTile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  const take = (n: number) => { if (p + n > bytes.length) throw new Error("a road tile cut short"); p += n; return p - n; };
  const many = <T>(n: number, one: () => T): T[] => Array.from({ length: n }, one);
  const u8 = () => view.getUint8(take(1)), i8 = () => view.getInt8(take(1)), u16 = () => view.getUint16(take(2), true), u32 = () => view.getUint32(take(4), true), f32 = () => view.getFloat32(take(4), true);
  if (many(4, u8).join() !== "73,77,82,68") throw new Error("not a road tile");
  const version = u32();
  if (version !== 1) throw new Error(`a road tile of version ${version}`);
  const zoom = u32(), x = u32(), y = u32(), base = view.getInt32(take(4), true);
  const [objectCount, deckCount, plainCount, indexCount, shadowCount, shadowIndexCount, lineCount, markCount] = many(8, u32) as [number, number, number, number, number, number, number, number];
  const styleCount = u16(), hatchCount = u16();
  const styles = many(styleCount, () => { const colour = u8(); u8(); return { colour, widthMM: u16(), dashCM: u16(), gapCM: u16(), pairMM: u16() }; });
  const heads = many(objectCount, () => {
    const at = take(u16()), id = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(at, p)), fragment = u32(), kind = u8(), level = i8(), flags = u8(), material = u8();
    const [firstVertex, vertices, firstIndex, indices, firstLine] = many(5, u32) as [number, number, number, number, number], lines = u16(), marks = u16(), firstMark = u32(), firstHatch = u32(), hatches = u16();
    u16();
    return { id, fragment, kind, level, flags, material, firstVertex, vertices, firstIndex, indices, firstLine, lines, marks, firstMark, firstHatch, hatches, firstShadow: u32(), shadow: u32() };
  });
  const lines = many(lineCount, () => { const style = u16(); u16(); return { style, v0: f32(), v1: f32(), u0: f32(), u1: f32(), phase: f32() }; });
  const marks = many(markCount, () => { const kind = u8(), detail = u8(), colour = u8(); u8(); return { kind, detail, colour, u: f32(), v: f32(), turn: f32(), width: f32(), length: f32(), step: f32() }; });
  const hatches = many(hatchCount, () => { const colour = u8(), points = u8(); u16(); return { colour, stripe: f32(), gap: f32(), turn: f32(), ring: many(points, () => [f32(), f32()] as const) }; });
  const vertex = (deck: boolean) => ({ place: [u16(), u16(), u16()], normal: [i8(), i8()], uv: deck ? [f32(), f32()] : [] });
  const deck = many(deckCount, () => vertex(true)), plain = many(plainCount, () => vertex(false)), indices = many(indexCount, u16);
  const shadows = many(shadowCount, () => { const place = [u16(), u16(), u16()]; u16(); return place; }), shadowIndices = many(shadowIndexCount, u32);
  if (p !== bytes.length) throw new Error("bytes after a road tile's end");
  let shadowBase = 0;
  const objects = heads.map((h): TileObject => {
    const mine = (h.kind === 0 ? deck : plain).slice(h.firstVertex, h.firstVertex + h.vertices), cast = shadowIndices.slice(h.firstShadow, h.firstShadow + h.shadow), end = cast.reduce((n, i) => Math.max(n, i + 1), shadowBase);
    const shadow = h.flags & 1 ? { places: shadows.slice(shadowBase, end).flat(), indices: cast.map((i) => i - shadowBase) } : null;
    if (shadow) shadowBase = end;
    return {
      id: h.id, fragment: h.fragment, kind: h.kind, level: h.level, takesShadows: (h.flags & 2) !== 0, material: h.material, shadow,
      places: mine.flatMap((v) => v.place), normals: mine.flatMap((v) => v.normal), uv: mine.flatMap((v) => v.uv), indices: indices.slice(h.firstIndex, h.firstIndex + h.indices),
      lines: lines.slice(h.firstLine, h.firstLine + h.lines), marks: marks.slice(h.firstMark, h.firstMark + h.marks), hatches: hatches.slice(h.firstHatch, h.firstHatch + h.hatches),
    };
  });
  const tile = { zoom, x, y, base, styles, objects }, wrong = wrongWith(tile);
  if (wrong) throw new Error(`road tile ${zoom}/${x}/${y}: ${wrong}`);
  return tile;
}
