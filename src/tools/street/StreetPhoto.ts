// A photo as the geometry needs it: where its camera stands in the scene's
// metres, which way it looks, how wide (its focal length) and how tilted, and
// what makes its pose doubtful.

import type { P2 } from "./StreetScene.ts";

export interface StreetPhoto {
  id: string;
  /** Where the camera stands, in the scene's metres. */
  at: P2;
  /** Which way it looks, a compass bearing (its track's way when the compass is missing or strays: `headingNote` says so). */
  compass: number | null;
  headingNote?: string;
  /** How many of its neighbouring frames in its track see the facade too. */
  confirmedBy: number;
  pano: boolean;
  /** "perspective", "fisheye" or "spherical". */
  camera: string;
  /** Focal length over the longer side, OpenSfM's normalisation. */
  focal: number;
  width: number;
  height: number;
  /** Milliseconds, null when unknown. */
  captured: number | null;
  author: string;
  sequence: string;
  /** Its worked out pose and its device's disagree. */
  poseDoubt: boolean;
  quality: number | null;
  /** The pose is the device's alone, worked out from no other photo. */
  fromDevice: boolean;
  /** The local hour it was taken. */
  hour: number | null;
  /** How far the camera is tilted up (degrees), null when that is unknown. */
  pitch: number | null;
}

/** A perspective camera (or a panorama) at a place: a neighbouring frame of a track. */
export function poseAt(id: string, at: P2, compass: number, focal: number, width: number, height: number, pano = false): StreetPhoto {
  return {
    id, at, compass, confirmedBy: 0, pano, camera: pano ? "spherical" : "perspective", focal, width, height,
    captured: null, author: "", sequence: id, poseDoubt: false, quality: null, fromDevice: false, hour: null, pitch: null,
  };
}

export function photoDate(p: StreetPhoto): string {
  return p.captured !== null ? new Date(p.captured).toISOString().slice(0, 7) : "?";
}
