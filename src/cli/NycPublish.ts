import { createHash } from "node:crypto";
import { publication } from "../architecture/Publication.ts";
import { validName, type Project } from "../architecture/Project.ts";
import { readJSON, readText, type Files } from "../project/Files.ts";
import { generatorApi } from "./Host.ts";

export interface Receipt {
  name: string;
  site: string;
  target: "map";
  revision: string;
  buildings: number;
  tiles: number;
  template: string;
}

/** Only publish the geometry last inspected here. An ordinary 'nyc'
 * study has no authority to cover buildings on the map. */
export async function publishBlock(files: Files, site: string, args: Record<string, unknown>, remove: boolean) {
  // Never reinterpret a former preview request as a public write.
  const { name, target = "map", check = false } = args;
  if (!validName(name) || target !== "map" || typeof check !== "boolean" || (remove && args.check !== undefined) ||
      Object.keys(args).some((k) => !["name", "target", "check"].includes(k)))
    throw new Error('Publication is on the shared map. Give a block name. Use nyc_publish with check:true for a local check.');
  const path = name + "." + target + ".receipt.json", prior = await readJSON<Receipt>(files, path);
  const revision = prior?.site === site && prior.name === name && prior.target === target ? prior.revision : undefined;
  if (revision !== undefined && !/^[0-9a-f]{64}$/.test(revision)) throw new Error("Invalid publication receipt.");
  let request: RequestInit, expected: Pick<Receipt, "revision" | "buildings" | "tiles"> | undefined;
  if (remove) {
    if (!revision) throw new Error("No publication receipt for this block on that site.");
    request = { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, target, revision }) };
  } else {
    const saved = await readJSON<Project>(files, name + ".project.json");
    if (!saved?.sites || saved.name !== name) throw new Error("Use nyc_block first. Only surveyed blocks can be published.");
    if (saved.recipe !== await readText(files, name + ".nyc"))
      throw new Error("The recipe changed since the last build. Rebuild it with nyc before publishing.");
    const { bytes, houses, tiles } = await publication(saved);
    for (const tile of tiles) {
      const local = await files.read(name + ".tiles/" + tile.path);
      if (!local || !Buffer.from(local).equals(tile.data))
        throw new Error("The local tile " + tile.path + " differs. Rebuild with nyc and inspect it before publishing.");
    }
    expected = { revision: createHash("sha256").update(bytes).digest("hex"), buildings: houses.length, tiles: tiles.length };
    if (check) {
      console.log(name + ": " + houses.length + (houses.length === 1 ? " house, " : " houses, ") + tiles.length + " verified local tiles, " + bytes.length + " bytes. Nothing sent.");
      return;
    }
    const headers = new Headers({ "Content-Type": "application/octet-stream" });
    if (revision) headers.set("If-Match", '"' + revision + '"');
    request = { method: "POST", headers, body: bytes, signal: AbortSignal.timeout(180_000) };
  }
  const r = await fetch(generatorApi + "nyc", request);
  const result = await r.json().catch(() => null) as (Receipt & { error?: string; removed?: boolean }) | null;
  if (!r.ok || !result || result.name !== name || result.target !== target)
    throw new Error(result?.error ?? "The site did not confirm NYC publication (HTTP " + r.status + ").");
  if (remove) {
    if (!result.removed) throw new Error("The site did not confirm removal.");
    await files.remove(path);
    console.log("Removed " + name + " from " + target + ". Local files remain.");
    return;
  }
  if (!expected || result.revision !== expected.revision || result.buildings !== expected.buildings ||
      result.tiles !== expected.tiles || typeof result.template !== "string")
    throw new Error("The publication receipt does not match the submitted geometry.");
  const { buildings, tiles, template } = result;
  const receipt: Receipt = { name, site, target, revision: result.revision, buildings, tiles, template };
  await files.write(path, JSON.stringify(receipt, null, 2) + "\n");
  console.log(name + " on " + target + ": " + buildings + (buildings === 1 ? " house, " : " houses, ") + tiles + " model tiles.\n" + template);
}
