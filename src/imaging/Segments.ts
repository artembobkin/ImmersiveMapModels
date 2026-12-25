// The straight line segments of a grey picture, for what is read off a
// photo's lines (a facade's level lines, `modelling/Compass.ts`). The way of
// LSD (von Gioi and others, 2010) without its validation: pixels whose
// edge runs the same way are grown into regions, the strongest first, and
// a region long, thin and dense enough is a segment, laid along its main
// axis. A region that is not is grown again from its seed with half the
// tolerance, as LSD does, which takes a line out of the texture it ran
// into. What the validation would drop (a region grown through texture)
// the density and the thinness drop here, and what is left of it is noise
// the reader of the lines has to stand anyway (branches, wires).

/** How far a pixel's edge may turn from its region's, in radians: LSD's 22.5 degrees. */
const tolerance = Math.PI / 8;
/** The weakest gradient that belongs to an edge, out of 255: LSD's, two grey levels of noise over the tolerance. */
const weakest = 2 / Math.sin(tolerance);
/** The widest a segment is, in pixels, and the least of its box its pixels fill. */
const widest = 7, density = 0.55;

/**
 * The segments of a grey picture (`grey`: a value a pixel, row by row from
 * the top, 0 to 255), each at least `shortest` pixels long: x1, y1, x2, y2
 * a segment, in pixels from the top left.
 */
export function lineSegments(picture: Float32Array, width: number, height: number, shortest = 25): Float32Array {
  const n = width * height;
  const grey = smoothed(picture, width, height);
  const strength = new Float32Array(n), cos = new Float32Array(n), sin = new Float32Array(n);
  let strongest = 0;
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = y * width + x;
      const a = grey[i]!, b = grey[i + 1]!, c = grey[i + width]!, d = grey[i + width + 1]!;
      const gx = (b + d - a - c) / 2, gy = (c + d - a - b) / 2;
      const g = Math.hypot(gx, gy);
      if (g <= weakest) continue;
      strength[i] = g;
      // The way the edge runs, the darker side on a side of its own: two edges back to back are two.
      cos[i] = gy / g;
      sin[i] = -gx / g;
      if (g > strongest) strongest = g;
    }
  }
  if (strongest === 0) return new Float32Array(0);
  // The pixels from the strongest down, sorted into a thousand bins.
  const bins = 1024, count = new Uint32Array(bins + 1);
  const binOf = (i: number) => Math.min(bins - 1, Math.floor((strength[i]! / strongest) * bins));
  let edges = 0;
  for (let i = 0; i < n; i++) if (strength[i]! > 0) { count[binOf(i)]!++; edges++; }
  const start = new Uint32Array(bins);
  for (let b = bins - 2; b >= 0; b--) start[b] = start[b + 1]! + count[b + 1]!;
  const order = new Uint32Array(edges), at = start.slice();
  for (let i = 0; i < n; i++) if (strength[i]! > 0) order[at[binOf(i)]!++] = i;

  const used = new Uint8Array(n), region = new Uint32Array(edges), out: number[] = [];
  /** A region grown from a seed, its pixels in `region`: how many. */
  const grow = (seed: number, within: number): number => {
    used[seed] = 1;
    region[0] = seed;
    let size = 1, sumCos = cos[seed]!, sumSin = sin[seed]!;
    for (let k = 0; k < size; k++) {
      const p = region[k]!, px = p % width, py = (p - px) / width;
      const l = Math.hypot(sumCos, sumSin), rc = sumCos / l, rs = sumSin / l;
      for (let dy = -1; dy <= 1; dy++) {
        const y = py + dy;
        if (y < 0 || y >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const x = px + dx;
          if (x < 0 || x >= width) continue;
          const q = y * width + x;
          if (used[q] || strength[q] === 0 || cos[q]! * rc + sin[q]! * rs < within) continue;
          used[q] = 1;
          region[size++] = q;
          sumCos += cos[q]!;
          sumSin += sin[q]!;
        }
      }
    }
    return size;
  };
  for (let o = 0; o < edges; o++) {
    const seed = order[o]!;
    if (used[seed]) continue;
    let size = grow(seed, Math.cos(tolerance));
    let segment = size >= shortest ? fitted(region, size, strength, width, shortest) : null;
    if (!segment && size >= shortest) {
      for (let k = 0; k < size; k++) used[region[k]!] = 0;
      size = grow(seed, Math.cos(tolerance / 2));
      segment = size >= shortest ? fitted(region, size, strength, width, shortest) : null;
    }
    if (segment) out.push(...segment);
  }
  return Float32Array.from(out);
}

/** The picture blurred a little (1, 2, 1 each way), so that an edge's direction is not its pixels' noise. */
function smoothed(grey: Float32Array, width: number, height: number): Float32Array {
  const across = new Float32Array(grey.length), out = new Float32Array(grey.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      across[i] = (grey[x > 0 ? i - 1 : i]! + 2 * grey[i]! + grey[x < width - 1 ? i + 1 : i]!) / 4;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      out[i] = (across[y > 0 ? i - width : i]! + 2 * across[i]! + across[y < height - 1 ? i + width : i]!) / 4;
    }
  }
  return out;
}

/** A region's segment, x1, y1, x2, y2, or null when the region is not long, thin and dense enough to be one. */
function fitted(region: Uint32Array, size: number, strength: Float32Array, width: number, shortest: number): number[] | null {
  // The region's middle and main axis, each pixel weighing its strength.
  let weight = 0, mx = 0, my = 0;
  for (let k = 0; k < size; k++) {
    const p = region[k]!, x = p % width, w = strength[p]!;
    weight += w;
    mx += w * x;
    my += w * ((p - x) / width);
  }
  mx /= weight;
  my /= weight;
  let xx = 0, yy = 0, xy = 0;
  for (let k = 0; k < size; k++) {
    const p = region[k]!, x = p % width, dx = x - mx, dy = (p - x) / width - my, w = strength[p]!;
    xx += w * dx * dx;
    yy += w * dy * dy;
    xy += w * dx * dy;
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy), ax = Math.cos(angle), ay = Math.sin(angle);
  let lo = Infinity, hi = -Infinity, near = Infinity, far = -Infinity;
  for (let k = 0; k < size; k++) {
    const p = region[k]!, x = p % width, dx = x - mx, dy = (p - x) / width - my;
    const along = dx * ax + dy * ay, across = dy * ax - dx * ay;
    if (along < lo) lo = along;
    if (along > hi) hi = along;
    if (across < near) near = across;
    if (across > far) far = across;
  }
  const length = hi - lo, breadth = far - near + 1;
  if (length < shortest || breadth > widest || size < density * (length + 1) * breadth) return null;
  // The gradient was taken between pixels: half a pixel down and to the right.
  return [mx + ax * lo + 0.5, my + ay * lo + 0.5, mx + ax * hi + 0.5, my + ay * hi + 0.5];
}
