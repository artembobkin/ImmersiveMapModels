// What the tools take from a browser, given to them under Node: the GPU
// (`webgpu`), and `fetch`, by which a path of the site's own
// (`/api/internal/...`) goes to the generator's API there with the person's
// key. The key goes to that API alone, never to another address.

import { create, globals } from "webgpu";

export interface SiteAccess {
  /** The site's address, no slash at its end. */
  site: string;
  key: string;
}

const own = "/api/internal/";
/** The site's API for the generator, which takes the key. */
export const generatorApi = "/api/generator/";

/** Where a request goes, and whether the key goes with it. */
export function addressed(asked: string, access: SiteAccess): { url: string; keyed: boolean } {
  const url = new URL(asked, `${access.site}/`);
  if (url.origin !== new URL(access.site).origin) return { url: url.href, keyed: false };
  if (url.pathname.startsWith(own)) url.pathname = generatorApi + url.pathname.slice(own.length);
  return { url: url.href, keyed: url.pathname.startsWith(generatorApi) };
}

/** The services that turn a program without a name away are told a plain one. */
const agent = "model-generator/1.0";

/** The longest a request is waited for, in milliseconds: an answer that never comes is said, and the command ends. */
const longest = 60_000;

export function host(access: () => SiteAccess): void {
  Object.assign(globalThis, globals);
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { gpu: create([]), userAgent: agent, language: "en" } });
  Object.defineProperty(globalThis, "location", { configurable: true, get: () => ({ origin: access().site, href: `${access().site}/` }) });
  const network = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    if (input instanceof Request) return network(input, init);
    const { url, keyed } = addressed(String(input), access());
    const headers = new Headers(init.headers);
    if (!headers.has("User-Agent")) headers.set("User-Agent", agent);
    if (keyed) headers.set("Authorization", `Bearer ${access().key}`);
    const { credentials: _cookies, ...rest } = init;
    return network(url, { signal: AbortSignal.timeout(longest), ...rest, headers, ...(keyed ? { redirect: "error" } : {}) });
  }) as typeof fetch;
}
