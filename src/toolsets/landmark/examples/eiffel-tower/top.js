// The platforms, the large cabin, the lantern over it and the short spire.
const S = b.shared, z = b.zoom, far = z === 13;
const panels = (half, n, reach, z0, z1, gap, colour = S.dark) => { const wide = (2 * reach + gap) / n; for (let k = 0; k < 4; k++) for (let i = 0; i < n; i++) { const s = -reach + i * wide; b.paint({ points: [[s, z0], [s + wide - gap, z0], [s + wide - gap, z1], [s, z1]].map(([t, h]) => S.at(k, t, half, h)), out: S.at(k, 0, 1000, 0), colour }); } };
S.slab(43, 52.55, 64, 2.8);
if (z >= 15) panels(43, 7, 38, 56, 60.5, 2.4);
S.slab(28, 108.55, 118, 2.4);
if (z >= 15) panels(28, 5, 24, 111.3, 115.2, 2.2);
// The cabin widens out of the shaft.
S.body(far ? [[17, 226.55], [18, 252]] : [[11.5, 226.55, 3.4], [18, 239, 4], ...(z === 14 ? [[18, 252, 4]] : [[18, 249.5, 4], [15.5, 252, S.narrowed(4, 2.5)]])], S.light);
panels(18, far ? 1 : 3, far ? 18 : 13, 240.5, 247.8, 2);
// The lantern: an iron drum with large panes, which shine at night, under an iron cap. From afar it is all pane.
if (far) {
  S.body([[9.5, 252.05], [9.5, 266]], S.lamp);
  S.body([[9.5, 266.05], [1.6, 300]]);
} else {
  const r = z >= 15 ? 2 : 0;
  S.body([[14, 252.05, r && 3.4], [10.5, 255.5, r && 2.6]]);
  S.body([[9.5, 255.55, r], [9.5, 267, r]]);
  panels(9.5, 2, 7.3, 256.6, 265.9, 1.8, S.lamp);
  S.body([[11.2, 267.05, r && 2.4], ...(r ? [[11.2, 268.6, 2.4]] : []), [3, 278, r && 0.9]]);
  S.body(r ? [[2.9, 278.05, 1], [2.3, 297, 0.8], [1.1, 300, 0.4]] : [[2.7, 278.05], [2, 300]]);
}
