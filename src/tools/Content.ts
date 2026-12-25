// What a tool answers: a text, or a picture as base64 with
// its type. And the refusal a tool throws, which the agent reads as the
// call's error (`isError: true`).

import { fitted, type Imaging } from "../imaging/Images.ts";

export type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

export interface ToolResult {
  content: Content[];
  isError: boolean;
}

/** A tool as the agent sees it: its name, what it does, its arguments' schema. */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** A refusal: its message is what the agent is told. */
export class ToolFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolFailure";
  }
}

export function text(s: string): Content {
  return { type: "text", text: s };
}

export function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function isPng(bytes: Uint8Array): boolean {
  return bytes[0] === 0x89 && bytes[1] === 0x50;
}

/** A picture for the agent; a large PNG (a screenshot) shrunk to a JPEG of 1400 px, as the editor's `image`. */
export async function image(bytes: Uint8Array, imaging?: Imaging): Promise<Content> {
  if (isPng(bytes) && bytes.length > 900_000 && imaging) {
    const p = await imaging.decode(bytes);
    if (p) return { type: "image", data: base64(await fitted(imaging, p, 1400)), mimeType: "image/jpeg" };
  }
  return { type: "image", data: base64(bytes), mimeType: isPng(bytes) ? "image/png" : "image/jpeg" };
}

/** A thrown error as the text the agent reads. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
