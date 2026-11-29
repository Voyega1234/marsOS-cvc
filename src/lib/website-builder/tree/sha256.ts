/**
 * SHA-256 of a string (as UTF-8) in lower-case hex. Synchronous, and the same in every runtime.
 *
 * tree/ is bundled for the browser too (the editor applies patches locally, which validates and hashes the
 * tree), and `node:crypto` cannot be imported there. On the server the runtime's own implementation is used
 * when it can be reached without an import; everywhere else the plain implementation below runs. Both give the
 * same digest (sha256.test.ts compares them).
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const HEX = "0123456789abcdef";

function wordHex(n: number): string {
  let s = "";
  for (let shift = 28; shift >= 0; shift -= 4) s += HEX.charAt((n >>> shift) & 15);
  return s;
}

/** SHA-256 of raw bytes, plain JavaScript (FIPS 180-4). */
export function sha256BytesHex(msg: Uint8Array): string {
  const len = msg.length;
  const total = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(msg);
  buf[len] = 0x80;
  // Message length in bits, 64-bit big-endian.
  const hi = Math.floor(len / 0x20000000);
  const lo = (len * 8) % 0x100000000;
  buf[total - 8] = (hi >>> 24) & 255;
  buf[total - 7] = (hi >>> 16) & 255;
  buf[total - 6] = (hi >>> 8) & 255;
  buf[total - 5] = hi & 255;
  buf[total - 4] = (lo >>> 24) & 255;
  buf[total - 3] = (lo >>> 16) & 255;
  buf[total - 2] = (lo >>> 8) & 255;
  buf[total - 1] = lo & 255;

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Int32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = (buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e;
      e = (d + t1) | 0;
      d = c; c = b; b = a;
      a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return wordHex(h0) + wordHex(h1) + wordHex(h2) + wordHex(h3) + wordHex(h4) + wordHex(h5) + wordHex(h6) + wordHex(h7);
}

/** SHA-256 of a string as UTF-8, plain JavaScript. A lone surrogate becomes U+FFFD, as in Node. */
export function sha256TextHexPlain(text: string): string {
  return sha256BytesHex(new TextEncoder().encode(text));
}

interface NodeHash {
  update(text: string, encoding: "utf8"): NodeHash;
  digest(encoding: "hex"): string;
}

let native: ((text: string) => string) | null | undefined;

/** The runtime's own SHA-256, reached without an import so that the browser bundle stays free of node:crypto. */
function nativeSha256(): ((text: string) => string) | null {
  if (native !== undefined) return native;
  native = null;
  try {
    const proc = typeof process !== "undefined" ? (process as unknown as { getBuiltinModule?: (id: string) => unknown }) : null;
    if (proc && typeof proc.getBuiltinModule === "function") {
      const mod = proc.getBuiltinModule("node:crypto") as { createHash?: (algorithm: string) => NodeHash } | undefined;
      const createHash = mod && mod.createHash;
      if (typeof createHash === "function") {
        native = (text) => createHash("sha256").update(text, "utf8").digest("hex");
      }
    }
  } catch {
    native = null;
  }
  return native;
}

/** SHA-256 of a string as UTF-8, lower-case hex. */
export function sha256TextHex(text: string): string {
  const fast = nativeSha256();
  return fast ? fast(text) : sha256TextHexPlain(text);
}
