// The WebAssembly that writes a model tile (`./pkg`, compiled from Rust),
// loaded once from the file beside this one.

import { readFile } from "node:fs/promises";
import { initSync } from "./pkg/archive_wasm.js";

export * from "./pkg/archive_wasm.js";

let ready: Promise<void> | undefined;

/** Resolves once the module can be called. */
export function loadArchiveWasm(): Promise<void> {
  ready ??= readFile(new URL("./pkg/archive_wasm_bg.wasm", import.meta.url)).then((module) => {
    initSync({ module });
  });
  return ready;
}
