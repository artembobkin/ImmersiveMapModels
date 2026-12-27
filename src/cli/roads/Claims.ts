// A bridge's support may stand for the buildings the map has where it stands:
// a tower or a pier, for a few of them, not for a quarter. The site takes no
// more than this, so the same is said here at the first check, and not only
// when the road is published.
import type { Tile } from "../../roads/Build.ts";
import type { RoadDescription } from "../../roads/Description.ts";

/** The site's own limits, of its check of a published road: the two are kept the same. */
export const claimLimits = { partBuildings: 4, projectBuildings: 16, partMetres: 60 } as const;

/** What the site would refuse of the buildings a bridge's parts stand for. `tiles` are those the project sends. */
export function claimProblems(doc: RoadDescription, tiles: readonly Tile[]): string[] {
  const { partBuildings, projectBuildings, partMetres } = claimLimits,
    problems: string[] = [];
  let all = 0;
  for (const bridge of doc.bridges ?? [])
    for (const part of bridge.parts) {
      const count = part.replaces?.length ?? 0,
        name = `${bridge.id}/${part.id}`;
      if (!count) continue;
      all += count;
      if (part.kind !== "tower" && part.kind !== "pier")
        problems.push(`${name}: only a tower or a pier stands for mapped buildings, and this is of kind ${part.kind}.`);
      if (count > partBuildings)
        problems.push(`${name} stands for ${count} mapped buildings, and a support for ${partBuildings} at most.`);
      // As the site measures it: by everything of the part in the finest tiles.
      let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const t of tiles)
        if (t.zoom === 16)
          for (const o of t.objects)
            if (o.road === name)
              for (let i = 0; i < o.positions.length; i += 3) {
                const x = o.positions[i]!,
                  y = o.positions[i + 1]!;
                [west, south, east, north] = [Math.min(west, x), Math.min(south, y), Math.max(east, x), Math.max(north, y)];
              }
      const across = Math.max(east - west, north - south);
      if (across > partMetres)
        problems.push(
          `${name} is ${across.toFixed(1)} m across, east to west or north to south, and a support that stands for a building is ${partMetres} m at most. Make a part of each support.`,
        );
    }
  if (all > projectBuildings)
    problems.push(`The bridges stand for ${all} mapped buildings, and one project for ${projectBuildings} at most.`);
  return problems;
}
