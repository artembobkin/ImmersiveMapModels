// The one part of the generator that is not JavaScript: Skia, which reads and
// draws pictures (`@napi-rs/canvas`). It is downloaded once, for this computer
// alone, from npm's registry and checked, so that npm itself is not needed.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve, sep } from "node:path";
import { gunzipSync } from "node:zlib";

/** The version, the same as in package.json, and what each package's archive must be. */
export const version = "1.2.1";
const sums = {
  canvas: "sha512-dTFJYKi4eE9Yr9FlLi7hN/Q+15VVmpnA1HrKkTzGQuWiVw5MWBL2reLXAaXUMENmzKxtlqYCtCp1NIeQqx+uEA==",
  "canvas-android-arm64": "sha512-CtM+0Xieqc8jMyIm6sPLbnvDut4/BmSAP+HQnbbwPcw3ZG+bY1NhwndtpOzAPcNbIPyWuiShSF99/Ja7vYeXbw==",
  "canvas-darwin-arm64": "sha512-DazlaWwTa1xIdROpA8e95ttU4yNedl6brXbqBm+upoQ/1WIpmDu4zwanYp6ftGIbrjMld/OjJK15kFrDPWLoEQ==",
  "canvas-darwin-x64": "sha512-XU9zFjeRusfeP49/Dk4CNqvMzxOiBtrl6Qoyndp2Wxk0LhJxgiUhhSMGLIripipZZKfKJOo1h/k8FswMVk0PuA==",
  "canvas-linux-arm-gnueabihf": "sha512-24R1MI8ZcWSrqU5rD+hRelWsoExMc4Bo8vRbIIge4f5X97P4pvrPMIMV0e5szSyU9y5aF8gA+CCXwWWRwFthYg==",
  "canvas-linux-arm64-gnu": "sha512-2pxxAlQ3wTYxqZnuqXhQbE4sTvLC1/dYkuPpudggCgvQXRb6KYm6K01UAL2kWqpkTqFmy6kHfIjLJ/86vQhOnQ==",
  "canvas-linux-arm64-musl": "sha512-+Ksk8ilbmbA4oMu+BfOL/WZMeDY0Z40TblthqS8Ssr6K7MFXh9707O1H3uJcVx3H7plXWsDuycGai20FBRO0sg==",
  "canvas-linux-riscv64-gnu": "sha512-B7Y0cljUn/kTmDiSJ7q94axEvQMJLoJZX8FDf8+JdvAkQiUR2tHnDomGIxtHsvXGmzf3UE736YdtvNLEfCDjdg==",
  "canvas-linux-x64-gnu": "sha512-1/7y8Yx589PcQE8Xuvc0ZLRwEsjA1FonfV+ZWUS4s+pwI6Aa5i+VHUhAv+pR1692A+mIjuaH5FpH89+CFK0Nng==",
  "canvas-linux-x64-musl": "sha512-fiO90vFdt9Kq3v+sPHSczzbpRi2CTMx6NQdfD31zfJFeouXVR8EeiGyHpXuV5wwE6ui7IQLmVTHq7Uz3V0xq/w==",
  "canvas-win32-arm64-msvc": "sha512-COZrzxhGGpWwP+3xMtppDz3J7ycLKsIZfClKxAmJRZFR5sVmiujy+ShnMyzmQtzTzpFInxkzQ35maAxYjR88kA==",
  "canvas-win32-x64-msvc": "sha512-oPzPLrFlox/NAcqVVT8mHaXF0FsQ2XXX3nWy/l5yV/NksxBf9V/nnCes+O5fz+xzzwDNVjL5EOk7+siz5HmfCA==",
};

const root = resolve(import.meta.dirname, "..");
/** Where the built command, `dist/cli/main.mjs`, looks for it. */
const folder = join(root, "dist", "cli", "node_modules", "@napi-rs");

/** The package of this computer's system and processor. */
function own() {
  const { platform, arch } = process;
  if (platform !== "linux") return `canvas-${platform}-${arch}${platform === "win32" ? "-msvc" : ""}`;
  // Alpine and its like have another C library than the rest.
  process.report.excludeNetwork = true;
  const libc = process.report.getReport().header.glibcVersionRuntime ? "gnu" : "musl";
  return `canvas-linux-${arch === "arm" ? "arm-gnueabihf" : `${arch}-${libc}`}`;
}

const isThere = (path) => {
  try {
    return JSON.parse(readFileSync(join(path, "package.json"), "utf8")).version === version;
  } catch {
    return false;
  }
};

/** The files of a package's archive, each by its path in the package. */
function* filesOf(archive) {
  const tar = gunzipSync(archive), word = (from, to) => tar.toString("utf8", from, to).replace(/\0[^]*$/, "");
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = parseInt(word(at + 124, at + 136), 8), kind = word(at + 156, at + 157), prefix = word(at + 345, at + 500);
    const path = (prefix ? `${prefix}/` : "") + word(at, at + 100);
    if (kind === "0" || kind === "") yield { path: path.slice(path.indexOf("/") + 1), bytes: tar.subarray(at + 512, at + 512 + size) };
    at += 512 + Math.ceil(size / 512) * 512;
  }
}

async function get(name) {
  const registry = (process.env.npm_config_registry || "https://registry.npmjs.org").replace(/\/$/, "");
  const url = `${registry}/@napi-rs/${name}/-/${name}-${version}.tgz`;
  let archive;
  for (let tries = 1; ; tries++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
      if (!r.ok) throw new Error(`it answered ${r.status}`);
      archive = Buffer.from(await r.arrayBuffer());
      break;
    } catch (e) {
      if (tries === 3) throw new Error(`${url} could not be downloaded. Allow the network to registry.npmjs.org and run the command again`, { cause: e.cause instanceof Error ? e.cause : e });
    }
  }
  if (`sha512-${createHash("sha512").update(archive).digest("base64")}` !== sums[name]) throw new Error(`${url} is not the file expected (its SHA-512 differs): run the command again`);
  const part = await mkdtemp(join(folder, "part-"));
  try {
    for (const { path, bytes } of filesOf(archive)) {
      const to = resolve(part, path);
      if (!to.startsWith(part + sep)) throw new Error(`${url} has a file outside itself`);
      await mkdir(dirname(to), { recursive: true });
      await writeFile(to, bytes);
    }
    const to = join(folder, name);
    if (!isThere(to)) {
      await rm(to, { recursive: true, force: true });
      // Another command may have put it there meanwhile.
      await rename(part, to).catch((e) => {
        if (!isThere(to)) throw e;
      });
    }
  } finally {
    await rm(part, { recursive: true, force: true });
  }
}

/** Skia downloaded, unless it is here already or npm installed it. */
export async function canvasReady() {
  const mine = own(), names = ["canvas", mine];
  if (!names.every((n) => isThere(join(folder, n))) && !names.every((n) => isThere(join(root, "node_modules", "@napi-rs", n)))) {
    if (!sums[mine]) throw new Error(`there is no build of Skia (@napi-rs/canvas) for ${process.platform} on ${process.arch}: use another computer`);
    console.error("immersive: the first run: downloading Skia, which reads and draws pictures (registry.npmjs.org), 15 MB, once");
    await mkdir(folder, { recursive: true });
    await Promise.all(names.filter((n) => !isThere(join(folder, n))).map(get));
    console.error("immersive: ready");
  }
  try {
    createRequire(join(root, "dist", "cli", "main.mjs"))("@napi-rs/canvas");
  } catch (e) {
    throw new Error(`Skia (@napi-rs/canvas, ${mine}) does not run on this system. If it lacks a library named here, install that; if the file is damaged, delete ${existsSync(folder) ? folder : join(root, "node_modules")} and run the command again`, { cause: e.cause instanceof Error ? e.cause : e });
  }
}
