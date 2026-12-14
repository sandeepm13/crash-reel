/** Deterministic sample data (seeded), so server and client always agree. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** CPU percent over `n` points: calm, then a climb. */
export function cpuSeries(n: number, seed = 7): number[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const base = 22 + r() * 8;
    const climb = i > n * 0.7 ? ((i - n * 0.7) / (n * 0.3)) * 60 : 0;
    return Math.min(100, base + climb);
  });
}

/** Memory percent over `n` points: a slow leak that ends in an out-of-memory kill. */
export function memorySeries(n: number, seed = 11): number[] {
  const r = rng(seed);
  const crashAt = Math.floor(n * 0.88);
  return Array.from({ length: n }, (_, i) => {
    if (i >= crashAt) return 18 + r() * 3;
    return 38 + (i / crashAt) * 58 + r() * 2;
  });
}
