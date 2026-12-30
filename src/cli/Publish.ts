// Many finished models sent to the public map in one go. A folder is looked
// through for the models `finish` accepted, they are sent in batches as large
// as the site lets the account have, and what came of each building is said.
//
// A run cut short is gone on with by the same command: the batches opened are
// kept in a file, with what the models were when they were sent, and the site
// says of each batch what it has. A model sent and changed since goes again.

import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { LandmarkJSON } from "../landmarks/LandmarkFolders.ts";
import { readJSON, writeJSON, type Files } from "../project/Files.ts";
import { DiskFiles } from "./Disk.ts";
import { generatorApi } from "./Host.ts";
import { modelFiles, Refused, refusal, sendModel } from "./Site.ts";

export interface Finished { osm: string; name: string; tile: string; folder: string; also?: string[] }
export interface Found { ready: Finished[]; not: { what: string; why: string }[] }

/** The site publishes one model after another: more at once only wait. */
const atOnce = 3;
/** How long is waited before each further try of what the site or the network failed at, in milliseconds. */
const waits: readonly number[] = [2_000, 10_000, 30_000];
/** So many buildings in a row given up on, and the site is taken to be down. */
const downAfter = 5;

/** Folders that hold no model: what one was made from. */
const aside = new Set(["node_modules", "photos", "references", "shown", "code"]);

/** The folders under one that have a landmark.json. */
async function landmarksUnder(root: string): Promise<string[]> {
  const inside = await readdir(root, { withFileTypes: true });
  if (inside.some((f) => f.isFile() && f.name === "landmark.json")) return [root];
  const out: string[] = [];
  for (const f of inside) if (f.isDirectory() && !f.name.startsWith(".") && !aside.has(f.name)) out.push(...await landmarksUnder(join(root, f.name)));
  return out;
}

/** The models under a folder that may be sent, and why the others may not. */
export async function finishedUnder(root: string): Promise<Found> {
  const ready: Finished[] = [], not: Found["not"] = [];
  for (const folder of (await landmarksUnder(resolve(root))).sort()) {
    const files = new DiskFiles(folder);
    const landmark = await readJSON<LandmarkJSON>(files, "landmark.json").catch(() => null);
    const buildings = landmark?.buildings ?? [], first = buildings[0], outline = buildings.find((b) => !b.part);
    // An imported compound landmark can be filed under a tower part, with a separate
    // outline later in its list. Sending the outline alone would move the model
    // and lose the other members. The site checks the whole group and the author's rights.
    const joined = first?.part && outline && typeof first.osm === "string"
      && landmark?.id === basename(folder) && landmark.id.endsWith("-" + first.osm.replace("/", "-"));
    const osm = (joined ? first : outline ?? first)?.osm ?? "";
    const also = joined ? buildings.slice(1).map((b) => b.osm) : [];
    const tile = /\/tiles\/(15\/\d+\/\d+)\/landmarks\/[^/]+$/.exec(folder.replaceAll("\\", "/"))?.[1];
    const what = osm ? `${osm} "${landmark!.name}"` : folder, no = (why: string) => void not.push({ what, why });
    if (![osm, ...also].every((id) => /^(way|relation|node)\/\d+$/.test(id))) no("it is no building of the map: a batch is of buildings alone");
    else if (!tile) no(`its folder does not say its tile: ${folder}`);
    else if ((await readJSON<{ accepted?: unknown }>(files, "work.json").catch(() => null))?.accepted !== true) no("finish has not accepted it as it is now");
    else {
      const has = new Set((await files.list("")).map((f) => f.path)), lacks = modelFiles.filter((f) => !has.has(f));
      if (lacks.length) no(`it has no ${lacks.join(", ")}: call finish again`);
      else ready.push({ osm, name: landmark!.name, tile, folder, ...(also.length ? { also } : {}) });
    }
  }
  // Two models of one building: which is meant is the person's to say.
  const times = new Map<string, number>();
  const members = (m: Finished) => [m.osm, ...(m.also ?? [])];
  for (const m of ready) for (const id of members(m)) times.set(id, (times.get(id) ?? 0) + 1);
  const unique = ready.filter((m) => {
    const shared = members(m).find((id) => times.get(id)! > 1);
    if (!shared) return true;
    not.push({ what: `${shared} "${m.name}"`, why: `there are ${times.get(shared)} models of it, one in ${m.folder}` });
    return false;
  });
  return { ready: unique, not };
}

/** What a model is, to know one changed since it was sent. */
async function digestOf(m: Finished): Promise<string> {
  const files = new DiskFiles(m.folder), hash = createHash("sha256").update(m.tile);
  for (const id of m.also ?? []) hash.update(`\nwith ${id}`);
  for (const name of modelFiles) hash.update(`\n${name}\n`).update(createHash("sha256").update((await files.read(name)) ?? "").digest());
  return hash.digest("hex");
}

/** A batch as it is kept here: its buildings, and what the model of each was when it was last sent. */
interface Kept { site: string; batch: string; models: Record<string, string | null> }
interface State { sent: string[]; refused: { building: string; error: string }[]; left: string[] }

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Whether the same request may do better later: the network's failure, the site's own trouble, or its asking to wait. */
const passing = (e: unknown) => !(e instanceof Refused) || e.status >= 500 || e.status === 429 || e.status === 408;
/** The key is not taken: no other building will fare better. */
const keyless = (e: unknown) => e instanceof Refused && e.status === 401;

async function again<T>(work: () => Promise<T>, wait: readonly number[], stopped: () => boolean = () => false): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await work();
    } catch (e) {
      if (!passing(e) || i >= wait.length || stopped()) throw e;
      await pause(Math.max(wait[i]!, e instanceof Refused ? e.wait : 0));
    }
  }
}

async function asked<T>(path: string, wait: readonly number[], body?: unknown): Promise<T> {
  return again(async () => {
    const r = await fetch(`${generatorApi}batches${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw await refusal(r);
    return (await r.json()) as T;
  }, wait);
}

const why = (e: unknown) => (e instanceof Error ? e.message + (e.cause instanceof Error ? ` (${e.cause.message})` : "") : String(e));

export interface Outcome { sent: number; before: number; refused: number; left: number }

/** The models sent, those the map has already left out. `kept` holds the batches opened, `say` is told of each building as it is done. */
export async function publish(models: readonly Finished[], site: string, kept: Files, keptAt: string, say: (line: string) => void, wait = waits): Promise<Outcome> {
  const all = (await readJSON<Kept[]>(kept, keptAt)) ?? [], digests = new Map<string, string>();
  for (const m of models) digests.set(m.osm, await digestOf(m));
  // One write of the file at a time, each of all that is known by then.
  let writing = Promise.resolve();
  const keep = () => (writing = writing.then(() => writeJSON(kept, keptAt, all)));

  const byName = new Map(models.map((m) => [m.osm, m])), waiting = new Map<string, Kept>(), done = new Set<string>(), known = new Set<string>();
  const out: Outcome = { sent: 0, before: 0, refused: 0, left: 0 };
  // The batches of before, the last first: what the site has of each building is by the last batch that names it.
  for (const b of all.filter((k) => k.site === site).reverse()) {
    const mine = Object.keys(b.models).filter((osm) => byName.has(osm) && !known.has(osm));
    if (!mine.length) continue;
    const state = await asked<State>(`/${b.batch}`, wait).catch((e: unknown) => {
      if (e instanceof Refused && e.status === 404) return null;
      throw e;
    });
    if (!state) continue;
    const sent = new Set(state.sent);
    for (const osm of mine) {
      known.add(osm);
      if (!sent.has(osm)) waiting.set(osm, b);
      else if (b.models[osm] === digests.get(osm)) done.add(osm);
      // Sent, and changed since: a batch keeps what is sent as sent, so the new one is of a new batch.
    }
  }
  out.before = done.size;
  if (done.size) say(`${done.size} of them are on the map already, as they are here.`);

  let fresh = models.filter((m) => !done.has(m.osm) && !waiting.has(m.osm)).map((m) => m.osm);
  let { size } = await asked<{ size: number }>("", wait);
  if (!(size >= 1)) throw new Error("The site lets this account send no models in batches.");
  const total = fresh.length + waiting.size;
  say(`${total} to send, up to ${size} in a batch.`);

  let count = 0, inRow = 0, stop: string | null = null;
  const send = async (m: Finished, b: Kept): Promise<void> => {
    // Kept before it is sent: an answer lost on its way leaves the site with this very model.
    b.models[m.osm] = digests.get(m.osm)!;
    await keep();
    const tell = (words: string) => say(`${++count}/${total} ${m.osm} "${m.name}": ${words}`);
    try {
      const map = await again(() => sendModel(new DiskFiles(m.folder), "", m.tile, { building: m.osm }, b.batch, m.also), wait, () => stop !== null);
      out.sent++;
      inRow = 0;
      tell(map);
    } catch (e) {
      if (keyless(e)) stop ??= `the site does not take the key: ${why(e)}`;
      if (keyless(e) || passing(e)) {
        out.left++;
        tell(`NOT SENT, ${why(e)}`);
        if (++inRow >= downAfter) stop ??= "the site does not answer as it should";
      } else {
        out.refused++;
        inRow = 0;
        tell(`REFUSED, ${why(e)}`);
      }
    }
  };
  const sendAll = async (jobs: readonly [Finished, Kept][]) => {
    let next = 0;
    await Promise.all(Array.from({ length: atOnce }, async () => {
      while (!stop && next < jobs.length) await send(...jobs[next++]!);
    }));
  };

  await sendAll([...waiting].map(([osm, b]) => [byName.get(osm)!, b]));
  while (fresh.length && !stop) {
    const some = fresh.slice(0, size);
    let batch: string;
    try {
      ({ batch } = await asked<{ batch: string }>("", wait, { buildings: some }));
    } catch (e) {
      const other = e instanceof Refused && e.status === 409 && Array.isArray(e.body["modelled"]) ? new Set(e.body["modelled"] as string[]) : null;
      if (other && some.some((osm) => other.has(osm))) {
        for (const osm of some.filter((o) => other.has(o))) {
          out.refused++;
          say(`${++count}/${total} ${osm} "${byName.get(osm)!.name}": REFUSED, the map has a model of it by someone else`);
        }
        fresh = fresh.filter((osm) => !other.has(osm));
        continue;
      }
      // The account's size was made smaller meanwhile.
      const now = e instanceof Refused && e.status === 403 ? e.body["size"] : undefined;
      if (typeof now === "number" && now >= 1 && now < some.length) {
        size = now;
        continue;
      }
      stop = why(e);
      break;
    }
    const b: Kept = { site, batch, models: Object.fromEntries(some.map((osm) => [osm, null])) };
    all.push(b);
    await keep();
    fresh = fresh.slice(some.length);
    await sendAll(some.map((osm) => [byName.get(osm)!, b]));
  }
  await writing;
  out.left = total - out.sent - out.refused;
  if (stop) say(`Stopped: ${stop}.`);
  return out;
}
