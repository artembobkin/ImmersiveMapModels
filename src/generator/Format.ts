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
