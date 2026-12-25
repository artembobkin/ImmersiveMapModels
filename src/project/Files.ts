// A project's files: read, written, listed and removed by path, through
// the backend's API (`ApiFiles`, kept in S3 by the server), or in memory
// for the tests (`MemoryFiles`). Every part of the page that touches the
// project goes through this one interface, with paths in the macOS
// editor's data folder layout.

export interface FileEntry {
  readonly path: string;
  readonly size: number;
  readonly modified: string;
}

export interface Files {
  read(path: string): Promise<Uint8Array | null>;
  write(path: string, data: Uint8Array | string, contentType?: string): Promise<void>;
  /** Removes a file, or everything under a path ending in "/". */
  remove(path: string): Promise<void>;
  list(prefix: string): Promise<FileEntry[]>;
  /** The URL the file is served at, for what reads it by itself (the engine's archive). */
  url(path: string): string;
}

const decoder = new TextDecoder();

export async function readText(files: Files, path: string): Promise<string | null> {
  const data = await files.read(path);
  return data ? decoder.decode(data) : null;
}

export async function readJSON<T>(files: Files, path: string): Promise<T | null> {
  const text = await readText(files, path);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** JSON as the editor writes it: two spaces, keys sorted, so a diff between the two reads well. */
function stableJSON(value: unknown): string {
  return JSON.stringify(sortKeys(value), null, 2);
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys((value as Record<string, unknown>)[key]);
    return out;
  }
  return value;
}

export async function writeJSON(files: Files, path: string, value: unknown): Promise<void> {
  await files.write(path, stableJSON(value), "application/json");
}

/** Whether a path is one the server takes: relative, no empty, "." or ".." parts. */
function isPath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.includes("\\")) return false;
  const parts = path.replace(/\/$/, "").split("/");
  return parts.every((p) => p !== "" && p !== "." && p !== "..");
}

/** Files held in memory: the tests' project. */
export class MemoryFiles implements Files {
  readonly files = new Map<string, { data: Uint8Array; modified: string }>();

  url(path: string): string {
    return `memory:${path}`;
  }

  async read(path: string): Promise<Uint8Array | null> {
    return this.files.get(path)?.data ?? null;
  }

  async write(path: string, data: Uint8Array | string): Promise<void> {
    if (!isPath(path)) throw new Error(`Not a path: ${path}`);
    this.files.set(path, { data: typeof data === "string" ? new TextEncoder().encode(data) : data, modified: new Date().toISOString() });
  }

  async remove(path: string): Promise<void> {
    if (path.endsWith("/")) {
      for (const key of [...this.files.keys()]) if (key.startsWith(path)) this.files.delete(key);
    } else {
      this.files.delete(path);
    }
  }

  async list(prefix: string): Promise<FileEntry[]> {
    return [...this.files.entries()]
      .filter(([path]) => path.startsWith(prefix))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([path, f]) => ({ path, size: f.data.length, modified: f.modified }));
  }
}
