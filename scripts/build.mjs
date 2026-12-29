// Builds `dist/`, what `./immersive` runs: the whole generator in one file,
// with the files it reads beside it. It is kept in the repository, so that
// whoever clones it installs nothing; CI refuses one that is not of `src/`.
//
// The file stands two folders deep, as `src/cli/main.ts` does, for both find
// `work/` from their own place.

import { build } from "esbuild";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, ".."), out = join(root, "dist", "cli");
await mkdir(out, { recursive: true });
// Skia, downloaded there, stays.
for (const name of await readdir(out)) if (name !== "node_modules") await rm(join(out, name), { recursive: true });

const { metafile } = await build({
  absWorkingDir: root, entryPoints: ["src/cli/main.ts"], outfile: "dist/cli/main.mjs", bundle: true, platform: "node", target: "node22", format: "esm",
  external: ["@napi-rs/canvas"], minify: true, charset: "utf8", legalComments: "none", metafile: true, logLevel: "warning",
});

// Each by the path its reader gives, from the reader's own place.
const assets = {
  "nyc-view.html": "src/architecture/view.html",
  "nyc.md": "docs/nyc.md",
  "paint.html": "src/roads/paint.html",
  "road-workflow.md": "docs/road-workflow.md",
  "pkg/archive_wasm_bg.wasm": "src/archive/pkg/archive_wasm_bg.wasm",
  "fonts/LiberationSans-Bold.ttf": "src/generator/fonts/LiberationSans-Bold.ttf",
  "fonts/LiberationSans-LICENSE.txt": "src/generator/fonts/LiberationSans-LICENSE.txt",
  "manifold.wasm": "node_modules/manifold-3d/manifold.wasm",
};
for (const [to, from] of Object.entries(assets)) {
  await mkdir(dirname(join(out, to)), { recursive: true });
  await copyFile(join(root, from), join(out, to));
}

// The licences of the packages in the file.
const packages = [...new Set(Object.keys(metafile.inputs).flatMap((p) => /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(p)?.[1] ?? []))].sort();
const texts = await Promise.all(packages.map(async (name) => {
  const folder = join(root, "node_modules", name), { version, license } = JSON.parse(await readFile(join(folder, "package.json"), "utf8"));
  const file = (await readdir(folder)).find((f) => /^licen[cs]e/i.test(f));
  return `${name} ${version}: ${license ?? "see its page"}\n\n${file ? (await readFile(join(folder, file), "utf8")).replace(/\r/g, "").trim() : `https://www.npmjs.com/package/${name}`}\n`;
}));
await writeFile(join(out, "LICENSES.txt"), `The packages built into main.mjs.\n\n${texts.join(`\n${"-".repeat(72)}\n\n`)}`);
console.log(`dist/cli/main.mjs, with ${packages.join(", ")}`);
