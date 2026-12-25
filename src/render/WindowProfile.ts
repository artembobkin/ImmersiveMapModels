// A building's window lighting in the preview. Pick it from the landmark's
// existing description, independently of its mesh and the current zoom.

import type { LandmarkBuilding } from "../landmarks/LandmarkFolders.ts";

export const windowProfiles = ["home", "office", "retail", "off"] as const;
export type WindowProfile = (typeof windowProfiles)[number];

type Building = Pick<LandmarkBuilding, "part" | "tags">;

/** Prefer the use of a whole building to a shop or office in one of its parts.
 * Older landmarks sometimes have only a name and generic building tags. */
export function windowProfileOf(name: string, buildings: readonly Building[]): WindowProfile {
  const whole = buildings.filter((b) => !b.part);
  const tags = (whole.length ? whole : buildings).map((b) => b.tags ?? {});
  const uses = tags.map((t) => t["building:use"] ?? t["building"] ?? t["building:part"]);
  if (uses.some((use) => ["apartments", "residential", "house", "hotel", "dormitory"].includes(use ?? ""))) return "home";
  if (uses.some((use) => use === "retail" || use === "mall" || use === "supermarket") ||
    tags.some((t) => ["mall", "department_store", "supermarket"].includes(t["shop"] ?? ""))) return "retail";
  if (uses.includes("office") || tags.some((t) => t["office"] && t["office"] !== "no")) return "office";
  const names = [name, ...tags.flatMap((t) => [t["name"], t["name:en"], t["name:ru"]])];
  // A translation of "trade center" can contain the words for a shopping centre.
  if (names.some((n) => n && /(?:^|[^\p{L}])(?:бизнес-центр|центр международной торговли|всемирный торговый центр|office (?:tower|building)|(?:business|trade) cent(?:re|er))(?!\p{L})/iu.test(n))) return "office";
  if (names.some((n) => n && /(?:^|[^\p{L}])(?:тц|трц|трк|торговый центр|торгово-развлекательный (?:центр|комплекс)|mall|shopping cent(?:re|er))(?!\p{L})/iu.test(n))) return "retail";
  if (uses.includes("commercial")) return "office";
  return "home";
}
