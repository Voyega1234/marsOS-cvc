/** Deterministic node ids: 7 lowercase hex characters from a small string hash (no node:crypto, runs in the browser). */

function fnv1a(text: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** 28-bit hash of `text` as 7 hex characters. */
export function hashId(text: string): string {
  const a = fnv1a(text, 0x811c9dc5);
  const b = fnv1a(`${text}#`, 0x9747b28c);
  const v = ((a ^ (b >>> 7)) >>> 0) & 0x0fffffff;
  return v.toString(16).padStart(7, "0");
}

/** An id from seed + page key + counter that is not in `used`; the id is added to `used`. */
export function nextId(seed: string, pageKey: string, counter: number, used: Set<string>): string {
  for (let attempt = 0; attempt < 10_000; attempt++) {
    const id = hashId(`${seed}|${pageKey}|${counter}|${attempt}`);
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
  }
  throw new Error("generate: no free node id");
}
