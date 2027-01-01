// The body: the four legs in three storeys, open between them to the cabin, and the arches with their rims.
const S = b.shared, z = b.zoom, { CrossSection } = b.geo;
// A leg's plan: the corner of the tower is round, and in the upper storey the two beside it too.
const leg = (k, h, r, both) => {
  const o = S.out(h), g = S.gap(h), p = (s, t) => S.at(k, s, t, h);
  return [...(both ? [p(g + r, o)] : [p(g, o)]), ...(r ? [p(o - r, o), p(o, o - r)] : [p(o, o)]), ...(both ? [p(o, g + r)] : [p(o, g)]), ...(both ? [p(o - r, g), p(g, g), p(g, o - r)] : [p(g, g)])];
};
// Below the shaft the legs are plain: no opening and no field.
for (let k = 0; k < 4; k++) {
  S.soft(S.low.map((h) => leg(k, h, z === 13 ? 0 : 5, false)), S.iron);
  S.soft(S.mid.map((h) => leg(k, h, z === 13 ? 0 : 3, z >= 15)), S.iron);
}
// The shaft is the same four legs, held together once on the way up, and by a few stout crosses in the gaps between them.
const tie = [163, 166.5], near = z >= 15;
const runs = near ? [[...S.high.filter((h) => h < tie[0]), tie[0] - 0.05], [tie[1] + 0.05, ...S.high.filter((h) => h > tie[1])]] : [S.high];
for (const run of runs) for (let k = 0; k < 4; k++) S.soft(run.map((h) => leg(k, h, z === 13 ? 0 : 2.6, false)), S.iron);
if (near) S.body(tie.map((h) => [S.out(h) + 0.5, h, 2.6]));
else if (z === 14) for (let k = 0; k < 4; k++) S.paint(k, [[-S.gap(tie[0]), tie[0]], [S.gap(tie[0]), tie[0]], [S.gap(tie[1]), tie[1]], [-S.gap(tie[1]), tie[1]]], S.iron);
// A cross is flat, two strips and no solid: the narrow sides of a beam flicker on the map. It lies in the very plane of the
// legs' faces, which bend only between two crosses, and its ends go on over the legs, so that no slit of light is left.
for (const [z0, z1, n] of [[118.1, tie[0], 1], [tie[1], 226.4, 2]]) for (let i = 0; i < n; i++) {
  const p = z0 + ((z1 - z0) * i) / n, q = z0 + ((z1 - z0) * (i + 1)) / n, wide = 2 * S.gap((p + q) / 2), thick = 1.7 + 0.125 * wide;
  // Its ends are as high as it is thick, measured across it.
  const rise = (thick * Math.hypot(q - p, wide)) / wide, reach = (h) => S.gap(h) + 0.6;
  const strips = [1, -1].map((side) => [[-side * reach(p), p], [-side * reach(p + rise), p + rise], [side * reach(q), q], [side * reach(q - rise), q - rise]]);
  // Up close it is one outline, and seen from within too, through the gap across the shaft.
  const rings = near ? strips.map((r) => CrossSection.ofPolygons([r], "NonZero")).reduce((a, c) => a.add(c)).toPolygons() : strips;
  for (const ring of rings) for (let k = 0; k < 4; k++) for (const side of near ? [1, -1] : [1]) S.paint(k, ring, S.iron, side, side < 0 ? 1 : 0);
}
// An arch stands free between the legs from where it meets them, with air over it up to the platform, and up close to a beam under that.
// Its rim is painted over it and the legs, standing off them by a layer. From afar the rim is all there is of it, seen from both sides.
const steps = { 13: 3, 14: 5, 15: 12, 16: 18 }[z], foot = 27, head = 52.45;
const arc = (r) => Array.from({ length: steps + 1 }, (_, i) => { const a = Math.PI * (0.05 + (0.9 * i) / steps); return [r * Math.cos(a), 2 + r * Math.sin(a)]; });
const edge = (h) => S.gap(h) - 0.05, inner = arc(38), outer = arc(42.8), beam = 50;
const between = CrossSection.ofPolygons([[[-edge(foot), foot], [edge(foot), foot], [edge(head), head], [-edge(head), head]]]), rim = CrossSection.ofPolygons([[...outer, ...inner.slice().reverse()]]);
const wall = between.intersect(z >= 15 ? CrossSection.ofPolygons([[[-70, beam], [70, beam], [70, head], [-70, head]]]).add(rim) : rim);
if (z > 13) {
  const flat = wall.extrude(6);
  for (let k = 0; k < 4; k++) b.add(flat.warp((v) => { const p = S.at(k, v[0], S.out(v[1]) - 6 + v[2], v[1]); v[0] = p[0]; v[1] = p[1]; v[2] = p[2]; }), S.iron);
}
for (const [z0, z1] of S.low.slice(1).map((h, i) => [S.low[i], h])) for (const ring of rim.intersect(CrossSection.ofPolygons([[[-70, z0], [70, z0], [70, z1], [-70, z1]]])).toPolygons()) for (let k = 0; k < 4; k++) for (const side of z === 13 ? [1, -1] : [1]) S.paint(k, ring, S.light, side, 1);
