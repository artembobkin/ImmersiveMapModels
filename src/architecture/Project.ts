// A row has a single bearing. Each house of an OSM block keeps the
// front centre and bearing of its own lot, independent of the camera.
import { tileAt } from "../map/TileGrid.ts";
import { TileProjection } from "../osm/TileProjection.ts";
import { planStreet, type House } from "./Layout.ts";
import { readStreet } from "./Recipe.ts";

export type Place = [number, number];
export interface Site {
  osm: string;
  at: Place;
  bearing: number;
  left: boolean;
  right: boolean;
  street: string;
  height?: number;
}
export interface Project {
  version: 1;
  name: string;
  recipe: string;
  at: Place;
  bearing: number;
  sites?: Record<string, Site>;
}
export function validName(name: unknown): name is string {
  return typeof name === "string" && /^[a-z][a-z0-9_-]{0,47}$/.test(name) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(name);
}
export function isPlace(at: unknown): at is Place {
  return Array.isArray(at) && at.length === 2 && at.every(Number.isFinite) && Math.abs(at[0]) <= 85 && Math.abs(at[1]) < 180;
}
export function inNewYork(at: Place) {
  return at[0] >= 40.49 && at[0] <= 40.92 && at[1] >= -74.26 && at[1] <= -73.69;
}
export function projectHouses(p: Project): House[] {
  if (p?.version !== 1 || !validName(p.name) || typeof p.recipe !== "string" || !isPlace(p.at) || !Number.isFinite(p.bearing) || Math.abs(p.bearing) > 360)
    throw new Error("Expected a version 1 NYC project with a recipe, name, front centre and bearing.");
  const sites = p.sites;
  const houses = planStreet(readStreet(p.recipe, sites !== undefined), sites);
  if (sites === undefined) return houses;
  if (!sites || typeof sites !== "object" || Array.isArray(sites) || Object.keys(sites).length !== houses.length || !inNewYork(p.at))
    throw new Error("Each surveyed NYC box needs exactly one lot.");
  const projection = new TileProjection(tileAt(...p.at)), centre = projection.metres(...p.at);
  const angle = p.bearing * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const used = new Set<string>();
  for (const h of houses) {
    const s = sites[h.id];
    if (!Object.hasOwn(sites, h.id) || !s || !isPlace(s.at) || !inNewYork(s.at) || typeof s.osm !== "string" ||
        !/^(way|relation)\/[1-9]\d{0,13}$/.test(s.osm) || Number(s.osm.split("/")[1]) >= 2 ** 44 || used.has(s.osm) ||
        typeof s.street !== "string" || s.street.length > 180 || !Number.isFinite(s.bearing) || Math.abs(s.bearing) > 360 ||
        typeof s.left !== "boolean" || typeof s.right !== "boolean" || h.gap)
      throw new Error("Invalid, duplicate or missing lot for " + h.id);
    used.add(s.osm);
    const point = projection.metres(...s.at), dx = point.x - centre.x, dz = centre.y - point.y;
    if (Math.hypot(dx, dz) > 400) throw new Error("The lot is outside its NYC block.");
    h.x = dx * cos + dz * sin;
    h.site = { osm: s.osm, at: s.at, bearing: s.bearing, south: dz * cos - dx * sin, turn: (s.bearing - p.bearing) * Math.PI / 180 };
    // Keep a measured height whenever it gives plausible floor heights.
    if (s.height !== undefined) {
      const minGround = h.style.ground.kind === "stoop" ? 4 : h.style.ground.kind === "shop" ? 3.85 : 3.15;
      h.groundHeight = Math.max(minGround, Math.min(5.1, s.height - (h.floors - 1) *
        Math.min(4.45, Math.max(2.65, (s.height - h.groundHeight) / (h.floors - 1)))));
      const storey = (s.height - h.groundHeight) / (h.floors - 1);
      if (!Number.isFinite(s.height) || storey < 2.4 || storey > 4.6) throw new Error("Implausible floor height for " + h.id);
      h.storey = storey;
      h.height = s.height;
    }
  }
  return houses;
}

export function placement(name: string, h: House, at: Place, bearing: number) {
  const angle = (h.site?.bearing ?? bearing) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const rad = Math.PI / 180, metres = 40_075_016.686 * Math.cos(at[0] * rad);
  const latitude = h.site?.at[0] ?? Math.atan(Math.sinh(Math.asinh(Math.tan(at[0] * rad)) - 2 * Math.PI * h.x * sin / metres)) / rad;
  const longitude = h.site?.at[1] ?? at[1] + 360 * h.x * cos / metres;
  return { id: "nyc/" + name + "/" + h.id, latitude, longitude, cos, sin, osm: h.site?.osm };
}
