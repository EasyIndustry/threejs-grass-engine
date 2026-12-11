// Dónde crece el pasto: una forma en XZ que dice, para cada punto, con qué peso se acepta una
// brizna (0 = nada, 1 = densidad completa) y a qué altura está el suelo. Sale de:
//   - un polígono (con agujeros: senderos, canteros; un agujero puede pasarse del borde);
//   - triángulos en XZ (la huella de una malla vista desde arriba) o en 3D (con la altura real de
//     cada punto por interpolación baricéntrica y la pendiente contada en el área);
//   - una máscara `mask([x, y, z]) → 0..1` con una caja (una zona pintada con el pincel), sola o
//     encima de cualquiera de las anteriores.
// Puro.

/** @typedef {[number, number]} Vec2 */
/** @typedef {{ min: Vec2, max: Vec2 }} Bounds  caja en XZ (unidades de la escena) */
/**
 * @typedef {object} Shape
 * @property {Bounds} bounds
 * @property {number} area  área real en unidades² (con pendiente; con máscara, pesada por ella)
 * @property {number} slopeMax  cuánto más área real que proyectada tiene la parte más empinada (≥ 1)
 * @property {(x: number, z: number) => number} weight  0..1: probabilidad de aceptar una brizna
 * @property {(x: number, z: number) => number | null} heightAt  altura del suelo, o null si no hay
 */

/** ¿El punto está adentro del polígono? (par-impar; puede ser cóncavo). @param {Vec2} p @param {Vec2[]} poly */
export function pointInPolygon(p, poly) {
  let dentro = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) dentro = !dentro;
  }
  return dentro;
}

/** Área (sin signo) de un polígono simple. @param {Vec2[]} poly */
export function polygonArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  return Math.abs(a) / 2;
}

/** La caja de un conjunto de puntos. @param {Iterable<Vec2>} pts @returns {Bounds} */
export function boundsOf(pts) {
  const min = /** @type {Vec2} */ ([Infinity, Infinity]), max = /** @type {Vec2} */ ([-Infinity, -Infinity]);
  for (const [x, z] of pts) { if (x < min[0]) min[0] = x; if (z < min[1]) min[1] = z; if (x > max[0]) max[0] = x; if (z > max[1]) max[1] = z; }
  return { min, max };
}

/** Normaliza una caja: acepta { min: [x, z] } o { min: [x, y, z] } (la de zone.bounds()). @param {any} b @returns {Bounds} */
export function toBounds(b) {
  if (!b || !b.min || !b.max) throw new TypeError('la caja va { min: [x, z], max: [x, z] } (o [x, y, z])');
  const xz = (/** @type {number[]} */ v) => /** @type {Vec2} */ (v.length >= 3 ? [v[0], v[2]] : [v[0], v[1]]);
  const r = { min: xz(b.min), max: xz(b.max) };
  if (!(r.max[0] > r.min[0] && r.max[1] > r.min[1])) throw new RangeError('la caja va con ancho y fondo > 0');
  return r;
}

/** Polígono par-impar con agujeros, con las aristas en arreglos planos para que vaya rápido. @param {Vec2[][]} rings */
function polygonTester(rings) {
  const e = [];
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) e.push(r[i][0], r[i][1], r[j][0], r[j][1]);
  const E = Float64Array.from(e);
  return (/** @type {number} */ x, /** @type {number} */ z) => {
    let dentro = false;
    for (let k = 0; k < E.length; k += 4) {
      const xi = E[k], zi = E[k + 1], xj = E[k + 2], zj = E[k + 3];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) dentro = !dentro;
    }
    return dentro;
  };
}

/**
 * Triángulos con una grilla de cubetas. `tris` plano: XZ (6 por triángulo) o 3D (9 por triángulo).
 * Devuelve el triángulo de arriba que contiene un punto (o -1) y su altura interpolada.
 * @param {ArrayLike<number>} tris @param {boolean} es3d
 */
function triangleIndex(tris, es3d) {
  const paso = es3d ? 9 : 6, n = Math.floor(tris.length / paso);
  const X = (/** @type {number} */ t, /** @type {number} */ v) => tris[t * paso + v * (es3d ? 3 : 2)];
  const Y = (/** @type {number} */ t, /** @type {number} */ v) => (es3d ? tris[t * paso + v * 3 + 1] : 0);
  const Z = (/** @type {number} */ t, /** @type {number} */ v) => tris[t * paso + v * (es3d ? 3 : 2) + (es3d ? 2 : 1)];
  const pts = [];
  let proy = 0, real = 0, slopeMax = 1;
  const area2 = new Float64Array(n), factor = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    for (let v = 0; v < 3; v++) pts.push(/** @type {Vec2} */ ([X(t, v), Z(t, v)]));
    const ax = X(t, 0), az = Z(t, 0), bx = X(t, 1), bz = Z(t, 1), cx = X(t, 2), cz = Z(t, 2);
    area2[t] = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    const ap = Math.abs(area2[t]) / 2;
    let k = 1;
    if (es3d && ap > 0) {
      const ay = Y(t, 0), by = Y(t, 1), cy = Y(t, 2);
      const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
      const ar = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      k = ar / ap;
    }
    factor[t] = k; proy += ap; real += ap * k;
    if (ap > 0 && k > slopeMax) slopeMax = k;
  }
  if (!n) throw new TypeError('la lista de triángulos está vacía');
  const b = boundsOf(pts);
  const w = b.max[0] - b.min[0] || 1, d = b.max[1] - b.min[1] || 1;
  const lado = Math.max(Math.sqrt(proy / n) * 2, Math.max(w, d) / 256, 1e-6);
  const nx = Math.max(1, Math.ceil(w / lado)), nz = Math.max(1, Math.ceil(d / lado));
  /** @type {number[][]} */ const cubetas = Array.from({ length: nx * nz }, () => []);
  for (let t = 0; t < n; t++) {
    if (area2[t] === 0) continue;
    const x0 = Math.min(X(t, 0), X(t, 1), X(t, 2)), x1 = Math.max(X(t, 0), X(t, 1), X(t, 2));
    const z0 = Math.min(Z(t, 0), Z(t, 1), Z(t, 2)), z1 = Math.max(Z(t, 0), Z(t, 1), Z(t, 2));
    const i0 = Math.max(0, Math.floor((x0 - b.min[0]) / lado)), i1 = Math.min(nx - 1, Math.floor((x1 - b.min[0]) / lado));
    const j0 = Math.max(0, Math.floor((z0 - b.min[1]) / lado)), j1 = Math.min(nz - 1, Math.floor((z1 - b.min[1]) / lado));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cubetas[j * nx + i].push(t);
  }
  const ultimo = { t: -1, y: 0 };
  /** El triángulo más alto que contiene (x, z): { t, y } (t = -1 si ninguno). */
  function find(/** @type {number} */ x, /** @type {number} */ z) {
    const i = Math.floor((x - b.min[0]) / lado), j = Math.floor((z - b.min[1]) / lado);
    ultimo.t = -1; ultimo.y = -Infinity;
    if (i < 0 || j < 0 || i >= nx || j >= nz) return ultimo;
    for (const t of cubetas[j * nx + i]) {
      const ax = X(t, 0), az = Z(t, 0), bx = X(t, 1), bz = Z(t, 1), cx = X(t, 2), cz = Z(t, 2), a = area2[t];
      const w0 = ((bx - x) * (cz - z) - (bz - z) * (cx - x)) / a;
      const w1 = ((cx - x) * (az - z) - (cz - z) * (ax - x)) / a;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const y = w0 * Y(t, 0) + w1 * Y(t, 1) + w2 * Y(t, 2);
      if (ultimo.t < 0 || y > ultimo.y) { ultimo.t = t; ultimo.y = y; }
      if (!es3d) break;
    }
    return ultimo;
  }
  return { bounds: b, find, factor, projectedArea: proy, area: real, slopeMax };
}

/**
 * Arma la forma. Hace falta al menos una de: `polygon`, `triangles`, `triangles3d`, `mask`+`bounds`
 * o `zone`.
 * @param {{ polygon?: Vec2[], holes?: Vec2[][], triangles?: ArrayLike<number>, triangles3d?: ArrayLike<number>,
 *   mask?: (p: [number, number, number]) => number, zone?: { density: (p: [number, number, number]) => number, bounds: () => any },
 *   bounds?: any, level?: number, heightAt?: (x: number, z: number) => number | null | undefined, maskStep?: number }} o
 *   polygon: contorno en XZ; holes: agujeros (senderos). triangles: lista plana [ax, az, bx, bz, cx, cz, …];
 *   triangles3d: [ax, ay, az, bx, by, bz, …] (la altura sale de ahí). mask / zone.density: 0..1 en
 *   [x, y, z] (y = la altura del suelo ahí). bounds: la caja (con máscara sola; si no, recorta).
 *   level: altura del suelo cuando no hay triangles3d ni heightAt. heightAt: altura del suelo
 *   (null = ahí no hay suelo). maskStep: lado de la grilla donde se cachea la máscara (0 = exacta).
 * @returns {Shape}
 */
export function createShape(o) {
  const { polygon, holes = [], triangles, triangles3d, zone, level = 0, heightAt, maskStep = 10 } = o;
  const mask = o.mask ?? (zone ? zone.density.bind(zone) : undefined);
  /** @type {Bounds | null} */ let b = null;
  /** @type {((x: number, z: number) => number) | null} */ let base = null; // peso geométrico 0..1
  /** @type {((x: number, z: number) => number | null) | null} */ let alturaBase = null;
  let area = 0, slopeMax = 1;

  if (polygon) {
    if (!Array.isArray(polygon) || polygon.length < 3) throw new TypeError('el polígono va con al menos 3 puntos [x, z]');
    for (const h of holes) if (!Array.isArray(h) || h.length < 3) throw new TypeError('cada agujero va con al menos 3 puntos [x, z]');
    // adentro del contorno y afuera de todos los agujeros (un agujero puede pasarse del borde)
    const borde = polygonTester([polygon]), agujeros = holes.map((h) => polygonTester([h]));
    const dentro = (/** @type {number} */ x, /** @type {number} */ z) => borde(x, z) && !agujeros.some((f) => f(x, z));
    b = boundsOf(polygon);
    base = (x, z) => (dentro(x, z) ? 1 : 0);
    area = polygonArea(polygon);
    if (holes.length) { // con agujeros (que pueden pasarse del borde o pisarse), el área se cuenta en una grilla fina
      const n = 256, bb = /** @type {Bounds} */ (b), sx = (bb.max[0] - bb.min[0]) / n, sz = (bb.max[1] - bb.min[1]) / n;
      let c = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (dentro(bb.min[0] + (i + 0.5) * sx, bb.min[1] + (j + 0.5) * sz)) c++;
      area = c * sx * sz;
    }
  } else if (triangles3d || triangles) {
    const es3d = !!triangles3d;
    const T = triangleIndex(/** @type {ArrayLike<number>} */ (triangles3d ?? triangles), es3d);
    b = T.bounds; area = T.area; slopeMax = T.slopeMax;
    base = (x, z) => { const f = T.find(x, z); return f.t < 0 ? 0 : T.factor[f.t] / slopeMax; };
    if (es3d) alturaBase = (x, z) => { const f = T.find(x, z); return f.t < 0 ? null : f.y; };
  }

  const zb = o.bounds ?? (zone ? zone.bounds() : null);
  if (zb) { const c = toBounds(zb); b = b ? { min: [Math.max(b.min[0], c.min[0]), Math.max(b.min[1], c.min[1])], max: [Math.min(b.max[0], c.max[0]), Math.min(b.max[1], c.max[1])] } : c; }
  if (!b) throw new TypeError('falta la forma: polygon, triangles, triangles3d, o mask/zone con su caja (bounds)');
  if (!(b.max[0] > b.min[0] && b.max[1] > b.min[1])) throw new RangeError('la forma quedó sin superficie (caja vacía)');
  const caja = /** @type {Bounds} */ (b);

  /** @type {(x: number, z: number) => number | null} */
  const alto = alturaBase ?? (heightAt ? (x, z) => { const y = heightAt(x, z); return y == null || !Number.isFinite(y) ? null : y; } : () => level);

  /** @type {(x: number, z: number) => number} */
  let weight = base ?? (() => 1);
  if (mask) {
    if (typeof mask !== 'function') throw new TypeError('mask va una función ([x, y, z]) → 0..1');
    const crudo = (/** @type {number} */ x, /** @type {number} */ z) => { const y = alto(x, z); if (y === null) return 0; const v = +mask([x, y, z]); return v > 0 ? Math.min(1, v) : 0; };
    let m = crudo;
    if (maskStep > 0) { // la máscara cacheada en una grilla e interpolada (una zona recorre todos sus toques)
      const nx = Math.ceil((caja.max[0] - caja.min[0]) / maskStep) + 1, nz = Math.ceil((caja.max[1] - caja.min[1]) / maskStep) + 1;
      const g = new Float32Array(nx * nz);
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) g[j * nx + i] = crudo(caja.min[0] + i * maskStep, caja.min[1] + j * maskStep);
      m = (x, z) => {
        const fx = (x - caja.min[0]) / maskStep, fz = (z - caja.min[1]) / maskStep;
        const i = Math.min(nx - 2, Math.max(0, Math.floor(fx))), j = Math.min(nz - 2, Math.max(0, Math.floor(fz)));
        const tx = Math.min(1, Math.max(0, fx - i)), tz = Math.min(1, Math.max(0, fz - j));
        const a = g[j * nx + i], bb = g[j * nx + i + 1], c = g[(j + 1) * nx + i], d = g[(j + 1) * nx + i + 1];
        return (a * (1 - tx) + bb * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
      };
    }
    const geo = weight;
    weight = base ? (x, z) => { const w = geo(x, z); return w > 0 ? w * m(x, z) : 0; } : m;
    // el área pesada por la máscara, en una grilla gruesa (para el tope de briznas y las estadísticas)
    const n = 96, sx = (caja.max[0] - caja.min[0]) / n, sz = (caja.max[1] - caja.min[1]) / n;
    let s = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) s += weight(caja.min[0] + (i + 0.5) * sx, caja.min[1] + (j + 0.5) * sz);
    area = s * sx * sz * slopeMax;
  }
  return { bounds: caja, area, slopeMax, weight, heightAt: alto };
}
