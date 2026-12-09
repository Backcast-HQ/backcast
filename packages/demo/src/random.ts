// Seeded randomness. Every stream and day gets its own generator from a hash of its name, so the
// dataset is identical on every run and one stream can change without shifting the others.

function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  /** `value` times a random factor in [1 - spread, 1 + spread]. */
  jitter(value: number, spread: number): number;
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
}

export function rng(...key: (string | number)[]): Rng {
  let a = fnv1a(`backcast-demo:${key.join(":")}`);
  const next = () => {
    // mulberry32
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    jitter: (value, spread) => value * (1 - spread + 2 * spread * next()),
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (items) => {
      const item = items[Math.floor(next() * items.length)];
      if (item === undefined) throw new Error("pick from an empty list");
      return item;
    },
  };
}

/** Whole cents as an exact decimal string: 12345 -> "123.45". */
export function money(cents: number): string {
  const c = Math.round(cents);
  const sign = c < 0 ? "-" : "";
  const abs = Math.abs(c);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
