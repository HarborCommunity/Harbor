import { createHash } from "node:crypto";
import * as zlib from "node:zlib";

// Node packs and hashes on another thread. On a busy computer that takes longer than the turns a
// test waits, so here it is done at once.
type Work = (bytes: Uint8Array) => Uint8Array;

const stream = (work: Record<string, Work>) =>
  function (format: string) {
    const parts: Uint8Array[] = [];
    return new TransformStream<Uint8Array, Uint8Array>({
      transform: (part) => void parts.push(part),
      flush: (to) => to.enqueue(new Uint8Array(work[format](Buffer.concat(parts)))),
    });
  };

Object.assign(globalThis, {
  CompressionStream: stream({
    deflate: zlib.deflateSync,
    "deflate-raw": zlib.deflateRawSync,
    gzip: zlib.gzipSync,
  }),
  DecompressionStream: stream({
    deflate: zlib.inflateSync,
    "deflate-raw": zlib.inflateRawSync,
    gzip: zlib.gunzipSync,
  }),
});

const digest = async (algorithm: string, bytes: ArrayBuffer) =>
  new Uint8Array(createHash(algorithm).update(new Uint8Array(bytes)).digest()).buffer;
Object.assign(crypto.subtle, { digest });
