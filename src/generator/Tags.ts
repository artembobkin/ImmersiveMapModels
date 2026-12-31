// OSM tag values read.

/** A length in metres from an OSM value ("12", "12.5 m", "3,5"), or undefined. */
export function osmLength(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  let text = value.replace(/^[ \t]+|[ \t]+$/g, "").toLowerCase().replaceAll(",", ".");
  for (const unit of ["m", "meters", "metres"]) {
    if (text.endsWith(unit)) text = text.slice(0, -unit.length).replace(/^[ \t]+|[ \t]+$/g, "");
  }
  // A decimal or hexadecimal float, nothing around it.
  if (!/^[+-]?(\d+\.?\d*([e][+-]?\d+)?|\.\d+([e][+-]?\d+)?|0x[0-9a-f]+(\.[0-9a-f]*)?(p[+-]?\d+)?|inf|infinity|nan)$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}
