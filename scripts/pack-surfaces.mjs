// The portable shared texture array for generated houses.
// node scripts/pack-surfaces.mjs surfaces-v1.bin [another-colour.png another-normal.png ...]
// Layer numbers are permanent. Append images in slot order, never reorder.
// Every extra layer is an opaque 256 x 256 RGB map (colour or normal).
import { writeFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { masonryMaps, pixels } from "../src/architecture/Materials.ts";

const { normal, albedo } = masonryMaps();
// The first surface needs only a greyscale tint. Store it with its normal.
for (let i = 0; i < normal.length; i += 4) normal[i + 3] = albedo[i];
const layers = [normal];
for (const file of process.argv.slice(3)) {
  const image = await loadImage(file);
  if (image.width !== pixels || image.height !== pixels) throw new Error(file + " must be 256 x 256");
  const c = createCanvas(pixels, pixels).getContext("2d");
  c.drawImage(image, 0, 0);
  layers.push(new Uint8Array(c.getImageData(0, 0, pixels, pixels).data));
}
if (layers.length > 255) throw new Error("Surface slots run from 0 to 254");
const chunks = [];
for (let last of layers) {
  chunks.push(last);
  for (let n = pixels / 2; n >= 1; n /= 2) {
    const data = new Uint8Array(n * n * 4);
    for (let i = 0; i < data.length; i++) {
      const p = i >> 2;
      const a = (Math.floor(p / n) * 4 * n + (p % n) * 2) * 4 + i % 4;
      data[i] = Math.round((last[a] + last[a + 4] + last[a + 8 * n] + last[a + 8 * n + 4]) / 4);
    }
    chunks.push(data);
    last = data;
  }
}
const header = Buffer.from([0x49, 0x4d, 0x53, 0x46, 1, layers.length]);
await writeFile(process.argv[2], Buffer.concat([header, deflateRawSync(Buffer.concat(chunks), { level: 9 })]));
