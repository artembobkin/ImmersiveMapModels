// What the agent decided of the photos a search showed it: looked at,
// imported, rejected and why. Kept in the building's folder, so that a later
// search says it beside each photo and none is judged twice.

import type { SourceName } from "./sources/Found.ts";

export type Verdict = "seen" | "imported" | "rejected";

/** A photo something was decided of. */
export interface SavedFound {
  source: SourceName;
  id: string;
  verdict: Verdict;
  why: string | null;
  /** Its number here, once imported. */
  photo: number | null;
}

/** What is decided of a photo now. */
export interface FoundSave {
  source: SourceName;
  id: string;
  verdict: Verdict;
  why?: string;
  photo?: number;
}

/** Where the decisions are kept. */
export interface FoundReferences {
  load(): Promise<SavedFound[]>;
  save(saves: readonly FoundSave[]): Promise<void>;
}

/** A photo's key among the saved: its source and its id. */
export const savedKey = (source: string, id: string) => `${source}/${id}`;

/** A decision over the one before it: a look undoes no import or rejection, which replace each other. */
export function decided(old: SavedFound | undefined, s: FoundSave): SavedFound {
  if (s.verdict === "seen" && old) return old;
  return { source: s.source, id: s.id, verdict: s.verdict, why: s.why ?? null, photo: s.photo ?? old?.photo ?? null };
}

/** What was decided of a photo before, said after its line; empty for one only listed. `imported` when the task has it imported already. */
export function markOf(s: SavedFound | undefined, imported: boolean): string {
  if (imported) return " [imported]";
  if (!s?.verdict) return "";
  if (s.verdict === "imported") return ` [imported before${s.photo ? ` as #${s.photo}` : ""}, not in this task: import_references it again to count it here]`;
  if (s.verdict === "rejected") return ` [rejected before${s.why ? `: ${s.why}` : ""}]`;
  return " [looked at before]";
}
