import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { parseFrameBundle, VideoFrameBuffer } from '../frameBuffer';

function makeSLFB(frames: Uint8Array[], width = 640, height = 360, fps = 30): ArrayBuffer {
  const headerLen = 28;
  const tableLen = frames.length * 4;
  const payloadLen = frames.reduce((acc, f) => acc + f.byteLength, 0);
  const buf = new ArrayBuffer(headerLen + tableLen + payloadLen);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);

  // Magic "SLFB"
  u8[0] = 'S'.charCodeAt(0);
  u8[1] = 'L'.charCodeAt(0);
  u8[2] = 'F'.charCodeAt(0);
  u8[3] = 'B'.charCodeAt(0);
  dv.setUint32(4, 1, true); // version
  dv.setUint32(8, frames.length, true);
  dv.setUint32(12, width, true);
  dv.setUint32(16, height, true);
  dv.setFloat64(20, fps, true);

  let offset = headerLen + tableLen;
  frames.forEach((f, i) => {
    dv.setUint32(headerLen + i * 4, f.byteLength, true);
    u8.set(f, offset);
    offset += f.byteLength;
  });

  return buf;
}

describe('parseFrameBundle', () => {
  it('parses a valid SLFB v1 binary buffer', () => {
    const f0 = new Uint8Array([0xff, 0xd8, 0x01, 0xff, 0xd9]);
    const f1 = new Uint8Array([0xff, 0xd8, 0x02, 0x03, 0xff, 0xd9]);
    const parsed = parseFrameBundle(makeSLFB([f0, f1], 1280, 720, 60));

    expect(parsed.totalFrames).toBe(2);
    expect(parsed.width).toBe(1280);
    expect(parsed.height).toBe(720);
    expect(parsed.fps).toBe(60);
    expect(parsed.blobs).toHaveLength(2);
    expect(parsed.blobs[0].size).toBe(5);
    expect(parsed.blobs[1].size).toBe(6);
  });

  it('rejects invalid magic and truncated buffers', () => {
    const bad = new ArrayBuffer(28);
    expect(() => parseFrameBundle(bad)).toThrow(/magic/i);
    expect(() => parseFrameBundle(new ArrayBuffer(10))).toThrow(/truncated/i);
  });
});

describe('VideoFrameBuffer', () => {
  const origCreateImageBitmap = globalThis.createImageBitmap;
  let closedIds: number[] = [];
  let nextId = 1;

  beforeEach(() => {
    closedIds = [];
    nextId = 1;
    globalThis.createImageBitmap = vi.fn(async () => {
      const id = nextId++;
      return {
        width: 640,
        height: 360,
        close: () => {
          closedIds.push(id);
        },
      } as unknown as ImageBitmap;
    });
  });

  afterEach(() => {
    globalThis.createImageBitmap = origCreateImageBitmap;
  });

  it('caches decoded ImageBitmaps, serves sync hits, and evicts oldest via close()', async () => {
    const frames = Array.from({ length: 12 }, (_, i) => new Uint8Array([i, i + 1]));
    const parsed = parseFrameBundle(makeSLFB(frames));
    const fb = new VideoFrameBuffer(parsed, 8); // max 8 bitmaps in LRU

    // Decode frames 0..9 -> at least 2 oldest bitmaps must be evicted and closed
    for (let i = 0; i < 10; i++) {
      const bm = await fb.getBitmap(i);
      expect(bm).not.toBeNull();
    }
    expect(closedIds.length).toBeGreaterThanOrEqual(2);

    // Most recently decoded frame (9) is a synchronous cache hit
    expect(fb.getBitmapSync(9)).not.toBeNull();

    // Dispose closes all remaining cached bitmaps
    const beforeDispose = closedIds.length;
    fb.dispose();
    expect(closedIds.length).toBeGreaterThan(beforeDispose);
    expect(fb.getBitmapSync(9)).toBeNull();
  });
});
