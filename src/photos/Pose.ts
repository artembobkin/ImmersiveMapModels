// A photo's camera as the modelling reads it: where it stood, which way it
// looked, and how wide its lens is.

import { attitudeOf } from "./Attitude.ts";

export type SourcePose = { lat: number; lon: number; heading: number; attitude: [number, number, number, number]; fov: number | null; up?: number } | { error: string };

/** A pose worked out by the tools: where the camera stood and which way it looked. */
export interface PoseHint {
  lat: number;
  lon: number;
  heading: number;
}

/** A camera at a place looking along a compass bearing, tilted up `pitch` degrees, its lens `fov` degrees across its longer side. */
export function headingPose(lat: number, lon: number, heading: number, pitch: number, fov: number | null, width: number, height: number): SourcePose {
  if (![lat, lon, heading, pitch].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { error: "no place or heading" };
  const b = (heading * Math.PI) / 180, p = (Math.max(-60, Math.min(60, pitch)) * Math.PI) / 180;
  const look: [number, number, number] = [Math.sin(b) * Math.cos(p), Math.cos(b) * Math.cos(p), Math.sin(p)];
  const h = Math.round((((heading % 360) + 360) % 360) * 10) / 10;
  return { lat, lon, heading: h, attitude: attitudeOf(look, height > width), fov: fov !== null && fov > 10 && fov < 170 ? Math.round(fov * 10) / 10 : null };
}

/** A camera looking straight down from `up` metres, `heading` where its picture's up looks: a few degrees short of down, so that it has a heading. */
export function abovePose(lat: number, lon: number, heading: number, up: number, fov: number, width: number, height: number): SourcePose {
  const b = (heading * Math.PI) / 180, p = (-87 * Math.PI) / 180;
  return { lat, lon, heading: Math.round(heading * 10) / 10, attitude: attitudeOf([Math.sin(b) * Math.cos(p), Math.cos(b) * Math.cos(p), Math.sin(p)], height > width), fov, up };
}
