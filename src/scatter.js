// La siembra: briznas dentro de una forma, con muestreo estratificado con jitter (una brizna por
// celdita de lado 100/√densidad cm, corrida al azar), matas (las briznas se juntan hacia centros
// de mata), variación por ruido (manchas más altas o más bajas, parches secos) y semilla
// reproducible. Sale todo en arreglos planos, ordenado por celdas (chunks) para LOD y culling, y
// mezclado dentro de cada celda (así cualquier prefijo de una celda es un subconjunto parejo).
//
// Unidades: la escena en cm (Y arriba); la densidad en briznas por m². Puro.
import { rng, hash2, fbm } from './random.js';
import { createShape } from './shape.js';

/** Los valores por defecto de los parámetros (cm, briznas/m², 0..1). */
export const DEFAULTS = Object.freeze({
  density: 1500,        // briznas por m² (pasto de jardín: 1000–5000)
  height: 12,           // alto medio (cm)
  heightVariation: 0.35, // 0..1: cuánto cambia el alto (manchas por ruido + azar por brizna)
  width: 0.6,           // ancho en la base (cm)
  bend: 0.35,           // 0..1: curvatura/inclinación (0 derecha, 1 muy doblada)
  clumping: 0.35,       // 0..1: cuánto se juntan en matas
  clumpSize: 14,        // distancia típica entre matas (cm)
  dryness: 0.15,        // 0..1: cuánta superficie con parches secos
  drynessScale: 160,    // tamaño de los parches secos (cm)
  noiseScale: 120,      // tamaño de las manchas más altas/bajas (cm)
  colorBase: '#24401a', // color en la base
  colorTip: '#86b04a',  // color en la punta
  colorDry: '#c2a86a',  // color de lo seco (en la punta)
  seed: 1,
  maxBlades: 1_000_000, // tope de seguridad (si la forma pide más, se baja la densidad)
  cellSize: 200,        // lado de las celdas para LOD/culling (cm)
});

const COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * Valida los parámetros (los que vengan) y tira RangeError/TypeError con un mensaje claro.
 * @param {Partial<typeof DEFAULTS>} o
 */
export function validateGrassOptions(o) {
  /** @param {string} k @param {number} min @param {number} max @param {boolean} [abiertoMin] */
  const rango = (k, min, max, abiertoMin = false) => {
    if (!(k in o) || o[k] === undefined) return;
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || (abiertoMin ? v <= min : v < min) || v > max) throw new RangeError(`${k} va un número ${abiertoMin ? '>' : '≥'} ${min} y ≤ ${max} (vino ${v})`);
  };
  rango('density', 0, 100000, true);
  rango('height', 0, 1000, true);
  rango('heightVariation', 0, 1);
  rango('width', 0, 50, true);
  rango('bend', 0, 1);
  rango('clumping', 0, 1);
  rango('clumpSize', 0, 1000, true);
  rango('dryness', 0, 1);
  rango('drynessScale', 0, 100000, true);
  rango('noiseScale', 0, 100000, true);
  rango('cellSize', 0, 100000, true);
  if ('maxBlades' in o && o.maxBlades !== undefined && !(Number.isInteger(o.maxBlades) && o.maxBlades >= 1 && o.maxBlades <= 20_000_000)) throw new RangeError(`maxBlades va un entero de 1 a 20 000 000 (vino ${o.maxBlades})`);
  if ('seed' in o && o.seed !== undefined && !Number.isFinite(o.seed)) throw new TypeError('seed va un número');
  for (const k of ['colorBase', 'colorTip', 'colorDry']) if (k in o && o[k] !== undefined && !(typeof o[k] === 'string' && COLOR.test(o[k]))) throw new TypeError(`${k} va un color '#rrggbb' (vino ${o[k]})`);
  return true;
}

/**
 * @typedef {object} GrassCell
 * @property {number} i @property {number} j   índice de la celda en la grilla
 * @property {number} start @property {number} count   rango de briznas en los arreglos
 * @property {[number, number]} min @property {[number, number]} max   caja XZ de la celda
 * @property {number} minY @property {number} maxY   altura del suelo (mín/máx) en la celda
 * @property {number} maxHeight   la brizna más alta de la celda
 */
/**
 * @typedef {object} GrassBlades
 * @property {number} count
 * @property {Float32Array} x @property {Float32Array} y @property {Float32Array} z   base de cada brizna
 * @property {Float32Array} rotation   giro en Y (rad): hacia dónde se curva
 * @property {Float32Array} height @property {Float32Array} width   cm
 * @property {Float32Array} bend   0..1 curvatura/inclinación
 * @property {Float32Array} tone   0 verde .. 1 seco
 * @property {Float32Array} phase   fase del viento (rad)
 * @property {GrassCell[]} cells
 * @property {{ min: [number, number], max: [number, number] }} bounds
 * @property {number} area   m² sembrables (reales, con pendiente)
 * @property {number} density   briznas/m² usadas (menor que la pedida si `limited`)
 * @property {boolean} limited   si se bajó la densidad por maxBlades
 * @property {number} ms   tiempo de generación
 */

/**
 * Siembra el pasto. La forma va como en createShape (polygon/holes, triangles, triangles3d,
 * mask/zone + bounds, level, heightAt, maskStep) y los parámetros como en DEFAULTS.
 * @param {Parameters<typeof createShape>[0] & Partial<typeof DEFAULTS>} opts
 * @returns {GrassBlades}
 */
export function scatterGrass(opts) {
  const t0 = performance.now();
  validateGrassOptions(opts);
  const p = { ...DEFAULTS, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) };
  const forma = createShape(opts);
  const { bounds: b } = forma;
  const seed = Math.floor(p.seed) | 0;
  const r = rng(seed);

  // densidad: si la forma pide más que el tope, se baja pareja (cortar dejaría una franja pelada)
  const esperado = (p.density * forma.area) / 1e4;
  let densidad = p.density, limited = false;
  if (esperado > p.maxBlades) { densidad = p.density * (p.maxBlades / esperado) * 0.98; limited = true; }
  // se muestrea a la densidad de la parte más empinada (por m² de superficie real) y se acepta con weight
  const paso = 100 / Math.sqrt(densidad * forma.slopeMax);
  const nx = Math.max(1, Math.ceil((b.max[0] - b.min[0]) / paso)), nz = Math.max(1, Math.ceil((b.max[1] - b.min[1]) / paso));

  let cap = Math.min(p.maxBlades, Math.ceil(esperado * 1.15) + 64);
  let X = new Float32Array(cap), Y = new Float32Array(cap), Z = new Float32Array(cap), ROT = new Float32Array(cap), H = new Float32Array(cap), W = new Float32Array(cap), BEND = new Float32Array(cap), TONE = new Float32Array(cap), PH = new Float32Array(cap);
  const crecer = () => {
    const n = Math.min(p.maxBlades, cap * 2);
    const g = (/** @type {Float32Array} */ a) => { const c = new Float32Array(n); c.set(a); return c; };
    X = g(X); Y = g(Y); Z = g(Z); ROT = g(ROT); H = g(H); W = g(W); BEND = g(BEND); TONE = g(TONE); PH = g(PH); cap = n;
  };

  const cs = p.clumpSize, clump = p.clumping;
  const sMata = seed ^ 0x51ed27, sAlto = seed + 7919, sSeco = seed + 104729;
  /** El centro de mata más cercano a (x, z): grilla con jitter, se miran las 9 vecinas. */
  const mata = { x: 0, z: 0, k: 0 };
  function masCercana(/** @type {number} */ x, /** @type {number} */ z) {
    const ci = Math.floor(x / cs), cj = Math.floor(z / cs);
    let mejor = Infinity;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const i = ci + di, j = cj + dj;
      const cx = (i + hash2(sMata, i, j)) * cs, cz = (j + hash2(sMata + 1, i, j)) * cs;
      const d = (cx - x) ** 2 + (cz - z) ** 2;
      if (d < mejor) { mejor = d; mata.x = cx; mata.z = cz; mata.k = hash2(sMata + 2, i, j); }
    }
  }
  const umbral = 1 - p.dryness;
  const TAU = Math.PI * 2;
  let n = 0;

  for (let j = 0; j < nz && n < p.maxBlades; j++) {
    for (let i = 0; i < nx; i++) {
      let x = b.min[0] + (i + r()) * paso, z = b.min[1] + (j + r()) * paso;
      const acepta = r(), azar = r(), azar2 = r(), azar3 = r(), azar4 = r();
      const w = forma.weight(x, z);
      if (w <= 0 || acepta >= w) continue;
      let ang = azar * TAU, fMata = 1;
      if (clump > 0) {
        masCercana(x, z);
        const qx = mata.x + (x - mata.x) * (1 - clump * 0.85), qz = mata.z + (z - mata.z) * (1 - clump * 0.85);
        if (forma.weight(qx, qz) > 0) { x = qx; z = qz; } // si el tirón la saca de la forma, queda donde estaba
        const dx = x - mata.x, dz = z - mata.z;
        // se abren hacia afuera de la mata (con algo de azar); el alto de la mata varía junto
        if (dx * dx + dz * dz > 1e-6) ang = Math.atan2(dx, dz) + (azar - 0.5) * Math.PI * (1.6 - clump);
        fMata = 1 + (mata.k - 0.5) * 0.5 * clump;
      }
      const y = forma.heightAt(x, z);
      if (y === null) continue;
      if (n >= cap) { if (cap >= p.maxBlades) break; crecer(); }
      const seco = p.dryness > 0 ? smooth(umbral - 0.08, umbral + 0.08, fbm(sSeco, x / p.drynessScale, z / p.drynessScale)) : 0;
      const tono = Math.min(1, Math.max(0, seco + (azar2 - 0.5) * 0.2 * (seco > 0 ? 1 : 0.25)));
      const mancha = fbm(sAlto, x / p.noiseScale, z / p.noiseScale) * 2 - 1;
      const hv = p.heightVariation;
      const alto = p.height * (1 + hv * mancha) * (1 + hv * 0.6 * (azar3 * 2 - 1)) * fMata * (1 - 0.3 * tono);
      X[n] = x; Y[n] = y; Z[n] = z;
      ROT[n] = ang;
      H[n] = Math.max(p.height * 0.08, alto);
      W[n] = p.width * (0.7 + 0.6 * azar4);
      BEND[n] = Math.min(1, p.bend * (0.45 + 1.1 * azar2) + 0.15 * tono);
      TONE[n] = tono;
      PH[n] = azar3 * TAU;
      n++;
    }
  }

  // ordenar por celdas (conteo) y mezclar dentro de cada celda
  const lado = p.cellSize;
  const cnx = Math.max(1, Math.ceil((b.max[0] - b.min[0]) / lado)), cnz = Math.max(1, Math.ceil((b.max[1] - b.min[1]) / lado));
  const celda = new Int32Array(n), cuenta = new Int32Array(cnx * cnz);
  for (let k = 0; k < n; k++) {
    const ci = Math.min(cnx - 1, Math.max(0, Math.floor((X[k] - b.min[0]) / lado))), cj = Math.min(cnz - 1, Math.max(0, Math.floor((Z[k] - b.min[1]) / lado)));
    celda[k] = cj * cnx + ci; cuenta[celda[k]]++;
  }
  const inicio = new Int32Array(cnx * cnz + 1);
  for (let c = 0; c < cnx * cnz; c++) inicio[c + 1] = inicio[c] + cuenta[c];
  const orden = new Int32Array(n), lleno = inicio.slice(0, cnx * cnz);
  for (let k = 0; k < n; k++) orden[lleno[celda[k]]++] = k;
  /** @type {GrassCell[]} */ const cells = [];
  for (let c = 0; c < cnx * cnz; c++) {
    const s = inicio[c], e = inicio[c + 1];
    if (e === s) continue;
    for (let k = e - 1; k > s; k--) { const q = s + Math.floor(r() * (k - s + 1)); const t = orden[k]; orden[k] = orden[q]; orden[q] = t; }
    const ci = c % cnx, cj = (c - ci) / cnx;
    cells.push({ i: ci, j: cj, start: s, count: e - s, min: [b.min[0] + ci * lado, b.min[1] + cj * lado], max: [b.min[0] + (ci + 1) * lado, b.min[1] + (cj + 1) * lado], minY: Infinity, maxY: -Infinity, maxHeight: 0 });
  }
  const pick = (/** @type {Float32Array} */ a) => { const o = new Float32Array(n); for (let k = 0; k < n; k++) o[k] = a[orden[k]]; return o; };
  const out = { x: pick(X), y: pick(Y), z: pick(Z), rotation: pick(ROT), height: pick(H), width: pick(W), bend: pick(BEND), tone: pick(TONE), phase: pick(PH) };
  for (const c of cells) for (let k = c.start; k < c.start + c.count; k++) {
    if (out.y[k] < c.minY) c.minY = out.y[k];
    if (out.y[k] > c.maxY) c.maxY = out.y[k];
    if (out.height[k] > c.maxHeight) c.maxHeight = out.height[k];
  }
  return { count: n, ...out, cells, bounds: b, area: forma.area / 1e4, density: densidad, limited, ms: performance.now() - t0 };
}

/** @param {number} a @param {number} b @param {number} x */
function smooth(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
