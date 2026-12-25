// The page's WebGPU device, asked for once and asked for again when it is
// lost; null where the browser has no WebGPU, and then the renders say so
// and the visibility pass culls nothing.

import { BufferUsage, MapMode } from "./GpuFlags.ts";

let asked: Promise<GPUDevice | null> | null = null;

export function gpuDevice(): Promise<GPUDevice | null> {
  if (asked) return asked;
  asked = (async () => {
    const gpu = (globalThis.navigator as Navigator | undefined)?.gpu;
    if (!gpu) return null;
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    void device.lost.then(() => {
      asked = null;
    });
    return device;
  })().catch(() => null);
  return asked;
}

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
