// The style's palette, TileKit's `Palette` as a value: the default colours
// by group, the colours a palette file sets over them and the landmark
// colours it adds, and every tone derived from them (a wall's lit, side and
// shade, its window reveals and glass), in the order of the texture's cells.
// No global state: `Palette.from(file)` makes one, and the generator, the
// renders and the archive are handed it. `Palette.File` is read and written
// as the editor's `config/palettes/<name>.json`, byte for byte.

import { foundationPretty } from "../generator/Format.ts";

export type Colour = readonly [name: string, hex: string];

/** The roads and ground, kept so every other colour's cell stays where it was. */
const base: Colour[] = [
  ["asphalt", "#6E6A7D"], ["kerb", "#A6A3B1"], ["marking", "#ECE8E1"], ["marking_yellow", "#E8C24A"],
  ["pavement", "#C9C4C7"], ["paving", "#DDD6D0"], ["paving_edge", "#C3BAB4"], ["sett", "#9B9691"],
  ["sett_edge", "#86817D"], ["grass", "#8CC56B"], ["crown_a", "#5DAE4B"], ["crown_b", "#7BC25A"],
  ["crown_c", "#4C9A45"], ["crown_a_shade", "#4A9440"], ["crown_b_shade", "#62A84A"],
  ["crown_c_shade", "#3D7F3A"], ["trunk", "#8A5A3C"],
  ["roof", "#7F8AA6"], ["roof_flat", "#9AA2B8"], ["rim", "#F6EEDF"], ["plinth", "#A0958F"],
  ["earth", "#A69886"], ["lamp_light", "#F7EDCB"],
  ["clay", "#E6E0D6"], ["clay_roof", "#C9C1B5"],
];

/** Walls: the plaster family, brick, modern, and a plain box. */
const walls: Colour[] = [
  ["plaster_a", "#EFD3A1"], ["plaster_b", "#E9C48C"], ["plaster_c", "#F2DDB8"], ["brick", "#C8735A"],
  ["modern", "#D9D6D0"], ["box", "#D4D0CA"],
];

/** The things of a construction site and the street, sided like walls. */
const props: Colour[] = [
  ["fence", "#5E8B78"], ["fence_post", "#45695B"], ["fence_rail", "#ECE9E1"], ["crane", "#F2B53A"],
  ["machine", "#EE9F32"], ["machine_dark", "#4B4752"], ["cabin", "#4F84C4"], ["cabin_b", "#E6E3DD"],
  ["cab_glass", "#6E8DA6"], ["concrete", "#B3AEA8"], ["sand", "#D9B57C"], ["frame", "#5B5E6C"],
  ["sign", "#3D6FB8"], ["bench", "#9A6E4A"], ["soil", "#8E7D6B"], ["gravel", "#A3A2A6"], ["pipe", "#6C7A8E"],
  ["pallet", "#B48C5F"],
];

/** The landmarks' own colours, sided like walls, with window tones. */
const landmark: Colour[] = [
  ["lm_white", "#EEE8DC"], ["lm_cream", "#E8D6B2"], ["lm_ochre", "#E3BE7E"], ["lm_red", "#AA6152"],
  ["lm_rose", "#D39A8A"], ["lm_green", "#5E8C74"], ["lm_dark_green", "#3E5E52"], ["lm_gold", "#D8A93F"],
  ["lm_stone", "#ABA7A3"], ["lm_dark", "#4B4752"], ["lm_roof", "#CBC5BC"],
];

type Factors = readonly [number, number, number];

/** The side of a building facing the sun is lighter and warmer, the far side darker and cooler. */
const sides: (readonly [string, Factors])[] = [
  ["lit", [1.03, 1.0, 0.97]], ["side", [0.91, 0.91, 0.93]], ["shade", [0.8, 0.81, 0.88]],
];
const roofSides: (readonly [string, Factors])[] = [
  ["lit", [1.08, 1.08, 1.06]], ["side", [1.0, 1.0, 1.0]], ["shade", [0.9, 0.9, 0.95]],
];
/** A window's reveals and glass against its wall. */
const reveal = 0.82;
const glass = 0.52;
/** A landmark's window: a light pane of sky in a darker rim. */
const landmarkGlass = "#D3E4F0";
const landmarkReveal = 0.72;

/** What a palette file holds: `{"name", "colours", "landmark_extra"}`. */
export interface PaletteFile {
  name: string;
  colours: Record<string, string>;
  extra: Colour[];
}

const note = "A palette of the editor's Style view: the colours set over its defaults by name, and the landmark colours added.";

/** A hex colour's channels, 0 for what does not read. */
export function rgb(hex: string): [number, number, number] {
  const h = hex.startsWith("#") ? hex.slice(1) : hex;
  const v = /^[+-]?[0-9a-fA-F]+$/.test(h) ? parseInt(h, 16) : 0;
  const n = Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER ? v : 0;
  // Swift's shifts on an Int: two's complement for a negative value.
  const b = BigInt.asUintN(64, BigInt(n));
  return [Number((b >> 16n) & 255n), Number((b >> 8n) & 255n), Number(b & 255n)];
}

function hex2(v: number): string {
  return v.toString(16).toUpperCase().padStart(2, "0");
}

/** A colour scaled channel by channel, rounded half up and held at 255. */
export function tone(hex: string, f: Factors | number): string {
  const k: Factors = typeof f === "number" ? [f, f, f] : f;
  const [r, g, b] = rgb(hex);
  const c = (v: number, s: number) => Math.min(255, Math.floor(v * s + 0.5));
  return "#" + hex2(c(r, k[0])) + hex2(c(g, k[1])) + hex2(c(b, k[2]));
}

function validHex(v: string): boolean {
  // Swift's Int(_, radix: 16) takes a sign before the digits.
  return v.length === 7 && v.startsWith("#") && /^[+-]?[0-9a-fA-F]+$/.test(v.slice(1));
}

export class Palette {
  /** The groups of the colours that can be set: their names and defaults. */
  static readonly defaults: readonly { group: string; colours: readonly Colour[] }[] = [
    { group: "Roads and ground", colours: base },
    { group: "Walls", colours: walls },
    { group: "Props", colours: props },
    { group: "Landmarks", colours: landmark },
  ];
  /** The compass bearing the sun comes from. */
  static readonly sunFrom = 225.0;
  /** Glass, for a modern building: not sided like a wall, flat. */
  static readonly glassColours: readonly string[] = ["lm_glass", "lm_sky_glass"];
  /**
   * Whether a colour is glass: the two every palette has, and a palette's own tinted ones, named
   * `lm_glass_<tint>`.
   */
  static isGlass(name: string): boolean {
    return name === "lm_glass" || name === "lm_sky_glass" || name.startsWith("lm_glass_");
  }

  readonly name: string;
  readonly overrides: Readonly<Record<string, string>>;
  readonly extras: readonly Colour[];
  readonly base: readonly Colour[];
  readonly walls: readonly Colour[];
  readonly props: readonly Colour[];
  /** The landmark colours, the defaults' and the palette's own after them. */
  readonly landmark: readonly Colour[];
  /** Every colour by name, in cell order. */
  readonly all: readonly Colour[];
  readonly names: ReadonlySet<string>;
  private readonly hexByName: ReadonlyMap<string, string>;

  private constructor(colours: Record<string, string>, extra: readonly Colour[], name: string) {
    const overrides: Record<string, string> = {};
    for (const [k, v] of Object.entries(colours)) if (validHex(v)) overrides[k] = v;
    this.overrides = overrides;
    const known = new Set(Palette.defaults.flatMap((g) => g.colours.map((c) => c[0])));
    this.extras = extra.filter((c) => validHex(c[1]) && !known.has(c[0]) && c[0].startsWith("lm_"));
    this.name = name;
    const set = (table: readonly Colour[]): Colour[] => table.map((c) => [c[0], overrides[c[0]] ?? c[1]] as const);
    this.base = set(base);
    this.walls = set(walls);
    this.props = set(props);
    this.landmark = set([...landmark, ...this.extras]);
    this.all = this.derive();
    this.names = new Set(this.all.map((c) => c[0]));
    const byName = new Map<string, string>();
    for (const [n, h] of this.all) if (!byName.has(n)) byName.set(n, h);
    this.hexByName = byName;
  }

  /** The defaults alone, the editor's palette with no file. */
  static readonly standard: Palette = new Palette({}, [], "Common");

  /** A palette file's colours over the defaults, every tone derived again. */
  static from(file?: PaletteFile): Palette {
    if (!file) return Palette.standard;
    return new Palette(file.colours, file.extra, file.name);
  }

  private derive(): Colour[] {
    const out: Colour[] = [...this.base];
    const glassTint: Factors = [glass * 0.92, glass * 0.96, glass * 1.12];
    for (const [wall, hex] of this.walls) {
      for (const [side, f] of sides) {
        out.push([`${wall}.${side}`, tone(hex, f)]);
        out.push([`${wall}.reveal.${side}`, tone(tone(hex, reveal), f)]);
        out.push([`${wall}.glass.${side}`, tone(tone(hex, glassTint), f)]);
      }
    }
    const roof = this.base.find((c) => c[0] === "roof")?.[1] ?? "#7F8AA6";
    for (const [side, f] of roofSides) out.push([`roof.${side}`, tone(roof, f)]);
    for (const [name, hex] of this.props) {
      for (const [side, f] of sides) out.push([`${name}.${side}`, tone(hex, f)]);
    }
    for (const [name, hex] of this.landmark) {
      // A palette's tinted glass is flat, as glass is.
      if (Palette.isGlass(name)) continue;
      for (const [side, f] of sides) {
        out.push([`${name}.${side}`, tone(hex, f)]);
        out.push([`${name}.reveal.${side}`, tone(tone(hex, landmarkReveal), f)]);
        out.push([`${name}.glass.${side}`, tone(landmarkGlass, f)]);
      }
    }
    out.push(["lm_glass", "#7E9DB0"]);
    out.push(["lm_sky_glass", "#4E92D6"]);
    for (const c of this.landmark) if (Palette.isGlass(c[0])) out.push(c);
    return out;
  }

  /** A colour's hex by its name: a cell's, or a tone's family ("lm_cream.reveal": its side tone). */
  hex(name: string): string | undefined {
    return this.hexByName.get(name) ?? this.hexByName.get(name + ".side") ?? this.hexByName.get(name + ".lit");
  }

  /** A colour's hex by any name the build uses: a sided name without its side is the plain tone. */
  hexAny(name: string): string | undefined {
    const direct = this.hexByName.get(name);
    if (direct) return direct;
    const parts = name.split(".").filter((p) => p.length > 0);
    const first = parts[0];
    if (first === undefined) return undefined;
    const table = [...this.walls, ...this.props, ...this.landmark, ...this.base];
    let hex = table.find((c) => c[0] === first)?.[1];
    if (hex === undefined) return this.hex(name);
    const lm = this.landmark.some((c) => c[0] === first);
    if (parts.includes("reveal")) hex = tone(hex, lm ? landmarkReveal : reveal);
    if (parts.includes("glass")) hex = lm ? landmarkGlass : tone(hex, [glass * 0.92, glass * 0.96, glass * 1.12]);
    return hex;
  }

  /** A sided name without its side: "lm_cream.lit" is "lm_cream". */
  static plain(name: string): string {
    for (const side of ["lit", "side", "shade"]) if (name.endsWith("." + side)) return name.slice(0, -(side.length + 1));
    return name;
  }

  /** Which side of the sun a face looks to, from its normal in plan. */
  static side(nx: number, ny: number): string {
    const l = Math.hypot(nx, ny);
    if (l < 1e-6) return "lit";
    const b = (Palette.sunFrom * Math.PI) / 180;
    const d = (nx * Math.sin(b) + ny * Math.cos(b)) / l;
    return d > 0.35 ? "lit" : d < -0.35 ? "shade" : "side";
  }

  /** This palette as its file. */
  file(): PaletteFile {
    return { name: this.name, colours: { ...this.overrides }, extra: [...this.extras] };
  }

  /** A palette file read from its JSON text, undefined when it does not read. */
  static readFile(text: string, fallbackName: string): PaletteFile | undefined {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return undefined;
    }
    if (!json || typeof json !== "object" || Array.isArray(json)) return undefined;
    const o = json as Record<string, unknown>;
    // As the Swift casts: a part of the wrong type reads as missing.
    const extraRaw = o["landmark_extra"];
    const extra: Colour[] = [];
    if (Array.isArray(extraRaw) && extraRaw.every((e) => Array.isArray(e) && e.every((s) => typeof s === "string"))) {
      for (const e of extraRaw as string[][]) if (e.length === 2) extra.push([e[0]!, e[1]!]);
    }
    const coloursRaw = o["colours"];
    const colours: Record<string, string> = {};
    if (coloursRaw && typeof coloursRaw === "object" && !Array.isArray(coloursRaw)) {
      const entries = Object.entries(coloursRaw as Record<string, unknown>);
      if (entries.every(([, v]) => typeof v === "string")) for (const [k, v] of entries) colours[k] = v as string;
    }
    const name = typeof o["name"] === "string" ? (o["name"] as string) : fallbackName;
    return { name, colours, extra };
  }

  /** A palette file's JSON text, as the editor writes it (pretty, keys sorted, its note). */
  static writeFile(file: PaletteFile): string {
    return foundationPretty({
      name: file.name,
      colours: file.colours,
      landmark_extra: file.extra.map((c) => [c[0], c[1]]),
      note,
    });
  }

  /** The file a tile remembers its palette in, `{"name"}`, as the editor writes it. */
  static writeTileFile(name: string): string {
    return foundationPretty({ name, note: "The palette this tile is built and modelled with, of config/palettes." });
  }
}
