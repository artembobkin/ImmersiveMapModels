// A project's files: read, written, listed and removed by path, in a folder
// on this computer (`DiskFiles`). All that touches the project goes through
// this one interface.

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
