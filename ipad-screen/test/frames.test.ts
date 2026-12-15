import { describe, expect, test } from "bun:test";

import { encodeBridgeFrame, encodeJpeg, encodeMeta, FrameError, FrameParser } from "../src/frames.ts";

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

describe("the bridge frame protocol", () => {
  test("round-trips a metadata message and a JPEG frame", () => {
    const parser = new FrameParser();
    const meta = encodeMeta({ type: "ready", width: 1440, nested: { ok: true } });
    const jpeg = encodeJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0xff, 0xd9]));
    const frames = parser.push(concat([meta, jpeg]));
    expect(frames).toHaveLength(2);
    expect(frames[0]).toEqual({ kind: "meta", message: { type: "ready", width: 1440, nested: { ok: true } } });
    expect(frames[1]).toEqual({ kind: "jpeg", data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0xff, 0xd9]) });
  });

  test("handles every possible split point, including one byte at a time", () => {
    const stream = concat([
      encodeMeta({ type: "hello" }),
      encodeJpeg(new Uint8Array([1, 2, 3, 4, 5])),
      encodeMeta({ type: "warning", message: "slow" }),
      encodeJpeg(new Uint8Array([9, 8, 7])),
    ]);
    for (const chunkSize of [1, 2, 3, 5, 7, 64, stream.length]) {
      const parser = new FrameParser();
      const frames = [];
      for (let offset = 0; offset < stream.length; offset += chunkSize) {
        frames.push(...parser.push(stream.subarray(offset, offset + chunkSize)));
      }
      expect(frames).toHaveLength(4);
      expect(frames[0]).toEqual({ kind: "meta", message: { type: "hello" } });
      expect(frames[1]).toEqual({ kind: "jpeg", data: new Uint8Array([1, 2, 3, 4, 5]) });
      expect(frames[2]).toEqual({ kind: "meta", message: { type: "warning", message: "slow" } });
      expect(frames[3]).toEqual({ kind: "jpeg", data: new Uint8Array([9, 8, 7]) });
    }
  });

  test("a partial frame stays buffered until the rest arrives", () => {
    const parser = new FrameParser();
    const frame = encodeJpeg(new Uint8Array([1, 2, 3, 4, 5, 6]));
    expect(parser.push(frame.subarray(0, 4))).toEqual([]);
    expect(parser.push(frame.subarray(4, 8))).toEqual([]);
    expect(parser.push(frame.subarray(8))).toEqual([{ kind: "jpeg", data: new Uint8Array([1, 2, 3, 4, 5, 6]) }]);
  });

  test("rejects unknown tags, bad lengths and broken metadata", () => {
    expect(() => new FrameParser().push(new Uint8Array([0x58, 0, 0, 0, 1, 1]))).toThrow(FrameError);
    expect(() => new FrameParser().push(new Uint8Array([0x4a, 0, 0, 0, 0]))).toThrow("out of range");
    const tooBig = new Uint8Array(5);
    tooBig[0] = 0x4a;
    new DataView(tooBig.buffer).setUint32(1, 9 * 1024 * 1024, false);
    expect(() => new FrameParser().push(tooBig)).toThrow("out of range");
    const badJson = encodeBridgeFrame("meta", new TextEncoder().encode("{oops"));
    expect(() => new FrameParser().push(badJson)).toThrow("not valid JSON");
    const arrayJson = encodeMeta([1, 2] as unknown as Record<string, unknown>);
    expect(() => new FrameParser().push(arrayJson)).toThrow("must be an object");
  });
});
