// What a search of photos is told of the thing it is for: a building by its
// OSM id, and an object, which the map's data does not have, by its name, its
// place and the plot it stands on.

export interface ObjectSubject {
  name: string;
  lat: number;
  lon: number;
  /** The plot's corners, [longitude, latitude] each. */
  outline: readonly (readonly [number, number])[];
  /** Metres. */
  tall: number;
}

/** A building's OSM id, or an object. */
export type Subject = string | ObjectSubject;

const place = (o: ObjectSubject) => `${o.lat.toFixed(6)},${o.lon.toFixed(6)}`;

/** The words of a search round it. */
export function searchWords(of: Subject, at: { lat: number; lon: number }): Record<string, string> {
  if (typeof of === "string") return { osm: of, at: `${at.lat.toFixed(6)},${at.lon.toFixed(6)}` };
  return { object: of.name, at: place(of), outline: of.outline.map((p) => p.map((v) => v.toFixed(7)).join(",")).join(";"), tall: String(of.tall) };
}

/** How far round an object the archive is asked, in metres. */
const archiveRadius = 400;

/** The archive's address of the photos of it. */
export function archiveAddress(of: Subject): string {
  const query: Record<string, string> = typeof of === "string" ? { building: of } : { object: of.name, at: place(of), radius: String(archiveRadius) };
  return `/api/internal/streets/of?${new URLSearchParams(query)}`;
}
