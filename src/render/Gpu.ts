// Reading a picture back from the graphics card.

import { BufferUsage, MapMode } from "./GpuFlags.ts";

/** A texture's rows read back to the CPU, the padding of each row to 256 bytes taken out. */
export async function readTexture(device: GPUDevice, encoder: GPUCommandEncoder, texture: GPUTexture, width: number, height: number, bytesPerPixel: number): Promise<Uint8Array> {
  const row = width * bytesPerPixel, padded = Math.ceil(row / 256) * 256;
  const buffer = device.createBuffer({ size: padded * height, usage: BufferUsage.COPY_DST | BufferUsage.MAP_READ });
  encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: padded }, { width, height });
  device.queue.submit([encoder.finish()]);
  await buffer.mapAsync(MapMode.READ);
  const data = new Uint8Array(buffer.getMappedRange());
  const out = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) out.set(data.subarray(y * padded, y * padded + row), y * row);
  buffer.unmap();
  buffer.destroy();
  return out;
}
