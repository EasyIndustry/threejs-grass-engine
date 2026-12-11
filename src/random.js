// Azar reproducible: un generador con semilla y un ruido de valor 2D (con fbm) que depende de la
// semilla. Puro.

/**
 * Generador mulberry32: la misma semilla da siempre la misma secuencia de números en [0, 1).
 * @param {number} seed @returns {() => number}
 */
export function rng(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Un número en [0, 1) fijo para una semilla y dos enteros (para nodos de grilla).
 * @param {number} seed @param {number} i @param {number} j
 */
export function hash2(seed, i, j) {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** @param {number} t */ const suave = (t) => t * t * (3 - 2 * t);

/**
 * Ruido de valor 2D en [0, 1], continuo, con período 1 entre nodos.
 * @param {number} seed @param {number} x @param {number} z
 */
export function valueNoise(seed, x, z) {
  const i = Math.floor(x), j = Math.floor(z), fx = suave(x - i), fz = suave(z - j);
  const a = hash2(seed, i, j), b = hash2(seed, i + 1, j), c = hash2(seed, i, j + 1), d = hash2(seed, i + 1, j + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

/**
 * Ruido fractal (suma de octavas) normalizado a [0, 1].
 * @param {number} seed @param {number} x @param {number} z @param {number} [octaves]
 */
export function fbm(seed, x, z, octaves = 3) {
  let v = 0, amp = 0.5, total = 0, f = 1;
  for (let o = 0; o < octaves; o++) { v += valueNoise(seed + o * 1013, x * f, z * f) * amp; total += amp; amp *= 0.5; f *= 2.03; }
  return v / total;
}
