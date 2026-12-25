// The palette of a building's place: the colours the site gives (`cli/Site.ts`), and every tone derived from
// them (a wall's lit, side and shade, its window reveals and glass), in the order of the texture's cells. No
// colour is kept in this repository: the site is the one place they are changed in.

export type Colour = readonly [name: string, hex: string];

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
/** A landmark's window has a darker rim. */
const landmarkReveal = 0.72;

/** A palette as the site gives it, whole: each group's colours in the order of their cells. */
export interface PaletteFile {
  name: string;
  /** The roads and ground, the roofs and the rim of an edge. */
  base: Colour[];
  walls: Colour[];
  props: Colour[];
  /** The colours a model may be of, tinted glass among them. */
  landmark: Colour[];
  /** The map's own two kinds of glass, lm_glass and lm_sky_glass. */
  glass: Colour[];
  /** The pane of a window in a wall. */
  pane: string;
}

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

const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v);

export class Palette {
  /** The compass bearing the sun comes from. */
  static readonly sunFrom = 225.0;
  /** Glass, for a modern building: not sided like a wall, flat. */
  static readonly glassColours: readonly string[] = ["lm_glass", "lm_sky_glass"];
  /**
   * Whether a colour is glass: the map's own two, and the tinted ones, named `lm_glass_<tint>`.
   */
  static isGlass(name: string): boolean {
    return name === "lm_glass" || name === "lm_sky_glass" || name.startsWith("lm_glass_");
  }

  readonly name: string;
  readonly base: readonly Colour[];
  readonly walls: readonly Colour[];
  readonly props: readonly Colour[];
  /** The colours a model may be of, but for the map's own two kinds of glass. */
  readonly landmark: readonly Colour[];
  /** Every colour by name, in cell order. */
  readonly all: readonly Colour[];
  readonly names: ReadonlySet<string>;
  private readonly hexByName: ReadonlyMap<string, string>;

  private constructor(private readonly file: PaletteFile) {
    this.name = file.name;
    this.base = file.base;
    this.walls = file.walls;
    this.props = file.props;
    this.landmark = file.landmark;
    this.all = this.derive();
    this.names = new Set(this.all.map((c) => c[0]));
    const byName = new Map<string, string>();
    for (const [n, h] of this.all) if (!byName.has(n)) byName.set(n, h);
    this.hexByName = byName;
  }

  /** The palette of what the site answered. Throws for one that is not whole: a model in made-up colours is worse than none. */
  static from(given: unknown): Palette {
    const o = (given ?? {}) as Record<string, unknown>;
    const group = (key: string): Colour[] => {
      const list = o[key];
      if (!Array.isArray(list) || list.length === 0 || !list.every((c) => Array.isArray(c) && c.length === 2 && typeof c[0] === "string" && isHex(c[1]))) throw new Error(`The site's palette has no colours of "${key}" that read.`);
      return list.map((c) => [c[0], c[1]] as const);
    };
    const file: PaletteFile = { name: String(o["name"] ?? ""), base: group("base"), walls: group("walls"), props: group("props"), landmark: group("landmark"), glass: group("glass"), pane: String(o["pane"]) };
    if (!isHex(file.pane)) throw new Error("The site's palette has no colour of a window's pane.");
    const palette = new Palette(file);
    for (const name of ["rim", "roof", ...Palette.glassColours]) if (!palette.hex(name)) throw new Error(`The site's palette has no colour "${name}".`);
    return palette;
  }

  /** This palette with a building's own colours (`OwnColours.ts`) after its others. */
  with(own: readonly Colour[]): Palette {
    if (own.length === 0) return this;
    const names = new Set(own.map((c) => c[0]));
    return new Palette({ ...this.file, landmark: [...this.file.landmark.filter((c) => !names.has(c[0])), ...own] });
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
    const roof = this.base.find((c) => c[0] === "roof")?.[1];
    if (roof) for (const [side, f] of roofSides) out.push([`roof.${side}`, tone(roof, f)]);
    for (const [name, hex] of this.props) {
      for (const [side, f] of sides) out.push([`${name}.${side}`, tone(hex, f)]);
    }
    for (const [name, hex] of this.landmark) {
      // A palette's tinted glass is flat, as glass is.
      if (Palette.isGlass(name)) continue;
      for (const [side, f] of sides) {
        out.push([`${name}.${side}`, tone(hex, f)]);
        out.push([`${name}.reveal.${side}`, tone(tone(hex, landmarkReveal), f)]);
        out.push([`${name}.glass.${side}`, tone(this.file.pane, f)]);
      }
    }
    out.push(...this.file.glass);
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
    if (parts.includes("glass")) hex = lm ? this.file.pane : tone(hex, [glass * 0.92, glass * 0.96, glass * 1.12]);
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
}
