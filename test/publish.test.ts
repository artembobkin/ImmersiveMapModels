// Tests of many models sent in one go, against a small site that keeps
// batches as the real one says it does.

import { mkdir, mkdtemp, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DiskFiles } from "../src/cli/Disk.ts";
import { finishedUnder, publish } from "../src/cli/Publish.ts";
import { modelFiles } from "../src/cli/Site.ts";

let root = "";
const site = "https://example.com";

async function model(n: number, more: { accepted?: boolean; osm?: string; lacks?: string; mesh?: string; within?: string } = {}): Promise<void> {
  const osm = more.osm ?? `way/${n}`, at = join(root, more.within ?? `way-${n}`, "tiles/15/1/2/landmarks", `house-${n}`);
  const put = async (name: string, text: string) => {
    await mkdir(dirname(join(at, name)), { recursive: true });
    await writeFile(join(at, name), text);
  };
  await put("landmark.json", JSON.stringify({ name: `House ${n}`, buildings: [{ osm: "way/999", part: true }, { osm, part: false }] }));
  await put("work.json", JSON.stringify({ accepted: more.accepted ?? true }));
  for (const f of modelFiles) if (f !== more.lacks) await put(f, f === "model.glb" ? more.mesh ?? "mesh" : "x");
}

/** The site's side: what it was asked, and what it answers a building with, one answer a time it comes. */
class Site {
  size = 2;
  others = new Set<string>();
  batches: { left: Set<string>; sent: Set<string>; refused: Map<string, string> }[] = [];
  came: string[] = [];
  members = new Map<string, FormDataEntryValue[]>();
  answers = new Map<string, number[]>();
  now = 0;
  most = 0;

  fetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const say = (status: number, body: unknown) => Response.json(body, { status });
    const rest = path.replace("/api/generator/", "");
    if (rest === "batches" && init.method !== "POST") return say(200, { size: this.size });
    if (rest === "batches") {
      const { buildings } = JSON.parse(String(init.body)) as { buildings: string[] };
      if (buildings.length > this.size) return say(403, { error: "too many", size: this.size });
      const modelled = buildings.filter((b) => this.others.has(b));
      if (modelled.length) return say(409, { error: "others", modelled });
      this.batches.push({ left: new Set(buildings), sent: new Set(), refused: new Map() });
      return say(200, { batch: String(this.batches.length - 1), buildings: buildings.length, size: this.size });
    }
    if (rest.startsWith("batches/")) {
      const b = this.batches[Number(rest.slice(8))];
      return b ? say(200, { sent: [...b.sent], refused: [...b.refused].map(([building, error]) => ({ building, error })), left: [...b.left] }) : say(404, { error: "no batch" });
    }
    const form = init.body as FormData, osm = String(form.get("building")), b = this.batches[Number(form.get("batch"))]!;
    expect(form.get("tile")).toBe("15/1/2");
    for (const f of modelFiles) expect(form.get(f)).toBeInstanceOf(Blob);
    expect(b.left.has(osm) || b.refused.has(osm) || b.sent.has(osm)).toBe(true);
    this.came.push(osm);
    this.members.set(osm, form.getAll("with"));
    this.most = Math.max(this.most, ++this.now);
    await new Promise((done) => setTimeout(done, 1));
    this.now--;
    const status = this.answers.get(osm)?.shift() ?? 200;
    // The answer is lost on its way, and the model is on the map.
    if (status === 0) b.left.delete(osm), b.sent.add(osm);
    if (status === 0) throw new TypeError("fetch failed");
    if (status === 200) b.left.delete(osm), b.refused.delete(osm), b.sent.add(osm);
    else if (status < 500 && status !== 401) b.left.delete(osm), b.refused.set(osm, "mend it");
    return status === 200 ? say(200, { map: `${site}/map/#${osm}` }) : say(status, { error: status < 500 ? "mend it" : "trouble" });
  };
}

let there: Site, said: string[];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "publish-"));
  there = new Site();
  said = [];
  vi.stubGlobal("fetch", there.fetch);
});
afterEach(() => vi.unstubAllGlobals());

const go = async () => publish((await finishedUnder(root)).ready, site, new DiskFiles(root), "batches.json", (line) => said.push(line), [0, 0]);

it("retains a compound model's primary part and all its members on republication", async () => {
  await model(1);
  const dir = join(root, "way-1/tiles/15/1/2/landmarks"), id = "tower-way-999";
  await rename(join(dir, "house-1"), join(dir, id));
  await writeFile(join(dir, id, "landmark.json"), JSON.stringify({ id, name: "Tower", buildings: [
    { osm: "way/999", part: true }, { osm: "way/2", part: true }, { osm: "way/1", part: false },
  ] }));
  expect((await go()).sent).toBe(1);
  expect(there.members.get("way/999")).toEqual(["way/2", "way/1"]);
  await model(2);
  const overlaps = await finishedUnder(root);
  expect(overlaps.ready).toHaveLength(0);
  expect(overlaps.not).toHaveLength(2);
});

it("finds the models finish accepted, and says why the others are not sent", async () => {
  await model(1);
  await model(2, { accepted: false });
  await model(3, { lacks: "pieces/z13.tile" });
  await model(4, { osm: "object/some-fountain" });
  await model(5);
  await model(5, { within: "copy" });
  const { ready, not } = await finishedUnder(root);
  expect(ready.map((m) => [m.osm, m.name, m.tile])).toEqual([["way/1", "House 1", "15/1/2"]]);
  expect(not.map((n) => n.why).join("\n")).toMatch(/2 models of it[^]*2 models of it/);
  expect(not.find((n) => n.what.startsWith("way/2"))!.why).toMatch(/not accepted/);
  expect(not.find((n) => n.what.startsWith("way/3"))!.why).toMatch(/no pieces\/z13\.tile/);
  expect(not.find((n) => n.what.startsWith("object/"))!.why).toMatch(/no building/);
  expect(not).toHaveLength(5);
});

it("sends in batches of the account's size, a few at once, and nothing twice", async () => {
  there.size = 4;
  for (let n = 1; n <= 9; n++) await model(n);
  expect(await go()).toEqual({ sent: 9, before: 0, refused: 0, left: 0 });
  expect(there.batches.map((b) => b.sent.size)).toEqual([4, 4, 1]);
  expect(there.most).toBeLessThanOrEqual(3);
  expect(await go()).toEqual({ sent: 0, before: 9, refused: 0, left: 0 });
  expect(there.came).toHaveLength(9);
  expect(there.members.get("way/1")).toEqual([]);
});

it("tries again what the site failed at, and leaves it for the next run", async () => {
  for (const n of [1, 2]) await model(n);
  there.answers.set("way/1", [503, 200]).set("way/2", [500, 502, 503]);
  expect(await go()).toEqual({ sent: 1, before: 0, refused: 0, left: 1 });
  expect(await go()).toEqual({ sent: 1, before: 1, refused: 0, left: 0 });
  expect(there.batches).toHaveLength(1);
});

it("says what was refused, and sends it again in its batch once mended", async () => {
  for (const n of [1, 2]) await model(n);
  there.answers.set("way/2", [422]);
  expect(await go()).toEqual({ sent: 1, before: 0, refused: 1, left: 0 });
  expect(said.join("\n")).toMatch(/way\/2 "House 2": REFUSED, mend it/);
  await model(2, { mesh: "mended" });
  expect(await go()).toEqual({ sent: 1, before: 1, refused: 0, left: 0 });
  expect(there.came).toEqual(["way/1", "way/2", "way/2"]);
  expect(there.batches).toHaveLength(1);
});

it("learns from the site what it has when the answer was lost, and sends anew a model changed since", async () => {
  await model(1);
  there.answers.set("way/1", [0, 500, 500]);
  expect((await go()).left).toBe(1);
  expect(await go()).toEqual({ sent: 0, before: 1, refused: 0, left: 0 });
  await model(1, { mesh: "other" });
  expect(await go()).toEqual({ sent: 1, before: 0, refused: 0, left: 0 });
  // Back as it was at first: the map has the other one, so it goes again.
  await model(1);
  expect(await go()).toEqual({ sent: 1, before: 0, refused: 0, left: 0 });
  expect(there.batches).toHaveLength(3);
});

it("leaves out the buildings others have models of, and takes a size made smaller", async () => {
  there.size = 3;
  for (let n = 1; n <= 5; n++) await model(n);
  there.others.add("way/2");
  const fetch = there.fetch;
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const r = await fetch(path, init);
    if (path.endsWith("batches") && init.method !== "POST") there.size = 2;
    return r;
  });
  expect(await go()).toEqual({ sent: 4, before: 0, refused: 1, left: 0 });
  expect(there.came).not.toContain("way/2");
  expect(there.batches.map((b) => b.sent.size)).toEqual([2, 2]);
});

it("stops when the key is not taken, or the site is down", async () => {
  there.size = 50;
  for (let n = 1; n <= 20; n++) await model(n);
  for (let n = 1; n <= 20; n++) there.answers.set(`way/${n}`, [401]);
  const first = await go();
  expect(first).toEqual({ sent: 0, before: 0, refused: 0, left: 20 });
  expect(there.came.length).toBeLessThanOrEqual(3);
  expect(said.at(-1)).toMatch(/does not take the key/);
  for (let n = 1; n <= 20; n++) there.answers.set(`way/${n}`, [500, 500, 500]);
  expect((await go()).left).toBe(20);
  expect(new Set(there.came).size).toBeLessThan(10);
  there.answers.clear();
  expect((await go()).sent).toBe(20);
});
