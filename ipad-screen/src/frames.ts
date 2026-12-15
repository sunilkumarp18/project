/**
 * Framed binary protocol between the Python display helper and this server.
 *
 * Each message is a 5-byte header followed by its payload:
 *   'J' + uint32 big-endian length + JPEG bytes
 *   'M' + uint32 big-endian length + UTF-8 JSON object
 */

export const MAX_JPEG_BYTES = 8 * 1024 * 1024;
export const MAX_META_BYTES = 64 * 1024;

export type BridgeFrame =
  | { kind: "jpeg"; data: Uint8Array }
  | { kind: "meta"; message: Record<string, unknown> };

export class FrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FrameError";
  }
}

export function encodeBridgeFrame(kind: "jpeg" | "meta", payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = kind === "jpeg" ? 0x4a : 0x4d;
  new DataView(out.buffer).setUint32(1, payload.length, false);
  out.set(payload, 5);
  return out;
}

export function encodeMeta(message: Record<string, unknown>): Uint8Array {
  return encodeBridgeFrame("meta", new TextEncoder().encode(JSON.stringify(message)));
}

export function encodeJpeg(data: Uint8Array): Uint8Array {
  return encodeBridgeFrame("jpeg", data);
}

export class FrameParser {
  private buffer: Buffer = Buffer.alloc(0);
  private readonly decoder = new TextDecoder();

  push(chunk: Uint8Array): BridgeFrame[] {
    if (chunk.length > 0) {
      const part = Buffer.from(chunk);
      this.buffer = this.buffer.length > 0 ? Buffer.concat([this.buffer, part]) : part;
    }
    const frames: BridgeFrame[] = [];
    for (;;) {
      if (this.buffer.length < 5) break;
      const tag = this.buffer[0];
      if (tag !== 0x4a && tag !== 0x4d) {
        throw new FrameError(`unknown bridge frame tag 0x${tag.toString(16)}`);
      }
      const length = this.buffer.readUInt32BE(1);
      const limit = tag === 0x4a ? MAX_JPEG_BYTES : MAX_META_BYTES;
      if (length === 0 || length > limit) {
        throw new FrameError(`bridge frame size ${length} is out of range`);
      }
      if (this.buffer.length < 5 + length) break;
      const payload = this.buffer.subarray(5, 5 + length);
      this.buffer = this.buffer.subarray(5 + length);
      if (tag === 0x4a) {
        frames.push({ kind: "jpeg", data: new Uint8Array(payload) });
      } else {
        let parsed: unknown;
        try {
          parsed = JSON.parse(this.decoder.decode(payload));
        } catch {
          throw new FrameError("bridge metadata is not valid JSON");
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new FrameError("bridge metadata must be an object");
        }
        frames.push({ kind: "meta", message: parsed as Record<string, unknown> });
      }
    }
    if (this.buffer.length === 0) this.buffer = Buffer.alloc(0);
    return frames;
  }
}
