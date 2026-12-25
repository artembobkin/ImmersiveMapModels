// Numbers and strings written as the Swift original writes them, so the
// messages, summaries and files read the same byte for byte: printf's
// "%.Nf" (ties of an exact half to even), Swift's Double description
// ("8.0", "1e-05"), Foundation's "%.17g" of JSONEncoder, and
// JSONSerialization's string escaping ("/" written "\/").

/** printf's "%.Nf". */
export function fixed(x: number, digits: number): string {
  if (!Number.isFinite(x)) return Number.isNaN(x) ? "nan" : x > 0 ? "inf" : "-inf";
  if (Object.is(x, -0)) return digits > 0 ? "-0." + "0".repeat(digits) : "-0";
  // Only with no decimals can a double be exactly half way (a half with a
  // factor of five in its denominator is never a binary fraction), and
  // printf takes it to the even neighbour where toFixed goes up.
  if (digits === 0 && Math.abs(x % 1) === 0.5) {
    const lo = Math.floor(x);
    const n = lo % 2 === 0 ? lo : lo + 1;
    return n === 0 && x < 0 ? "-0" : String(n);
  }
  return x.toFixed(digits);
}

/** Pads an exponent to two digits as C does: e-5 is e-05. */
function cExponent(s: string): string {
  return s.replace(/e([+-])(\d)$/, "e$10$2");
}

/** Swift's description of a Double: "3.0", "0.1", "1e-05", "1e+16". */
export function swiftDouble(x: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const a = Math.abs(x);
  if (a < 1e-4 || a >= 2 ** 53) {
    // Exponential, shortest digits, at least two in the exponent.
    let s = x.toExponential();
    s = s.replace(/e\+?/, (m) => (m === "e+" ? "e+" : "e"));
    return cExponent(s);
  }
  const s = String(x);
  return s.includes(".") || s.includes("e") ? s : s + ".0";
}

/** C's "%.17g", as Foundation's JSON writers print a double. */
export function g17(x: number): string {
  if (!Number.isFinite(x)) return String(x);
  if (x === 0) return Object.is(x, -0) ? "-0" : "0";
  // The exponent after rounding to 17 digits.
  const e = Number(x.toExponential(16).split("e")[1]);
  if (e < -4 || e >= 17) {
    let [m, ex] = x.toExponential(16).split("e") as [string, string];
    if (m.includes(".")) m = m.replace(/0+$/, "").replace(/\.$/, "");
    const sign = ex.startsWith("-") ? "-" : "+";
    const digits = ex.replace(/^[+-]/, "");
    return `${m}e${sign}${digits.length < 2 ? "0" + digits : digits}`;
  }
  let s = x.toPrecision(17);
  if (s.includes("e")) {
    // toPrecision switches to exponents earlier than %g for small numbers.
    s = x.toFixed(Math.max(0, 16 - e));
  }
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s;
}

/** A string as JSONSerialization writes it: quoted, "/" escaped. */
export function foundationString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "/") out += "\\/";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\b") out += "\\b";
    else if (ch === "\f") out += "\\f";
    else if (c < 0x20) out += "\\u" + c.toString(16).padStart(4, "0");
    else out += ch;
  }
  return out + '"';
}

/** A number as JSONEncoder writes it: "%.17g" up to macOS 15's Foundation,
 * the shortest digits that read back (and an integer without ".0") since
 * swift-foundation's. The editor's files have both. */
export type NumberStyle = "shortest" | "g17";

function jsonNumber(x: number, style: NumberStyle): string {
  if (style === "g17") return g17(x);
  if (Number.isInteger(x) && Math.abs(x) < 2 ** 53) return Object.is(x, -0) ? "-0" : String(x);
  return swiftDouble(x);
}

/** A JSON value as JSONSerialization or JSONEncoder writes it pretty and
 * with its keys sorted: two spaces a level, "key" : value, an empty
 * container with an empty line in it. */
export function foundationPretty(value: unknown, indent = "", style: NumberStyle = "shortest"): string {
  const inner = indent + "  ";
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return foundationString(value);
  if (typeof value === "number") return jsonNumber(value, style);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) {
    if (value.length === 0) return `[\n\n${indent}]`;
    return "[\n" + value.map((v) => inner + foundationPretty(v, inner, style)).join(",\n") + "\n" + indent + "]";
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (entries.length === 0) return `{\n\n${indent}}`;
  return "{\n" + entries.map(([k, v]) => `${inner}${foundationString(k)} : ${foundationPretty(v, inner, style)}`).join(",\n") + "\n" + indent + "}";
}

