import { describe } from "../architecture/Publication.ts";
import { validName, type Project } from "../architecture/Project.ts";
import { readJSON, readText } from "../project/Files.ts";
import type { DiskFiles } from "./Disk.ts";
import { generatorApi } from "./Host.ts";

interface Receipt {
  name: string;
  site: string;
  target: "map";
  revision: string;
  buildings: number;
  tiles: number;
  template: string;
}

/** Only a surveyed recipe can be sent. An ordinary 'nyc' study has no
 * authority to cover buildings on the map. No key enters the body. */
export async function publishBlock(files: DiskFiles, site: string, args: Record<string, unknown>, remove: boolean) {
  // Never reinterpret a former preview request as a public write.
  const { name, target = "map" } = args;
  if (!validName(name) || target !== "map" || Object.keys(args).some((k) => k !== "name" && k !== "target"))
    throw new Error('Publication is on the shared map. Give a block name. For a private study use nyc.');
  const path = name + "." + target + ".receipt.json", prior = await readJSON<Receipt>(files, path);
  const revision = prior?.site === site && prior.name === name && prior.target === target ? prior.revision : undefined;
  let project: Project | undefined;
  if (remove) {
    if (!revision) throw new Error("No publication receipt for this block on that site.");
  } else {
    const saved = await readJSON<Project>(files, name + ".project.json");
    if (!saved?.sites || saved.name !== name) throw new Error("Use nyc_block first. Only surveyed blocks can be published.");
    if (saved.recipe !== await readText(files, name + ".nyc"))
      throw new Error("The recipe changed since the last build. Rebuild it with nyc before publishing.");
    describe(saved);
    project = saved;
  }
  const r = await fetch(generatorApi + "nyc", { method: remove ? "DELETE" : "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, target, project, revision }) });
  const result = await r.json().catch(() => null) as (Receipt & { error?: string; removed?: boolean }) | null;
  if (!r.ok || !result || result.name !== name || result.target !== target)
    throw new Error(result?.error ?? "The site did not confirm NYC publication (HTTP " + r.status + ").");
  if (remove) {
    if (!result.removed) throw new Error("The site did not confirm removal.");
    await files.remove(path);
    console.log("Removed " + name + " from " + target + ". Local files remain.");
    return;
  }
  if (!/^[0-9a-f]{64}$/.test(result.revision) || typeof result.template !== "string")
    throw new Error("The site did not give a publication receipt.");
  const { buildings, tiles, template } = result;
  const receipt: Receipt = { name, site, target, revision: result.revision, buildings, tiles, template };
  await files.write(path, JSON.stringify(receipt, null, 2) + "\n");
  console.log(name + " on " + target + ": " + buildings + " houses, " + tiles + " model tiles.\n" + template);
}
