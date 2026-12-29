// A window is addressed by house, facade, bay and storey. The same cell
// and window byte reach the map's lamp selector on a painted wall and on
// every physical pane, including the halves of a glazed shop door.
import { windowByte } from "../render/DrawnWalls.ts";
import { lightCodes } from "../render/WindowLights.ts";
import { openingSize, type House, type Opening } from "./Layout.ts";

export interface Room { u: number; v: number; shape: number; lamp: number }
export const modelledPane = 0x30;

export function room(h: House, frame: { cos: number; sin: number }, pitch: number, bay: number, row: number, kind: Opening): Room {
  const face = frame.cos === 1 ? 0 : frame.cos === -1 ? 1 : frame.sin === 1 ? 2 : 3;
  const { sill, head, width, base, top } = openingSize(h, kind, pitch, row, face === 0);
  const shape = windowByte(Math.min(width / pitch, Math.floor((1 - 0.72 / pitch) * 16) / 16),
    (head - sill) / (top - base), kind === "arch");
  const lamp = kind === "store" || (kind === "door" && h.style.ground.kind === "shop") ? lightCodes.shop
    : kind === "door" ? lightCodes.stairs : lightCodes.home;
  return { u: 16 + ((h.seed + face * 37) % 191) + bay, v: 16 + row, shape, lamp };
}
