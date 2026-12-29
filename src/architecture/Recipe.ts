// The .nyc language is data. Only the calls below exist. A file is never
// evaluated as JavaScript, even when it came straight from an agent.
const kinds = ["tenement", "brownstone", "loft"] as const;
const tints = ["auto", "clay", "cherry", "cocoa", "sand", "cream", "sage", "slate"] as const;
const windows = ["sash", "arch", "factory"] as const;
const cornices = ["brackets", "steps", "plain"] as const;
const awnings = ["jade", "tomato", "honey", "blue", "none"] as const;
const doors = ["left", "right"] as const;
const equipment = ["bulkhead", "tank", "chimney"] as const;
type Kind = typeof kinds[number];
type Wall = { surface: "brick" | "stone"; tint: typeof tints[number] };
type Ground = { kind: "shop" | "stoop" | "lobby"; door: typeof doors[number]; awning: typeof awnings[number] };

export interface Style {
  kind: Kind;
  wall: Wall;
  street: { window: typeof windows[number]; bays: "auto" | number };
  ground: Ground;
  escape: "left" | "center" | "right" | "none";
  cornice: typeof cornices[number];
  roof: readonly (typeof equipment[number])[];
  sides: "blank" | "windows";
}

export interface Lot {
  id: string;
  recipe: string;
  style: Style;
  width: number;
  depth: number;
  floors: number;
  /** Metres before this box, in street order. */
  gap: number;
  /** Number of upper floors set back from the street. */
  step: number;
}

export const presets: Record<Kind, Style> = {
  tenement: {
    kind: "tenement", wall: { surface: "brick", tint: "auto" }, street: { window: "sash", bays: "auto" },
    ground: { kind: "shop", door: "left", awning: "jade" }, escape: "center", cornice: "brackets", roof: ["bulkhead", "tank"], sides: "blank",
  },
  brownstone: {
    kind: "brownstone", wall: { surface: "stone", tint: "cocoa" }, street: { window: "arch", bays: "auto" },
    ground: { kind: "stoop", door: "right", awning: "none" }, escape: "none", cornice: "steps", roof: ["chimney"], sides: "blank",
  },
  loft: {
    kind: "loft", wall: { surface: "brick", tint: "cream" }, street: { window: "factory", bays: "auto" },
    ground: { kind: "lobby", door: "left", awning: "none" }, escape: "none", cornice: "plain", roof: ["bulkhead"], sides: "windows",
  },
};

/** One versioned street of boxes. Limits bound a bad recipe before any mesh allocation. */
export function readStreet(source: string, surveyed = false): Lot[] {
  if (source.length > 64_000) throw new Error("A NYC recipe can be at most 64000 characters.");
  const tokens = source.matchAll(/\s+|\/\/[^\r\n]*|"[a-zA-Z0-9_-]*"|[a-zA-Z_]\w*|\d+(?:\.\d+)?|./gu);
  let word = "", offset = 0;
  function next(): void {
    for (const token of tokens) {
      if (/^\s|^\/\//.test(token[0])) continue;
      word = token[0];
      offset = token.index;
      return;
    }
    word = "";
    offset = source.length;
  }
  function fail(message: string): never {
    const head = source.slice(0, offset);
    throw new Error(`NYC ${head.split("\n").length}:${offset - head.lastIndexOf("\n")}: ${message} (at ${word || "end of recipe"})`);
  }
  const take = (value: string) => {
    if (word !== value) return false;
    next();
    return true;
  };
  const expect = (value: string) => { if (!take(value)) fail(`expected ${value}`); };
  function choice<T extends string>(allowed: readonly T[], quoted = true): T {
    const found = allowed.find((s) => word === (quoted ? JSON.stringify(s) : s));
    if (found === undefined) fail("expected " + allowed.map((s) => quoted ? JSON.stringify(s) : s).join(" or "));
    next();
    return found;
  }
  function name(): string {
    if (!/^"[a-z][a-z0-9_-]{0,47}"$/.test(word)) fail("use a double-quoted name of 1-48 letters a-z, digits, - or _, starting with a letter");
    const result = word.slice(1, -1);
    next();
    return result;
  }
  function number(min: number, max: number, whole = false): number {
    const n = Number(word);
    if (!/^\d/.test(word) || n < min || n > max || (whole && !Number.isInteger(n))) fail(`expected ${whole ? "an integer" : "a number"} from ${min} to ${max}`);
    next();
    return n;
  }
  function fields(read: Record<string, () => void>) {
    const seen = new Set<string>();
    expect("{");
    while (!take("}")) {
      if (!Object.hasOwn(read, word)) fail(`expected one of ${Object.keys(read).join(", ")}`);
      const key = word;
      if (seen.has(key)) fail("duplicate field");
      seen.add(key);
      next();
      expect(":");
      read[key]!();
      if (!take(",")) { expect("}"); break; }
    }
  }
  function style(kind: Kind): Style {
    const s = { ...presets[kind] };
    fields({
      wall() {
        const surface = choice(["brick", "stone"], false);
        expect("(");
        s.wall = { surface, tint: choice(tints) };
        expect(")");
      },
      street() {
        expect("facade"); expect("(");
        const window = choice(windows);
        s.street = { window, bays: take(",") && !take('"auto"') ? number(2, 14, true) : "auto" };
        expect(")");
      },
      ground() {
        const kind = choice(["shop", "stoop", "lobby"], false);
        expect("(");
        const door = choice(doors);
        s.ground = { kind, door, awning: kind === "shop" && take(",") ? choice(awnings) : "none" };
        expect(")");
      },
      escape() { s.escape = choice(["left", "center", "right", "none"]); },
      cornice() { s.cornice = choice(cornices); },
      roof() {
        expect("flat"); expect("(");
        const items: Style["roof"][number][] = [];
        if (!take(")")) {
          do {
            const item = choice(equipment);
            if (items.includes(item)) fail(`duplicate roof item ${item}`);
            items.push(item);
          } while (take(","));
          expect(")");
        }
        s.roof = items;
      },
      sides() { s.sides = choice(["blank", "windows"]); },
    });
    return s;
  }
  const styles = new Map<string, Style>(Object.entries(presets));
  const lots: Lot[] = [];
  next();
  expect("nyc"); expect("("); expect("1"); expect(")"); take(";");
  while (word) {
    const op = choice(["recipe", "box"], false);
    expect("(");
    const id = name();
    expect(",");
    if (op === "recipe") {
      if (styles.has(id)) fail(`recipe ${id} already exists`);
      const kind = choice(kinds);
      expect(",");
      styles.set(id, style(kind));
    } else {
      const limit = surveyed ? 48 : 12;
      if (lots.length >= limit) fail("at most " + limit + " houses");
      if (lots.some((l) => l.id === id)) fail(`duplicate box ${id}`);
      const recipe = name(), s = styles.get(recipe);
      if (!s) fail(`unknown recipe ${recipe}, declare it before use`);
      expect(",");
      const lot: Lot = { id, recipe, style: s, width: 0, depth: 0, floors: 0, gap: 0, step: 0 };
      fields({
        width() { lot.width = number(6, 32); },
        depth() { lot.depth = number(8, 32); },
        floors() { lot.floors = number(2, 10, true); },
        gap() { lot.gap = number(0, 12); },
        step() { lot.step = number(0, 3, true); },
      });
      if (!lot.width || !lot.depth || !lot.floors) fail(`${id} needs width, depth and floors`);
      if (lot.gap && (lots.length === 0 || lot.gap < 1)) fail("gap needs a preceding house and at least one metre");
      if (lot.step > lot.floors - 2) fail("a setback needs at least two floors below it");
      if (lot.step && s.escape !== "none") fail("a fire escape needs a continuous street wall, remove step or set escape to \"none\"");
      lots.push(lot);
    }
    expect(")"); take(";");
  }
  if (!lots.length) fail("give at least one box");
  return lots;
}
