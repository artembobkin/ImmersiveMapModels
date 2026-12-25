// The project's files as a folder on this machine: what the tools read and
// write (`project/Files.ts`), each path a file under the root.

import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { FileEntry, Files } from "../project/Files.ts";

const missing = (e: unknown) => ["ENOENT", "ENOTDIR"].includes((e as { code?: string }).code ?? "");

export class DiskFiles implements Files {
  private writes = 0;

  constructor(readonly root: string) {}

  /** Where a path of the project is on the disk, never outside the root. */
  at(path: string): string {
    const full = resolve(this.root, path);
    if (full !== this.root && !full.startsWith(this.root + sep)) throw new Error(`Not a path of the project: ${path}`);
    return full;
  }

  url(path: string): string {
    return pathToFileURL(this.at(path)).href;
  }

  async read(path: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(this.at(path)));
    } catch (e) {
      if (missing(e)) return null;
      throw e;
    }
  }

  /** Written beside its place and moved there, so a run cut short leaves the file of before. */
  async write(path: string, data: Uint8Array | string): Promise<void> {
    const to = this.at(path), part = `${to}.${process.pid}-${++this.writes}.part`;
    await mkdir(dirname(to), { recursive: true });
    await writeFile(part, data);
    await rename(part, to);
  }

  async remove(path: string): Promise<void> {
    if (this.at(path) === this.root) throw new Error("The whole project is not removed");
    await rm(this.at(path), { recursive: path.endsWith("/"), force: true });
  }

  async list(prefix: string): Promise<FileEntry[]> {
    const folder = this.at(prefix.slice(0, prefix.lastIndexOf("/") + 1));
    let found;
    try {
      found = await readdir(folder, { recursive: true, withFileTypes: true });
    } catch (e) {
      if (missing(e)) return [];
      throw e;
    }
    const out: FileEntry[] = [];
    for (const f of found) {
      if (!f.isFile() || f.name.endsWith(".part")) continue;
      const full = join(f.parentPath, f.name), path = relative(this.root, full).split(sep).join("/");
      if (!path.startsWith(prefix)) continue;
      const s = await stat(full);
      out.push({ path, size: s.size, modified: s.mtime.toISOString() });
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : 1));
  }
}
