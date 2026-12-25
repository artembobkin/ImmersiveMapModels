// Evidence for one building. Looking through a contact sheet, studying a
// particular photo and comparing it with the current model are different
// steps. Only the local work file keeps the photo stamps, never the recipe.

import type { BuildingPhoto } from "./Views.ts";
import type { Work } from "./Work.ts";

export interface FacadeEvidence {
  sides: { name: string; walls: number[]; photos: number[] }[];
  pending: string[];
  hints?: string[];
}

export interface PhotoReview {
  /** A new frame or a corrected camera needs a fresh look. */
  frame: string;
  /** Only render_view, after the latest change, counts as a comparison. */
  compared?: number;
}

export function recordLook(work: Work, photo: BuildingPhoto, comparison = false): void {
  const frame = JSON.stringify(photo);
  const views = work.views ??= {};
  if (views[photo.id]?.frame !== frame) views[photo.id] = { frame };
  if (comparison) views[photo.id]!.compared = work.clock;
}

/** Give the same, actionable checklist on resuming a task and before publishing it. */
export function facadeReview(work: Work, photos: readonly BuildingPhoto[], evidence: FacadeEvidence) {
  const pending = [...evidence.pending];
  if (!work.above) pending.push("call view_above to check the roof and footprint");
  const studied = new Set<number>(), compared = new Set<number>();
  for (const photo of photos) {
    const view = work.views?.[photo.id];
    if (!view || view.frame !== JSON.stringify(photo)) continue;
    studied.add(photo.id);
    if (view.compared === work.clock) compared.add(photo.id);
  }
  const missing: string[] = [];
  const lines = evidence.sides.map(({ name, walls, photos: ids }) => {
    const seen = ids.find((id) => studied.has(id)), checked = ids.find((id) => compared.has(id));
    const wall = walls.length ? ` (walls ${walls.join(", ")})` : "";
    const head = `${name}${wall}: `;
    if (!ids.length) {
      missing.push(name);
      return head + "no matching photo. Report the inferred details and keep them restrained.";
    }
    const list = ids.join(", ");
    if (checked !== undefined) return head + `compared with ${checked}. Photos: ${list}.`;
    const next = seen !== undefined ? `render_view(photo: ${seen}) on the final model` : `view_photo(photo: ${ids[0]}) then render_view on the final model`;
    pending.push(name + ": " + next);
    return head + `photos: ${list}. Next: ${next}.`;
  });
  // A small or round landmark may have no distinct hull facades. A roof alone
  // is still insufficient evidence for its appearance from the street.
  if (!evidence.sides.some((s) => s.photos.length)) {
    const street = photos.filter((p) => p.lens !== "aerial");
    if (!street.length) pending.push("find and import a street photo of this building before publishing");
    else if (evidence.sides.length) pending.push("no facade has a usable view: check view_photo and place_photo or import a matching street view");
    else if (!street.some((p) => compared.has(p.id))) pending.push("compare a street photo with render_view");
  }
  return { pending, missing, report: "\n\nFACADE CHECKS (one photo can show two sides):\n" + [...lines, ...evidence.hints ?? []].join("\n")
    + (pending.length ? "\nBefore acceptance:\n- " + pending.join("\n- ") : "\nPhotos compared for every documented side.") };
}
