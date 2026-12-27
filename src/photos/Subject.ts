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
  /** Buildings around a road focus, used only to find candidates in the street archive. */
  streetBuildings?: readonly string[];
}

/** A building's OSM id, or an object. */
export type Subject = string | ObjectSubject;

const place = (o: ObjectSubject) => `${o.lat.toFixed(6)},${o.lon.toFixed(6)}`;

/** The farthest from its place the site takes a corner of a plot, in metres. */
const cornerMost = 590;

/** A long object's plot drawn in towards its place: photos are searched for no farther than that. */
function near(o: ObjectSubject): readonly (readonly [number, number])[] {
  const k = Math.cos((o.lat * Math.PI) / 180) * 111_320;
  return o.outline.map(([lon, lat]) => {
    const by = Math.min(1, cornerMost / Math.hypot((lon - o.lon) * k, (lat - o.lat) * 110_574));
    return [o.lon + (lon - o.lon) * by, o.lat + (lat - o.lat) * by] as const;
  });
}

/** The words of a search round it. */
export function searchWords(of: Subject, at: { lat: number; lon: number }): Record<string, string> {
  if (typeof of === "string") return { osm: of, at: `${at.lat.toFixed(6)},${at.lon.toFixed(6)}` };
  return { object: of.name, at: place(of), outline: near(of).map((p) => p.map((v) => v.toFixed(7)).join(",")).join(";"), tall: String(of.tall) };
}

/** How far round an object the archive is asked, in metres. */
const archiveRadius = 400;

/** The archive's address of the photos of it. */
export function archiveAddress(of: Subject): string {
  const query: Record<string, string> = typeof of === "string" ? { building: of } : { object: of.name, at: place(of), radius: String(archiveRadius) };
  if (typeof of !== "string" && of.streetBuildings?.length) query["near"] = of.streetBuildings.join(",");
  return `/api/internal/streets/of?${new URLSearchParams(query)}`;
}
