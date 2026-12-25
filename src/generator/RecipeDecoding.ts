// The recipe read as Swift's JSONDecoder reads `LandmarkRecipe`: every
// struct's keys in the order its fields are declared, an optional missing or
// null left out, a required one missing refused, and every refusal worded
// as the Swift DecodingError's description (what the agent saw from the
// editor's set_recipe after "the recipe does not read: ").

import type { LandmarkRecipe } from "./LandmarkRecipe.ts";

export class DecodeError extends Error {}

type Scalar = "Int" | "Double" | "String" | "Bool";
type Kind = Scalar | { array: Kind } | { struct: Field[] };
type Field = readonly [key: string, kind: Kind, required: boolean];

const D: Kind = "Double";
const I: Kind = "Int";
const S: Kind = "String";
const B: Kind = "Bool";
const arr = (k: Kind): Kind => ({ array: k });
const struct = (...fields: Field[]): Kind => ({ struct: fields });
const req = (key: string, kind: Kind): Field => [key, kind, true];
const opt = (key: string, kind: Kind): Field => [key, kind, false];

const door = struct(req("at", arr(D)), opt("width", D), opt("height", D), opt("depth", D), opt("arched", B),
  opt("portal", D), opt("colour", S), opt("sill", D), opt("glass", B));
const windows = struct(req("storeys", I), req("spacing", D), req("width", D), req("height", D), opt("arched", B),
  opt("colour", S), opt("surround", B));
const band = struct(req("height", D), opt("depth", D), opt("colour", S));
const roof = struct(req("shape", S), opt("height", D), opt("colour", S), opt("overhang", D), opt("parapet", D));
const pilasters = struct(req("spacing", D), opt("width", D), opt("depth", D), opt("colour", S));
const cut = struct(req("from", arr(D)), req("to", arr(D)), req("keep", arr(D)));
const mass = struct(opt("id", S), opt("outline", S), opt("polygon", arr(arr(D))), opt("cuts", arr(cut)),
  opt("minus", arr(S)), req("base", D), req("top", D), req("colour", S), opt("plinth", band), opt("cornice", band),
  opt("windows", windows), opt("roof", roof), opt("doors", arr(door)), opt("pilasters", pilasters),
  opt("bands", band), opt("frame", S), opt("mullions", D));
const feature = struct(req("kind", S), opt("from", arr(D)), opt("to", arr(D)), opt("at", arr(D)),
  opt("polygon", arr(arr(D))), opt("base", D), opt("top", D), opt("height", D), opt("depth", D), opt("width", D),
  opt("radius", D), opt("columns", I), opt("count", I), opt("colour", S), opt("shape", S), opt("heading", D),
  opt("pedestal", D), opt("emphasis", B));
const repeat = struct(req("count", I), req("step", arr(D)));
const around = struct(req("count", I), req("centre", arr(D)));
const shape = struct(req("kind", S), opt("at", arr(D)), opt("base", D), opt("top", D), opt("size", arr(D)),
  opt("radius", D), opt("radius_top", D), opt("height", D), opt("depth", D), opt("segments", I),
  opt("polygon", arr(arr(D))), opt("outline", S), opt("holes", arr(arr(arr(D)))), opt("profile", arr(arr(D))),
  opt("heading", D), opt("pitch", D), opt("colour", S), opt("repeat", repeat), opt("around", around),
  opt("text", S), opt("emphasis", B), opt("frame", S), opt("mullions", D), opt("doors", arr(door)),
  opt("windows", windows));
/** The recipe's own decoding: every key optional, the lists empty when left out. */
const recipe: Field[] = [opt("version", I), opt("masses", arr(mass)), opt("features", arr(feature)), opt("shapes", arr(shape))];

type Path = (string | number)[];

function pathText(path: Path): string {
  let s = "";
  for (const p of path) s += typeof p === "number" ? `[${p}]` : s === "" ? p : `.${p}`;
  return s;
}

function typeName(k: Kind): string {
  if (typeof k === "string") return k;
  return "array" in k ? "Array<Any>" : "Dictionary<String, Any>";
}

function found(v: unknown): string {
  if (typeof v === "string") return "a string";
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "bool";
  if (Array.isArray(v)) return "an array";
  return "a dictionary";
}

function withPath(path: Path): string {
  return path.length ? ` Path: ${pathText(path)}.` : "";
}

function mismatch(k: Kind, v: unknown, path: Path): DecodeError {
  const t = typeName(k);
  return new DecodeError(`DecodingError.typeMismatch: expected value of type ${t}.${withPath(path)} Debug description: Expected to decode ${t} but found ${found(v)} instead.`);
}

function notFound(k: Kind, path: Path): DecodeError {
  const t = typeName(k);
  return new DecodeError(`DecodingError.valueNotFound: Expected value of type ${t} but found null instead.${withPath(path)} Debug description: Cannot get value of type ${t} -- found null value instead`);
}

function keyNotFound(key: string, path: Path): DecodeError {
  return new DecodeError(`DecodingError.keyNotFound: Key '${key}' not found in keyed decoding container.${withPath(path)} Debug description: No value associated with key CodingKeys(stringValue: "${key}", intValue: nil) ("${key}").`);
}

function notRepresentable(v: number): DecodeError {
  const text = `Number ${String(v)} is not representable in Swift.`;
  return new DecodeError(`DecodingError.dataCorrupted: Data was corrupted. Debug description: The given data was not valid JSON.. Underlying error: Error Domain=NSCocoaErrorDomain Code=3840 "${text}" UserInfo={NSDebugDescription=${text}}`);
}

function decode(k: Kind, v: unknown, path: Path): unknown {
  if (v === null || v === undefined) throw notFound(k, path);
  if (k === "Double") {
    if (typeof v !== "number") throw mismatch(k, v, path);
    return v;
  }
  if (k === "Int") {
    if (typeof v !== "number") throw mismatch(k, v, path);
    if (!Number.isInteger(v) || Math.abs(v) > 2 ** 63) throw notRepresentable(v);
    return v;
  }
  if (k === "String") {
    if (typeof v !== "string") throw mismatch(k, v, path);
    return v;
  }
  if (k === "Bool") {
    if (typeof v !== "boolean") throw mismatch(k, v, path);
    return v;
  }
  if ("array" in k) {
    if (!Array.isArray(v)) throw mismatch(k, v, path);
    return v.map((e, i) => decode(k.array, e, [...path, i]));
  }
  if (typeof v !== "object" || Array.isArray(v)) throw mismatch(k, v, path);
  return decodeFields(k.struct, v as Record<string, unknown>, path);
}

function decodeFields(fields: readonly Field[], o: Record<string, unknown>, path: Path): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, kind, required] of fields) {
    const has = Object.prototype.hasOwnProperty.call(o, key);
    const v = has ? o[key] : undefined;
    if (!has) {
      if (required) throw keyNotFound(key, path);
      continue;
    }
    if (v === null) {
      if (required) throw notFound(kind, [...path, key]);
      continue;
    }
    out[key] = decode(kind, v, [...path, key]);
  }
  return out;
}

/** The recipe of a parsed JSON value, as `JSONDecoder().decode(LandmarkRecipe.self, ...)`. */
export function decodeRecipe(value: unknown): LandmarkRecipe {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw mismatch({ struct: recipe }, value, []);
  }
  const o = decodeFields(recipe, value as Record<string, unknown>, []);
  return {
    version: (o["version"] as number | undefined) ?? 1,
    masses: (o["masses"] as LandmarkRecipe["masses"] | undefined) ?? [],
    features: (o["features"] as LandmarkRecipe["features"] | undefined) ?? [],
    shapes: (o["shapes"] as LandmarkRecipe["shapes"] | undefined) ?? [],
  };
}
