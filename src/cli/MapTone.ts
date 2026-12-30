// A local export for the archive maintainer. Originals are read-only inputs.
// Only complete map tiles containing an explicitly requested model are saved.
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { tonedTile } from "../archive/MapTone.ts";
import type { DiskFiles } from "./Disk.ts";

function names(list: unknown, what: string): string[] {
  if (!Array.isArray(list) || !list.length || list.some(x => typeof x !== "string" || !x.trim()))
    throw new Error("Give " + what + " as a non-empty list of strings.");
  return [...new Set<string>(list)];
}

export async function mapTone(files: DiskFiles, args: Record<string, unknown>) {
  const models = new Set(names(args.models, "models")), tiles = names(args.tiles, "tiles");
  const { output, retention } = args;
  if (typeof output !== "string" || !output.trim()) throw new Error("Give a new output folder under work/.");
  if (retention !== undefined && (typeof retention !== "number" || !Number.isFinite(retention) || retention < 0 || retention > 1))
    throw new Error("Colour retention must be between 0 and 1.");
  const target = files.at(output);
  tiles.forEach(path => files.at(path));
  await mkdir(dirname(target), { recursive: true });
  await mkdir(target);
  const seen = new Set<string>(), written = new Set<string>();
  let pieces = 0;
  for (const path of tiles) {
    const original = await files.read(path);
    if (!original) throw new Error("Missing model tile " + path);
    const { bytes, matched, zoom, x, y } = tonedTile(original, models, retention);
    if (!matched.length) continue;
    const name = [zoom, x, y].join("-") + ".tile";
    if (written.has(name)) throw new Error("Two source tiles for " + name);
    await files.write(output + "/" + name, bytes);
    written.add(name);
    matched.forEach(id => seen.add(id));
    pieces += matched.length;
  }
  const report = { output, tiles: written.size, models: seen.size, pieces, absent: [...models].filter(id => !seen.has(id)) };
  await files.write(output + "/report.json", JSON.stringify(report, null, 2));
  return report;
}
