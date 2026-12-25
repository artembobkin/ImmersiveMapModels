// The archive's WebAssembly (crates/archive-wasm, built into ./pkg by
// scripts/build-wasm.sh) loaded once: in the browser from the URL Vite
// gives the .wasm file, under Node (vitest) from the file's bytes, since
// Node's fetch takes no file: URL.

import init, { initSync } from "./pkg/archive_wasm.js";

export * from "./pkg/archive_wasm.js";

let ready: Promise<void> | undefined;

/** Resolves once the module can be called. */
export function loadArchiveWasm(): Promise<void> {
  ready ??= (async () => {
    const url = new URL("./pkg/archive_wasm_bg.wasm", import.meta.url);
    const node = (globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node;
    const isNode = typeof node === "string" && url.protocol === "file:";
    if (isNode) {
      const fs: { readFile(u: URL): Promise<Uint8Array> } = await import(/* @vite-ignore */ "node:fs/promises" as string);
      initSync({ module: await fs.readFile(url) });
    } else {
      await init({ module_or_path: url });
    }
  })();
  return ready;
}
