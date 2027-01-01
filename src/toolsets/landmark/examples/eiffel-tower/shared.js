// The tower as a toy of itself: lower and stouter than it is, its legs, arches and cabin large and its spire short. It is
// open where the real one is: between the four legs all the way up, and over the arches. One form and three flat tones at
// every zoom. Its edges are bevels lit as round ones, and what would hardly stand out is painted on. Of its lattice there
// are a few large flat crosses in the shaft, and the legs are plain.
const S = b.shared, { CrossSection } = b.geo, zoom = b.zoom;
S.iron = 'lm_own_tower_warm'; S.lamp = 'lm_own_tower_lamp'; S.dark = 'lm_own_tower_deep'; S.light = 'lm_white';
const C = [-1.2, -1.45], A0 = (45.8 * Math.PI) / 180;
const along = (T) => (z) => { let i = 1; while (i < T.length - 1 && z > T[i][0]) i++; const [a, c] = [T[i - 1], T[i]]; return a[1] + ((c[1] - a[1]) * (z - a[0])) / (c[0] - a[0]); };
// The heights the curve bends at, and by height half the width of the tower and of the gap between its legs.
S.low = zoom === 13 ? [0, 52.5] : [0, 27, 52.5];
S.mid = zoom <= 14 ? [64.05, 108.5] : [64.05, 86, 108.5];
S.high = zoom === 13 ? [118.05, 226.5] : zoom === 14 ? [118.05, 164.75, 226.5] : [118.05, 164.75, 196.45, 226.5];
const sampled = (T) => along([...S.low, ...S.mid, ...S.high].map((z) => [z, along(T)(z)]));
// No face lies flatter than some 55 degrees: the map takes such for a roof and leaves it dark at night.
S.out = sampled([[0, 63.5], [27, 50], [52.5, 37], [64, 32.5], [86, 25.5], [108.5, 21.5], [118, 20], [146, 15.8], [182, 12.6], [226.5, 11]]);
S.gap = sampled([[0, 39.8], [27, 28.6], [52.5, 17.5], [64, 18.5], [86, 12.8], [108.5, 9], [118, 9], [146, 7.2], [182, 5.6], [226.5, 4.6]]);
// A place by its face (0 to 3), metres along the face, metres out of the tower's middle, and height.
S.at = (k, s, out, z) => { const a = A0 + (k * Math.PI) / 2, n = [Math.cos(a), Math.sin(a)]; return [C[0] + n[0] * out - n[1] * s, C[1] + n[1] * out + n[0] * s, z]; };
// Solids stand a hair apart: those that meet are cut by one another and cost far more.
S.soft = (rings, colour) => b.soft({ rings, colour });
// A square body through [half its width, height, its corners' bevel].
S.body = (rings, colour = S.iron) => S.soft(rings.map(([half, z, r]) => [0, 1, 2, 3].flatMap((k) => (r ? [S.at(k, r - half, half, z), S.at(k, half - r, half, z)] : [S.at(k, half, half, z)]))), colour);
// Drawn in by `by`, a corner's bevel narrows, so that the edge runs round the corner at one width.
S.narrowed = (r, by) => r - by * (2 - Math.SQRT2);
// A square platform, its edges round.
S.slab = (half, base, top, round) => b.slab({ ring: [0, 1, 2, 3].map((k) => S.at(k, half, half, 0).slice(0, 2)), base, top, round, colour: S.light });
// A patch painted on face k: an outline in (s, z) between two bends of the curve, so that it is flat.
S.paint = (k, ring, colour = S.dark, side = 1, layer = 0) => b.paint({ points: ring.map(([s, z]) => S.at(k, s, S.out(z), z)), layer, out: [...S.at(k, 0, 1, 0).slice(0, 2).map((v, i) => side * (v - C[i])), 0], colour });
b.gradient({ foot: 0.92 });
// At night it is lit and does not burn: lamps stand on the ground and on both platforms, and the light of each dies away
// before the next, so that it begins anew over every platform. They shine at two opposite faces, and the other two and all
// that looks inward stay dim. The lantern's panes alone glow, all alike, since a rule so high hardly fades over them.
for (const [base, height, strength] of [[0, 74, 0.8], [64, 56, 0.72], [118, 105, 0.64]]) for (const k of [1, 3]) {
  const a = A0 + (k * Math.PI) / 2;
  b.uplight({ colour: '#FFB45E', base, height, strength, from: [Math.cos(a), Math.sin(a)] });
}
b.uplight({ colour: '#FFC978', height: 6000, strength: 0.85, material: S.lamp });
