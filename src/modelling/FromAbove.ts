// The building from straight above, out of imagery taken from satellites and
// planes. The tiles round the building are put together into one picture,
// north up, and the same again with the building's outline and its walls'
// numbers over it, as the photos' plan has them (`PhotoPlan.ts`).
//
// The site says where the tiles are and whom they are owed to. They are asked
// for from here, shown to the agent and kept nowhere, and those they are owed
// to are named on the picture.

import { askPhotos } from "../photos/SitePhotos.ts";
import type { Imaging, Picture } from "../imaging/Images.ts";

interface Point {
  x: number;
  y: number;
}

/** Where the imagery's tiles are, `{z}`, `{y}` and `{x}` in their address, and whom it is owed to. */
export interface Imagery {
  tiles: string;
  credit: string;
}

export const imagery = (): Promise<Imagery> => askPhotos<Imagery>("above");

/** The deepest zoom asked, a third of a metre a pixel, and the coarsest worth showing. */
const deepest = 19, coarsest = 16;
/** A tile under this many bytes is the service's grey "no imagery here yet". */
const blank = 4000;
/** The metres shown round the building's farthest corner, the least and the most shown across, and the picture's side. */
const room = 12, leastAcross = 60, mostAcross = 600, side = 1024;

/** A tile's bytes by its address; null when it did not come. */
export type TileFetch = (url: string) => Promise<Uint8Array | null>;

export const fetchTile: TileFetch = async (url) => {
  const r = await fetch(url).catch(() => null);
  return r?.ok ? new Uint8Array(await r.arrayBuffer()) : null;
};

export interface Above {
  /** The picture alone, and the same with the building's outline and its walls' numbers. */
  plain: Uint8Array;
  marked: Uint8Array;
  /** Metres from edge to edge, and what a pixel of the imagery is on the ground. */
  across: number;
  metresPerPixel: number;
}

/**
 * The view: `centre` the building's longitude and latitude, `outline` its
 * ring in metres east and north of it, counter-clockwise as its walls are
 * numbered. `across` metres are shown, by default the building with some
 * room. Null where the service has no imagery sharp enough.
 */
export async function viewFromAbove(imaging: Imaging, tile: TileFetch, source: Imagery, centre: readonly [number, number], outline: readonly Point[], across?: number): Promise<Above | null> {
  const addressOf = (z: number, x: number, y: number) => source.tiles.replace("{z}", String(z)).replace("{y}", String(y)).replace("{x}", String(x));
  const reach = Math.max(...outline.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))), 1);
  const shown = Math.min(mostAcross, Math.max(across ?? (reach + room) * 2, across === undefined ? leastAcross : 20));
  const lat = (centre[1] * Math.PI) / 180;
  const place = (z: number) => {
    const n = 2 ** z;
    return { x: ((centre[0] + 180) / 360) * n * 256, y: ((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2) * n * 256, metres: (156_543.033_92 * Math.cos(lat)) / n };
  };
  // No deeper than the picture can show, and no deeper than the service has here.
  let z = Math.min(deepest, Math.max(coarsest, Math.ceil(Math.log2((156_543.033_92 * Math.cos(lat) * side) / shown))));
  const pictures = new Map<string, Picture | null>();
  for (; z >= coarsest; z--) {
    const at = place(z);
    const first = await tile(addressOf(z, Math.floor(at.x / 256), Math.floor(at.y / 256)));
    if (first && first.length >= blank) {
      pictures.set(`${Math.floor(at.x / 256)}/${Math.floor(at.y / 256)}`, await imaging.decode(first));
      break;
    }
  }
  if (z < coarsest) return null;
  const at = place(z), k = side / shown * at.metres, half = side / 2 / k;
  const names: [number, number][] = [];
  for (let ty = Math.floor((at.y - half) / 256); ty <= Math.floor((at.y + half) / 256); ty++) for (let tx = Math.floor((at.x - half) / 256); tx <= Math.floor((at.x + half) / 256); tx++) names.push([tx, ty]);
  await Promise.all(names.filter(([tx, ty]) => !pictures.has(`${tx}/${ty}`)).map(async ([tx, ty]) => {
    const bytes = await tile(addressOf(z, tx, ty));
    pictures.set(`${tx}/${ty}`, bytes ? await imaging.decode(bytes) : null);
  }));
  const s = imaging.surface(side, side), c = s.context;
  c.fillStyle = "rgb(40, 40, 40)";
  c.fillRect(0, 0, side, side);
  for (const [tx, ty] of names) {
    const p = pictures.get(`${tx}/${ty}`);
    // A hair over its square, so no seam shows between two tiles.
    if (p) c.drawPicture(p, side / 2 + (tx * 256 - at.x) * k, side / 2 + (ty * 256 - at.y) * k, 256 * k + 0.5, 256 * k + 0.5);
  }
  const label = (text: string, x: number, y: number) => {
    c.fillStyle = "rgb(0, 0, 0)";
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) c.fillText(text, x + dx, y + dy);
    c.fillStyle = "rgb(255, 255, 255)";
    c.fillText(text, x, y);
  };
  const credits = () => {
    c.textBaseline = "middle";
    c.font = "bold 15px sans-serif";
    label("N ↑", 10, 16);
    c.font = "13px sans-serif";
    label(`${Math.round(shown)} m across`, 10, 36);
    label(`Imagery: ${source.credit}`, 10, side - 12);
  };
  credits();
  const plain = await imaging.encode(s, "image/jpeg", 0.9);
  // The outline and the walls' numbers, on their outer side.
  const scale = side / shown, X = (x: number) => side / 2 + x * scale, Y = (y: number) => side / 2 - y * scale;
  c.strokeStyle = "rgb(255, 40, 40)";
  c.lineWidth = 2;
  c.beginPath();
  outline.forEach((q, i) => (i === 0 ? c.moveTo(X(q.x), Y(q.y)) : c.lineTo(X(q.x), Y(q.y))));
  c.closePath();
  c.stroke();
  c.font = "bold 15px sans-serif";
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // A wall too short to read a number by has none.
    if (l * scale >= 18) label(String(i), X((a.x + b.x) / 2 + ((b.y - a.y) / l) * (12 / scale)) - 4, Y((a.y + b.y) / 2 - ((b.x - a.x) / l) * (12 / scale)));
  });
  return { plain, marked: await imaging.encode(s, "image/jpeg", 0.9), across: shown, metresPerPixel: at.metres };
}
