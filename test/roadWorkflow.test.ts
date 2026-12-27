// An agent starts at a point. The source is editable, checks use the tiles
// that would reach the map, and an ordinary correction invalidates review.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiskFiles } from "../src/cli/Disk.ts";
import { nodeImaging } from "../src/cli/NodeImaging.ts";
import { crossing, lay, section } from "../src/cli/roads/Author.ts";
import { roadProject, startRoad } from "../src/cli/roads/Begin.ts";
import { evidence, omissions } from "../src/cli/roads/Coverage.ts";
import { across, traceCrossings } from "../src/cli/roads/Crossings.ts";
import { paintGround } from "../src/cli/roads/GroundPaint.ts";
import {
  boxAround,
  checkCells,
  emptyDocument,
  extent,
  sends,
  loadJob,
  modelCells,
  parseModel,
  position,
  projectFiles,
  roadId,
  saveModel,
  type Job,
  type Document,
} from "../src/cli/roads/Job.ts";
import { roomFor } from "../src/cli/roads/Piers.ts";
import { finish } from "../src/cli/roads/Publish.ts";
import { claimLimits, claimProblems } from "../src/cli/roads/Claims.ts";
import { digest as sha } from "../src/cli/roads/Job.ts";
import { readArchive } from "../src/roads/Archive.ts";
import { addOrtho, focus, plan, roadPhotos } from "../src/cli/roads/References.ts";
import { archiveFile, compile } from "../src/cli/roads/Review.ts";
import {
  describe as classify,
  fromGuide,
  guidesOf,
  outlineOf,
  survey,
  surveyOf,
  trace,
  trim,
  type Survey,
} from "../src/cli/roads/Survey.ts";
import { axialReview, walkReview } from "../src/cli/roads/Walks.ts";
import { area } from "../src/generator/geometry/Planar.ts";
import type { Environment } from "../src/tools/Environment.ts";
import { archiveAddress } from "../src/photos/Subject.ts";
import { readJSON } from "../src/project/Files.ts";
import type { XY } from "../src/roads/Curves.ts";
import { reviewPaint } from "../src/roads/PaintReview.ts";
import { v3 } from "../src/generator/Vec.ts";
import { view } from "../src/roads/Preview.ts";
import { Plane } from "../src/roads/Plane.ts";
import { decodeRoadTile, most } from "../src/roads/RoadTile.ts";
import { type ReferenceTask, referencePath } from "../src/tools/References.ts";
import { suspend } from "../src/cli/roads/Suspension.ts";
import span from "../examples/suspension.road.json" with { type: "json" };
import practice from "../examples/junction.road.json" with { type: "json" };

const at: XY = [0.002746582, -0.002746582];
const job: Job = { id: roadId(at), at, cells: boxAround(at), site: null, version: null, name: "Oak Street" };
const local = { site: "https://test.invalid", key: "" };
const plane = new Plane(...at);
const tmp: string[] = [];
async function fresh() {
  const root = await mkdtemp(join(tmpdir(), "model road "));
  tmp.push(root);
  return new DiskFiles(root);
}
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.all(tmp.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

const line = (id: string, points: XY[], tags: Record<string, unknown> = {}) => ({
  type: "Feature",
  id,
  properties: { highway: "primary", width: 14, lanes: 4, ...tags },
  geometry: { type: "LineString", coordinates: points.map((p) => plane.place(...p)) },
});
const main = line("main", [
  [-400, 0],
  [400, 0],
]);
function draft(features: unknown[] = [main]) {
  const model = emptyDocument(job),
    source = { id: "test", source: "Fixture", sha256: "abc" };
  model.observations = [source];
  const data: Survey = { source, origin: model.origin, cells: job.cells, guides: guidesOf({ features }, model, job) };
  trace(job, model, data, {});
  return { model, data };
}
const paved = (m: Document) => area(m.areas!.map((a) => outlineOf(a.ring, a.holes)));
function painted(model: Document, task = job) {
  const { doc, back } = compile(task, model);
  const { sheets } = reviewPaint(doc, back);
  return walkReview(
    doc,
    sheets.flatMap((s) => s.decks),
    extent(task, model),
  ).report;
}

describe("Agent projects", () => {
  it("converts latitude first, restricts the area and sends every tile the cells are in", () => {
    expect(position("-0.002746582", "0.002746582")).toEqual(at);
    expect(job.id).toBe("road-32768-32768");
    expect(() => position("", "0")).toThrow();
    expect(() => boxAround(at, "400x??")).toThrow();
    expect(boxAround(at, "800x50", "90")).toEqual([32767, 32768, 32769, 32768]);
    expect(() => checkCells([32768, 32768, 32776, 32776], at)).toThrow(/64/);
    expect(() => checkCells([32769, 32768, 32769, 32768], at)).toThrow(/selected/);
    const cells = [32768, 32768, 32770, 32769] as const;
    // A tile of zooms 15 and 14 is sent for a square the cells are only partly in: the project's part of it.
    expect(sends(cells, 16, 32770, 32769)).toBe(true);
    expect(sends(cells, 16, 32771, 32769)).toBe(false);
    expect(sends(cells, 15, 16384, 16384)).toBe(true);
    expect(sends(cells, 15, 16385, 16384)).toBe(true);
    expect(sends(cells, 15, 16386, 16384)).toBe(false);
    expect(sends(cells, 15, 16384, 16385)).toBe(false);
    expect(sends(cells, 14, 8192, 8192)).toBe(true);
    expect(sends(cells, 14, 8193, 8192)).toBe(false);
    expect(sends(cells, 13, 4096, 4096)).toBe(true);
    expect(sends(cells, 13, 4097, 4096)).toBe(false);
    expect(sends(cells, 13, 4096, 4095)).toBe(false);
    const m = emptyDocument(job);
    m.whole = [extent({ ...job, cells }, m)];
    expect(modelCells(m)).toEqual(cells);
    m.whole[0]![0] = [0, 0];
    expect(modelCells(m)).toBeUndefined();
  });

  it("resumes the local draft, retains history, never consults the key and disambiguates multiple projects for the agent", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    const f = await fresh();
    const opts = new Map([
      ["local", "1"],
      ["road", job.name],
      ["at", at.slice().reverse().join(",")],
    ]);
    await startRoad(f.root, opts, {}, local);
    const folder = await roadProject(f.root, new Map(), /^way-\d+$/);
    const files = new DiskFiles(folder!);
    const { model } = await loadJob(files);
    lay(model, {
      id: "new",
      points: [
        [0, 0],
        [0, 60],
      ],
    });
    await saveModel(files, model);
    await startRoad(f.root, opts, { model }, local);
    expect((await loadJob(files)).model.roads[0]?.id).toBe("new");
    expect((await files.list("history/")).length).toBe(1);
    await expect(startRoad(f.root, opts, { model: practice }, local)).rejects.toThrow(/exists/);
    await f.write("way-7/existing.json", "{}");
    await expect(roadProject(f.root, new Map(), /^way-\d+$/)).rejects.toThrow(/Name the intended project/);
    expect(await roadProject(f.root, new Map([["building", "way/7"]]), /^way/)).toBeNull();
    expect(await roadProject(f.root, new Map([["road", job.id]]), /^way/)).toBe(folder);
    expect(network).not.toHaveBeenCalled();
  });

  it("requires the original local source to attach to a map and invalidates its prior review", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ job: null })),
    );
    const f = await fresh(),
      model = emptyDocument(job);
    const opts = new Map([
      ["road", job.name],
      ["at", at.slice().reverse().join(",")],
    ]);
    const files = new DiskFiles(f.at(job.id));
    await projectFiles(files, job, model);
    await saveModel(files, model);
    await files.write("review.json", "{}");
    await expect(startRoad(f.root, opts, {}, local)).rejects.toThrow(/connect/);
    await expect(startRoad(f.root, opts, { model: { ...model, id: "other" } }, local)).rejects.toThrow(/connect/);
    await startRoad(f.root, opts, { model }, local);
    expect((await loadJob(files)).job.site).toBe(local.site);
    expect(await files.read("review.json")).toBeNull();
  });

  it("uses only the six nearest buildings to find photographs and keeps the same selection on import", async () => {
    const files = await fresh();
    await projectFiles(files, job, emptyDocument(job));
    const features = Array.from({ length: 8 }, (_, i) => {
      const x = 10 * (i + 1);
      const ring = (
        [
          [x, 0],
          [x + 4, 0],
          [x + 4, 5],
          [x, 5],
          [x, 0],
        ] as XY[]
      ).map((p) => plane.place(...p));
      return {
        type: "Feature",
        id: "way/" + (100 + i),
        properties: { building: "yes" },
        geometry: { type: "Polygon", coordinates: [ring] },
      };
    });
    const tileCut = vi.fn(async () => ({ type: "FeatureCollection", features }));
    const env = { files, tileCut } as unknown as Environment;
    await roadPhotos(env, job);
    const calls = tileCut.mock.calls.length;
    const task = (await readJSON<ReferenceTask>(files, referencePath(job.id)))!;
    const path = archiveAddress({ ...task.object!, outline: task.outline, tall: 5 });
    expect(new URL(path, "https://test.invalid").searchParams.get("near")).toBe("way/100,way/101,way/102,way/103,way/104,way/105");
    await roadPhotos(env, job);
    expect(tileCut).toHaveBeenCalledTimes(calls);
  });

  it("moves a photo search along the road independently of the coverage polygon and keeps its imported photos", async () => {
    const files = await fresh(),
      model = emptyDocument(job),
      path = referencePath(job.id);
    await projectFiles(files, job, model);
    const old = (await readJSON<ReferenceTask>(files, path))!;
    expect(old.outline).toHaveLength(4);
    expect(plane.at(...old.outline[0]!)[0]).toBeCloseTo(-8);
    await files.write(path, JSON.stringify({ ...old, imported: { "archive:1": 1 } }));
    await files.write("references/lists/street.json", "{}");
    await expect(focus(files, job, model, { focus: [400, 0], source: "archive" })).rejects.toThrow(/inside/);
    await focus(files, job, model, { focus: [20, 30], source: "archive", height: 14 });
    const next = (await readJSON<ReferenceTask>(files, path))!;
    expect(next.imported).toEqual({ "archive:1": 1 });
    expect(next.object!.lat).toBeCloseTo(plane.place(20, 30)[1]);
    expect(next.top).toBe(14);
    expect(await files.read("references/lists/street.json")).toBeNull();
  });
});

describe("Survey and decoded coverage", () => {
  it("reads OSM geometry and node lists, reverses one-way streets and never lays underground guides", () => {
    const model = emptyDocument(job);
    const nodes = [-40, 40].map((x, i) => {
      const [lon, lat] = plane.place(x, 0);
      return { type: "node", id: i + 1, lat, lon };
    });
    const ways = guidesOf(
      {
        elements: [
          ...nodes,
          { type: "way", id: 1, nodes: [1, 2], tags: { highway: "road", oneway: "-1", width: "30 ft" } },
          { type: "way", id: 2, geometry: nodes, tags: { highway: "road", layer: "-1" } },
          { type: "way", id: 3, geometry: nodes, tags: { highway: "primary", bridge: "yes", layer: "2" } },
          { type: "way", id: 4, geometry: nodes, tags: { highway: "construction" } },
        ],
      },
      model,
      job,
    );
    expect(ways.map((g) => g.role)).toEqual(["ground", "tunnel", "deck"]);
    expect(ways[0]!.points[0]![0]).toBe(40);
    expect(ways[0]!.width).toBeCloseTo(9.144);
    expect(() => fromGuide(ways[1]!, {})).toThrow(/underground/i);
    expect(() => fromGuide(ways[2]!, {})).toThrow(/height/);
    expect(classify({ highway: "path", bicycle: "designated" }).surface).toBe("cycle-lane");
    expect(classify({ tunnel: "yes", bridge: "yes" }).role).toBe("tunnel");
    expect(() => guidesOf({ remark: "timeout", elements: [] }, model, job)).toThrow(/Incomplete/);
    expect(
      trim(
        [
          [0, 0],
          [12, 0],
          [12, 8],
          [0, 8],
        ],
        [-5, -5],
        [10, 10],
      ),
    ).toEqual([
      [
        [0, 0],
        [10, 0],
      ],
      [
        [10, 8],
        [0, 8],
      ],
    ]);
  });

  it("compares the actual packed deck to a guide separately from the ground underneath", () => {
    const { model, data } = draft([
      main,
      line(
        "bridge",
        [
          [-50, 0],
          [50, 0],
        ],
        { bridge: "yes" },
      ),
      line(
        "tube",
        [
          [0, -120],
          [0, 120],
        ],
        { tunnel: "yes" },
      ),
    ]);
    const verify = () =>
      omissions(
        data,
        extent(job, model),
        compile(job, model).back.map((t) => t.tile),
        model.coverageReview,
      );
    expect(verify().gaps.map((g) => g.guide)).toEqual(["bridge"]);
    model.coverageReview = {
      ...evidence({ note: "Level confirmed", exceptions: [{ guide: "bridge", reason: "Duplicate guide in sample." }] }),
      survey: data.source.sha256,
    };
    expect(verify().missing).toBe(0);
    data.source.sha256 = "new";
    expect(verify().missing).toBe(1);
    lay(model, fromGuide(data.guides[1]!, { height: 7 }));
    expect(verify().gaps).toEqual([]);
  });

  it("reads surveyed roadbeds with islands, keeps measurements and clips axes where a better roadbed exists", () => {
    const ring = (x: number, y: number) =>
      [
        [-x, -y],
        [x, -y],
        [x, y],
        [-x, y],
        [-x, -y],
      ].map(([u, v]) => plane.place(u!, v!));
    const { model, data } = draft([
      main,
      {
        type: "Feature",
        id: "roadbed",
        properties: { "area:highway": "primary" },
        geometry: { type: "Polygon", coordinates: [ring(60, 10), ring(5, 2)] },
      },
    ]);
    expect(paved(model)).toBeCloseTo(2360);
    expect(
      across(model, {
        across: [
          [0, -12],
          [0, 12],
        ],
      }),
    ).toBe(2);
    expect(painted(model)).toMatchObject({ rows: 2, issues: [] });
    const report = omissions(
      data,
      extent(job, model),
      compile(job, model).back.map((t) => t.tile),
    );
    expect(report.gaps.map((g) => g.guide)).toEqual(["main"]);
  });

  it("reads the roads out of the map's own tiles for a connected project, and asks no other service", async () => {
    const files = await fresh(),
      model = emptyDocument(job),
      asked: string[] = [];
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    const house = { ...(main as object), id: "way/9", properties: { building: "yes" } };
    const cut = async (tile: { x: number; y: number }) => {
      asked.push(tile.x + "/" + tile.y);
      return { type: "FeatureCollection" as const, features: [main, house] as never[] };
    };
    await expect(survey(files, job, model, { source: "map" }, cut)).rejects.toThrow(/local project/);
    expect(asked).toEqual([]);
    await survey(files, { ...job, site: "https://test.invalid" }, model, { source: "map" }, cut);
    expect(asked.length).toBeGreaterThan(0);
    expect(network).not.toHaveBeenCalled();
    const data = await surveyOf(files, job, model);
    expect(data.guides.map((g) => g.id)).toEqual(["main"]);
    expect(model.observations?.at(-1)?.source).toMatch(/map/);
  });

  it("persists observations and overlays the decoded markings on local imagery", async () => {
    const files = await fresh(),
      model = emptyDocument(job);
    const raw = { features: [main] };
    await survey(files, job, model, { source: "Survey", data: raw }, async () => null);
    const data = await surveyOf(files, job, model);
    expect(data.guides).toHaveLength(1);
    trace(job, model, data, {});
    paintGround(model, data, {});
    const imaging = nodeImaging(),
      surface = imaging.surface(100, 100);
    surface.context.fillStyle = "#aaddff";
    surface.context.fillRect(0, 0, 100, 100);
    await files.write("a.png", await imaging.encode(surface, "image/png"));
    await addOrtho(files, imaging, model, {
      file: files.at("a.png"),
      id: "a",
      source: "local",
      bounds: [0.002, -0.003, 0.003, -0.002],
    });
    const picture = await plan(files, imaging, job, model, { image: "a", names: true, level: 0 });
    expect(picture).toContain("PICTURE");
    expect(await files.list("shown/")).toHaveLength(1);
    expect(JSON.stringify(model)).not.toContain(files.root);
    const id = model.observations!.find((o) => o.id === "a")!.sha256;
    await files.write(`sources/${id}.image`, "changed");
    await expect(plan(files, imaging, job, model, {})).rejects.toThrow(/changed/);
    await expect(surveyOf(files, { ...job, cells: [32768, 32768, 32769, 32769] }, model)).rejects.toThrow(/changed/);
  });
});

describe("Ground markings and elevated structures", () => {
  it("shows a long painted road under the eye even when both of its triangles begin behind the camera", () => {
    const model = emptyDocument(job);
    lay(model, {
      id: "long",
      points: [
        [0, -200],
        [0, 200],
      ],
      lanes: 2,
      width: 10,
    });
    const [piece] = compile(job, model).back;
    const pixels = view([piece!.tile], piece!, { eye: v3(0, 0, 4), look: v3(0, 6, 0), field: 42, daylight: true }, 121, 81);
    const at = (x: number, y: number) => Array.from(pixels.slice((121 * y + x) * 4, (121 * y + x) * 4 + 3));
    expect(at(38, 54)[0]).toBeLessThan(135);
    expect(at(82, 54)[0]).toBeLessThan(135);
    for (const y of [35, 54, 77]) {
      const middle = Array.from({ length: 21 }, (_, k) => at(50 + k, y));
      expect(middle.some(([r, g, b]) => r! > 185 && g! > 150 && b! < 100)).toBe(true);
    }
  });
  it("says at the first check what the site would refuse of the buildings a bridge stands for", () => {
    const model = parseModel(structuredClone(span));
    const at = model.origin,
      here = { ...job, at, cells: boxAround(at), id: roadId(at) };
    const ways = (from: number, count: number) => Array.from({ length: count }, (_, i) => `way/${from + i}`);
    const part = (id: string) => model.bridges![0]!.parts.find((p) => p.id === id)!;
    const problems = () => {
      const { doc, built } = compile(here, model);
      return claimProblems(doc, built.tiles);
    };
    part("first").replaces = ways(1, claimLimits.partBuildings);
    expect(problems()).toEqual([]);
    part("first").replaces = ways(1, claimLimits.partBuildings + 1);
    expect(problems()).toEqual([expect.stringMatching(/first stands for 5 mapped buildings/)]);
    part("first").replaces = ways(1, 1);
    part("girder-left").replaces = ways(9, 1);
    expect(problems()).toEqual([expect.stringMatching(/girder-left: only a tower or a pier/), expect.stringMatching(/girder-left is \d+\.\d m across/)]);
    delete part("girder-left").replaces;
    const tower = part("first");
    if (tower.kind !== "tower") throw new Error("a tower");
    tower.blocks[0]!.size = [claimLimits.partMetres + 6, 12];
    expect(problems()).toEqual([expect.stringMatching(/first is 6\d\.\d m across/)]);
  });

  it("recreates two opposite decks with clear arches and reduces the cables on distant tiles", () => {
    const model = parseModel(structuredClone(span));
    const at = model.origin;
    const args = { id: "suspension", carries: ["east", "west"], towers: [178, 436], top: 56 };
    expect(() => suspend(model, args)).toThrow(/existing bridge/);
    const original = model.bridges![0];
    expect(suspend(model, { ...args, replace: true })).toContain("2 opening");
    expect(model.bridges![0]).toEqual(original);
    const { built, neighbours, back } = compile({ ...job, at, cells: boxAround(at), id: roadId(at) }, model);
    expect(built.report.problems).toEqual([]);
    expect(back[0]!.tile.objects.some((o) => o.material === "stone")).toBe(true);
    const cables = (z: number) =>
      neighbours
        .filter((t) => t.zoom === z)
        .flatMap((t) => t.objects)
        .filter((o) => o.material === "cable")
        .reduce((n, o) => n + o.triangles.length / 3, 0);
    // From afar the bridge is sent by itself: its towers and cables with the decks they carry.
    const far = back.filter((t) => t.tile.zoom === 13).flatMap((t) => t.tile.objects);
    expect(new Set(far.map((o) => o.kind))).toEqual(new Set(["deck", "underside", "side", "structure"]));
    expect(far.every((o) => o.kind !== "deck" || o.lines.length + o.marks.length + o.hatches.length === 0)).toBe(true);
    expect(cables(13)).toBeGreaterThan(0);
    expect(cables(13)).toBeLessThan(cables(14));
    expect(cables(14)).toBeGreaterThan(0);
    expect(cables(14)).toBeLessThan(cables(15));
    expect(cables(15)).toBeLessThan(cables(16));
    const report = built.report.tiles.find((t) => t.zoom === 16 && t.bridgeTriangles > 0)!;
    expect(report.bridgeTriangles).toBeLessThan(3000);
    expect(report.triangles).toBeLessThan(2000);
    const check = (options: Record<string, unknown>) => suspend(model, { ...args, replace: true, ...options });
    expect(() => check({ towers: [240, 230] })).toThrow(/second tower/);
    expect(() => check({ carries: ["east", "quay194"] })).toThrow(/elevated/);
    expect(() => check({ top: 18 })).toThrow(/height/);
    model.bridges![0]!.parts[0]!.replaces = ["way/1"];
    expect(() => check({})).toThrow(/mapped buildings/);
  });
  it("handles a survey with no asphalt and protects the painted line limit", () => {
    const model = emptyDocument(job);
    expect(paintGround(model, { guides: [] } as unknown as Survey, {})).toEqual({ sections: 0, lines: 0, skipped: [] });
    expect(() =>
      lay(model, {
        id: "expressway",
        points: [
          [0, 0],
          [100, 0],
        ],
        lanes: 8,
      }),
    ).toThrow(/separate carriageways/);
    expect(model.roads).toHaveLength(0);
  });
  it("fits a continuous approach on either side of a zebra and leaves openings at junctions", () => {
    const { model, data } = draft([
      main,
      line(
        "side",
        [
          [70, -60],
          [70, 60],
        ],
        { lanes: 1, width: 8 },
      ),
      line(
        "cross",
        [
          [0, -11],
          [0, 11],
        ],
        { highway: "footway", footway: "crossing", crossing: "zebra" },
      ),
    ]);
    const before = paved(model);
    expect(traceCrossings(model, data)).toEqual({ laid: 1, skipped: [] });
    expect(paintGround(model, data, {})).toMatchObject({ sections: 3, lines: 9 });
    const parts = model.areas!.filter((a) => a.lines?.length);
    expect(parts.map((a) => a.lines!.map((l) => l.style))).toEqual(Array(3).fill(["divider", "double", "divider"]));
    for (const a of parts) {
      const x = a.ring.map((p) => p[0]);
      for (const crossing of [0, 70]) expect(Math.max(...x) < crossing - 1.5 || Math.min(...x) > crossing + 1.5).toBe(true);
    }
    expect(paved(model)).toBeCloseTo(before, 3);
    expect(painted(model)).toMatchObject({ rows: 1, issues: [] });
    expect(paintGround(model, data, {}).lines).toBe(0);
    expect(() => trace(job, model, data, {})).toThrow(/replace/);
  });

  it("leaves an uncertain turning lane unpainted and can add a measured stroke", () => {
    const { model, data } = draft([
      line(
        "a",
        [
          [-60, 0],
          [60, 0],
        ],
        { lanes: 3 },
      ),
    ]);
    expect(paintGround(model, data, {}).skipped[0]!.guide).toBe("a");
    expect(
      paintGround(model, data, {
        id: "edge",
        points: [
          [-20, 6],
          [20, 6],
        ],
        style: "edge",
      }).lines,
    ).toBe(1);
    expect(
      paintGround(model, data, {
        id: "outside",
        points: [
          [-25, 15],
          [25, 15],
        ],
        style: "edge",
      }).lines,
    ).toBe(0);
  });

  it("splits at islands, detects missing bars and refuses an artificial kerb at a frame edge", () => {
    const { model } = draft([
      line(
        "east",
        [
          [5, -90],
          [5, 90],
        ],
        { width: 8 },
      ),
      line(
        "west",
        [
          [-5, -90],
          [-5, 90],
        ],
        { width: 8 },
      ),
    ]);
    const args = {
      across: [
        [-12, 0],
        [12, 0],
      ],
    };
    expect(() =>
      across(model, args, [
        [-9, -50],
        [15, -50],
        [15, 50],
        [-9, 50],
      ]),
    ).toThrow(/edge/);
    expect(across(model, args)).toBe(2);
    expect(() => across(model, args)).toThrow(/in the way/);
    expect(painted(model)).toMatchObject({ rows: 2, issues: [] });
    model.areas![0]!.marks![0]!.u += 2.5;
    expect(painted(model).issues.length).toBeGreaterThan(0);
  });

  it("preserves all the bars when more than one fragment is needed", () => {
    const { model } = draft();
    for (let i = 0; i <= most.marks; i++)
      across(model, {
        across: [
          [i * 10, -10],
          [i * 10, 10],
        ],
      });
    expect(model.areas!.length).toBeGreaterThan(1);
    expect(painted(model)).toMatchObject({ rows: most.marks + 1, issues: [] });
  });

  it("measures complete bars through a tile seam, and sends the project's part of the tiles above", () => {
    const task = { ...job, cells: [32768, 32768, 32769, 32768] as const };
    const model = emptyDocument(task);
    const seam = plane.column(16, 32769);
    lay(model, {
      id: "straddling",
      points: [
        [seam, -60],
        [seam, 60],
      ],
      lanes: 4,
      width: 14,
    });
    crossing(model, { id: "straddling", v: 60, stop: "both" });
    const { doc, back } = compile(task, model);
    expect(back.map((t) => t.tile.zoom)).toEqual([16, 16, 15, 14]);
    expect(axialReview(doc, back)).toMatchObject({ rows: 1, stops: 2, issues: [] });
  });

  it("checks the foot and underside and moves only the generated supports on a re-lay", () => {
    const { model } = draft();
    const road = {
      id: "deck",
      points: [
        [0, -80],
        [0, 80],
      ],
      height: 8,
      lanes: 3,
      piers: 30,
    };
    expect(lay(model, road)).toMatch(/1 pier\(s\) moved/);
    const { doc, back } = compile(job, model);
    const clash = roomFor(
      doc,
      back.map((t) => t.tile),
    );
    expect(doc.structures!.map(clash)).toEqual([null, null, null, null, null]);
    expect(section(doc.roads[0]!, 40)).toMatchObject({ z: 8, underside: 7 });
    lay(model, { ...road, piers: 0 });
    expect(model.structures).toEqual([]);
  });

  it("puts a connected road on the map by publish alone: a second finish sends nothing", async () => {
    const files = await fresh(),
      model = parseModel(structuredClone(practice));
    delete model.training;
    model.observations = [{ id: "seen", source: "Fixture" }];
    const online = { ...job, site: "https://test.invalid" },
      access = { site: online.site, key: "k" },
      version = "a".repeat(64);
    const imaging = nodeImaging(),
      template = new URL("../src/roads/paint.html", import.meta.url);
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    let archive = new Uint8Array(),
      marks: unknown = null;
    const network = vi.fn(async (_: unknown, init?: RequestInit) => {
      if (init?.method !== "POST") return Response.json({ version, archive: sha(archive), bytes: archive.length, tiles: readArchive(archive).size, marks });
      const form = init.body as FormData;
      archive = new Uint8Array(await (form.get("roads.pmtiles") as Blob).arrayBuffer());
      marks = JSON.parse(await (form.get("marks.json") as Blob).text());
      return Response.json({ version, map: "https://test.invalid/map/#road" });
    });
    vi.stubGlobal("fetch", network);
    await projectFiles(files, online, model);
    await saveModel(files, model);
    const run = async (step: "finish" | "publish") => {
      const active = await loadJob(files);
      return finish(files, imaging, active.job, active.model, template, access, step);
    };
    await expect(run("publish")).rejects.toThrow(/No unchanged review/);
    expect(await run("finish")).toBe(true);
    expect(await run("finish")).toBe(true);
    expect(network).not.toHaveBeenCalled();
    expect(await run("publish")).toBe(true);
    const posts = () => network.mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts()).toHaveLength(1);
    expect((await loadJob(files)).job.version).toBe(version);
    // Its part of every tile of zooms 15 and 14 its cell is in went with it.
    expect([...readArchive(archive).values()].map((bytes) => decodeRoadTile(bytes).zoom).sort()).toEqual([14, 15, 16]);
    expect(said.mock.calls.flat().join("\n")).toMatch(/z14: 1 tiles, 1 of them the project's part of a tile with a limit by its share, peak \d+\/3500 triangles, bridge 0\/3000, shadow \d+\/6500/);
    // A project reviewed and published by a generator that sent other tiles is built anew, unchanged, and sent again.
    const now = await loadJob(files),
      last = (await readJSON<{ source: string; map?: string }>(files, "review.json"))!;
    expect(last.map).toBeTruthy();
    await files.write("review.json", JSON.stringify({ ...last, source: sha(JSON.stringify([now.job, now.model])) }));
    await expect(run("publish")).rejects.toThrow(/No unchanged review/);
    expect(await run("finish")).toBe(true);
    expect(posts()).toHaveLength(1);
    expect(await run("publish")).toBe(true);
    expect(posts()).toHaveLength(2);
    expect((await readJSON<{ map?: string }>(files, "review.json"))!.map).toBeTruthy();
  }, 40000);

  it("reviews a bridge with its tile of zoom 13: counted, drawn from above and packed as the archive's least zoom", async () => {
    const files = await fresh(),
      model = parseModel(structuredClone(span));
    const at = model.origin,
      task = { ...job, at, cells: boxAround(at), id: roadId(at) };
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    await projectFiles(files, task, model);
    await saveModel(files, model);
    expect(await finish(files, nodeImaging(), task, model, new URL("../src/roads/paint.html", import.meta.url), local, "check")).toBe(true);
    expect(said.mock.calls.flat().join("\n")).toMatch(/z13: 1 tiles of bridges alone, peak \d+\/12000 triangles in all, shadow \d+\/12000/);
    expect(await files.read("build/above-13.png")).not.toBeNull();
    const archive = (await files.read(archiveFile))!;
    expect([...archive.subarray(100, 102)]).toEqual([13, 16]);
    expect([...readArchive(archive).values()].map((bytes) => decodeRoadTile(bytes).zoom)).toContain(13);
    const report = await readJSON<{ tiles: { zoom: number; missing: string | null }[] }>(files, "build/report.json");
    expect(report!.tiles.filter((t) => t.zoom === 13)).toEqual([expect.objectContaining({ missing: null })]);
  }, 15000);

  it("invalidates review after an edit or archive change and never sends local work", async () => {
    const files = await fresh(),
      model = parseModel(structuredClone(practice));
    const imaging = nodeImaging(),
      template = new URL("../src/roads/paint.html", import.meta.url);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const network = vi.fn();
    vi.stubGlobal("fetch", network);
    await projectFiles(files, job, model);
    await saveModel(files, model);
    const run = async (retry = false) => {
      const active = await loadJob(files);
      return finish(files, imaging, active.job, active.model, template, local, retry ? "upload" : "finish");
    };
    expect(await run()).toBe(true);
    await expect(run(true)).rejects.toThrow(/accept/);
    await files.write(archiveFile, "modified");
    await expect(run(true)).rejects.toThrow(/unchanged/);
    expect(await run()).toBe(true);
    expect(await readJSON(files, "review.json")).toMatchObject({ accepted: false });
    expect(await run()).toBe(true);
    expect(await readJSON(files, "review.json")).toMatchObject({ accepted: true });
    await saveModel(files, model);
    expect(await files.read("review.json")).toBeNull();
    expect(network).not.toHaveBeenCalled();
  }, 40000);
});
