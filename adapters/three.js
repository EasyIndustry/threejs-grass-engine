// El pasto en three: las briznas del núcleo en un InstancedMesh por celda (chunk) con un
// MeshStandardMaterial estándar (doble cara, color por vértice base→punta, tono por instancia).
// Sin shader propio: el viento y el aplastado se agregan en el visor por onBeforeCompile, así el
// path tracer ve un material estándar quieto (curvatura, ancho, alto y giro viven en la geometría
// y en instanceMatrix; el tono seco en instanceColor).
//
// LOD por celda según la distancia a la cámara: cerca todas las briznas con 4 segmentos; a media
// distancia una fracción con 2 segmentos y más anchas; lejos una fracción menor de un triángulo y
// más anchas todavía; más allá, nada. Culling por celda (la esfera de cada celda). Las celdas
// lejanas no proyectan sombra.
//
// Para threejs-render-engine: las mallas llevan userData.noAO / noEdge (el AO y el contorno fino no
// respetan briznas de medio centímetro) y no se dejan raycastear (con un millón de instancias el
// pincel se colgaría).
import { scatterGrass, validateGrassOptions, DEFAULTS } from '../src/index.js';

/** @typedef {typeof import('three')} THREE */

/** ¿El material coincide con el filtro? (nombre, el material mismo, su uuid o una función) */
function coincide(/** @type {any} */ m, /** @type {any} */ filtro) {
  if (!m) return false;
  if (typeof filtro === 'function') return !!filtro(m);
  if (typeof filtro === 'string') return m.name === filtro || m.uuid === filtro;
  return m === filtro;
}

/**
 * Todas las mallas debajo de `root` que usan un material (por nombre, el material mismo, su uuid
 * o una función m => boolean). Con materiales múltiples alcanza con que un grupo lo use.
 * @param {import('three').Object3D} root @param {string | import('three').Material | ((m: import('three').Material) => boolean)} material
 * @returns {import('three').Mesh[]}
 */
export function meshesByMaterial(root, material) {
  /** @type {any[]} */ const out = [];
  root.traverse((o) => { const m = /** @type {any} */ (o); if (m.isMesh && !m.isInstancedMesh && [].concat(m.material).some((x) => coincide(x, material))) out.push(m); });
  return out;
}

/**
 * La huella de una o varias mallas vista desde arriba: los triángulos que miran hacia arriba (en
 * XZ y en 3D, en coordenadas del mundo), la altura más alta (level) y el área real en unidades².
 * Con `material`, solo las caras de ese material (útil con mallas de materiales múltiples).
 * Misma idea que footprint() de threejs-water-engine, con la altura de cada vértice.
 * @param {THREE} THREE @param {import('three').Object3D | import('three').Object3D[]} objetos
 * @param {{ up?: number, material?: string | import('three').Material | ((m: any) => boolean) }} [o]  up: |normal.y| mínimo (0.7 ≈ hasta 45°)
 */
export function footprint(THREE, objetos, { up = 0.7, material } = {}) {
  /** @type {number[]} */ const tris = [], tris3 = [];
  let nivel = -Infinity, area = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const objeto of [].concat(/** @type {any} */ (objetos))) {
    /** @type {any} */ (objeto).updateWorldMatrix(true, true);
    /** @type {any} */ (objeto).traverse((/** @type {any} */ m) => {
      if (!m.isMesh || m.isInstancedMesh) return;
      const g = m.geometry, pos = g.attributes.position, idx = g.index;
      const total = idx ? idx.count : pos.count;
      const mats = [].concat(m.material);
      const rangos = Array.isArray(m.material) && g.groups.length
        ? g.groups.filter((/** @type {any} */ gr) => !material || coincide(mats[gr.materialIndex], material)).map((/** @type {any} */ gr) => [gr.start, Math.min(total, gr.start + gr.count)])
        : (!material || mats.some((x) => coincide(x, material)) ? [[0, total]] : []);
      for (const [desde, hasta] of rangos) for (let k = desde; k + 2 < hasta; k += 3) {
        const i0 = idx ? idx.getX(k) : k, i1 = idx ? idx.getX(k + 1) : k + 1, i2 = idx ? idx.getX(k + 2) : k + 2;
        a.fromBufferAttribute(pos, i0).applyMatrix4(m.matrixWorld);
        b.fromBufferAttribute(pos, i1).applyMatrix4(m.matrixWorld);
        c.fromBufferAttribute(pos, i2).applyMatrix4(m.matrixWorld);
        n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
        const doble = n.length();
        if (doble === 0) continue;
        if (n.y / doble < up) { if (!(m.material?.side === THREE.DoubleSide && -n.y / doble >= up)) continue; } // de costado o de abajo
        tris.push(a.x, a.z, b.x, b.z, c.x, c.z);
        tris3.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
        nivel = Math.max(nivel, a.y, b.y, c.y);
        area += doble / 2;
      }
    });
  }
  if (!tris.length) throw new Error('las mallas no tienen caras hacia arriba para sembrar pasto');
  return { triangles: tris, triangles3d: tris3, level: nivel, area };
}

/**
 * La geometría de una brizna de alto 1: en el plano XY, afinada hacia la punta y curvada hacia +Z
 * (z = t²; instanceMatrix escala Z con la curvatura de cada brizna). Normales hacia arriba (así no
 * se ve oscura de canto ni de atrás). Color por vértice de la base a la punta.
 * @param {THREE} THREE @param {number} segments 1..8 @param {{ base: import('three').Color, tip: import('three').Color }} colores
 */
export function createBladeGeometry(THREE, segments, colores) {
  const s = Math.max(1, Math.min(8, Math.round(segments)));
  /** @type {number[]} */ const P = [], N = [], C = [], I = [];
  for (let k = 0; k < s; k++) {
    const t = k / s, hw = 0.5 * Math.pow(1 - t, 0.8);
    P.push(-hw, t, t * t, hw, t, t * t);
  }
  P.push(0, 1, 1);
  for (let v = 0; v < P.length / 3; v++) N.push(0, 1, 0);
  for (let k = 0; k < s - 1; k++) { const a = k * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const u = (s - 1) * 2; I.push(u, u + 1, s * 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(P.length), 3));
  g.setIndex(I);
  pintarGeometria(g, colores);
  return g;
}

function pintarGeometria(/** @type {any} */ g, /** @type {{ base: any, tip: any }} */ { base, tip }) {
  const P = g.attributes.position, C = g.attributes.color;
  for (let v = 0; v < P.count; v++) {
    const t = Math.pow(Math.max(0, Math.min(1, P.getY(v))), 0.85);
    C.setXYZ(v, base.r + (tip.r - base.r) * t, base.g + (tip.g - base.g) * t, base.b + (tip.b - base.b) * t);
  }
  C.needsUpdate = true;
}

const GLSL_COMUN = /* glsl */ `
uniform float gTime;
uniform float gStrength;
uniform float gSpeed;
uniform vec2 gWindDir;
uniform vec4 gTrample;
uniform float gWidth;
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`;

// El viento: se calcula en el espacio de la malla (cm) y se pasa al de la instancia con la inversa
// de su matriz, así todo lo que sigue (sombras, posición en el mundo) ve la brizna movida.
const GLSL_VIENTO = /* glsl */ `
#ifdef USE_INSTANCING
{
  float gt = clamp(position.y, 0.0, 1.0);
  transformed.x *= gWidth;
  vec3 gBase = instanceMatrix[3].xyz;
  float gH = length(instanceMatrix[1].xyz);
  float gPh = gHash(gBase.xz * 0.37) * 6.2831853;
  vec2 gP = gBase.xz * 0.01;
  float gGust = gNoise(gP * 0.35 - gWindDir * gTime * gSpeed * 0.35);
  float gSway = sin(gTime * (1.7 + gSpeed * 0.35) + gPh + dot(gP, gWindDir) * 1.3);
  float gFlick = sin(gTime * 5.3 + gPh * 3.0) * 0.06;
  vec2 gOff = gWindDir * (gStrength * (0.2 + 0.95 * gGust + 0.2 * gSway)) + vec2(-gWindDir.y, gWindDir.x) * gFlick * gStrength;
  vec2 gD = gBase.xz - gTrample.xz;
  float gDist = length(gD);
  float gPress = gTrample.w > 0.0 ? 1.0 - smoothstep(gTrample.w * 0.55, gTrample.w, gDist) : 0.0;
  gOff = mix(gOff, (gDist > 0.001 ? gD / gDist : vec2(1.0, 0.0)) * 1.3, gPress);
  float gL = min(length(gOff), 1.4);
  if (gL > 0.0) gOff = normalize(gOff) * gL;
  float gK = gt * gt;
  vec3 gW = vec3(gOff.x, -0.45 * gL * gL, gOff.y) * gH * gK;
  transformed += inverse(mat3(instanceMatrix)) * gW;
}
#endif`;

/**
 * Parchea un material (el estándar o el de profundidad para las sombras) con el viento.
 * @param {any} mat @param {Record<string, { value: any }>} uniforms compartidos @param {{ value: number }} ancho
 */
function conViento(mat, uniforms, ancho) {
  mat.onBeforeCompile = (/** @type {any} */ sh) => {
    Object.assign(sh.uniforms, uniforms, { gWidth: ancho });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${GLSL_COMUN}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${GLSL_VIENTO}`);
    // doble cara sin dar vuelta la normal de atrás (si no, la cara de atrás sale oscura)
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n#ifndef FLAT_SHADED\nnormal = normalize( vNormal ); nonPerturbedNormal = normal;\n#endif');
  };
  mat.customProgramCacheKey = () => 'threejs-grass-engine-1';
  return mat;
}

const CLAVES_COLOR = ['colorBase', 'colorTip', 'colorDry'];
const CLAVES_SIEMBRA = Object.keys(DEFAULTS).filter((k) => !CLAVES_COLOR.includes(k));

/**
 * @typedef {object} GrassLOD
 * @property {number} [near]  hasta acá, todas las briznas (cm; por defecto 900)
 * @property {number} [mid]   hasta acá, `midFraction` de las briznas, 2 segmentos (2200)
 * @property {number} [far]   hasta acá, `farFraction`, 1 triángulo (5000); más lejos no se dibuja
 * @property {number} [midFraction] (0.35) @property {number} [farFraction] (0.1)
 * @property {number} [shadowDistance]  las celdas más lejanas no proyectan sombra (1500)
 */

/**
 * Pasto en three.
 * @param {{ THREE: THREE,
 *   shape?: { polygon: [number, number][], holes?: [number, number][][] } | [number, number][], polygon?: [number, number][], holes?: [number, number][][],
 *   footprint?: ReturnType<typeof footprint> | import('three').Object3D | import('three').Object3D[],
 *   meshes?: import('three').Object3D[], root?: import('three').Object3D, material?: any,
 *   zone?: { density: (p: [number, number, number]) => number, bounds: () => any }, mask?: (p: [number, number, number]) => number, bounds?: any,
 *   level?: number, ground?: import('three').Object3D | import('three').Object3D[], groundStep?: number, heightAt?: (x: number, z: number) => number | null,
 *   lod?: GrassLOD, castShadow?: boolean, receiveShadow?: boolean, segments?: number, up?: number, maskStep?: number,
 *   wind?: { strength?: number, speed?: number, direction?: number | [number, number] } } & Partial<typeof DEFAULTS>} o
 *   Dónde: `shape`/`polygon`+`holes` (XZ, con `level`), `footprint` (huella o mallas: la altura sale
 *   de cada cara), `meshes` (lista de mallas) o `root`+`material` (todas las piezas con ese
 *   material), `zone` (zona del pincel) o `mask`+`bounds`; se combinan (huella + zona = la zona
 *   recortada a las piezas). `ground`: mallas para sacar la altura con un rayo hacia abajo (con
 *   shape/zone sobre un terreno). Parámetros del pasto: ver DEFAULTS.
 */
export function createGrass(o) {
  const { THREE } = o;
  if (!THREE) throw new TypeError('createGrass va con { THREE }');
  validateGrassOptions(o);
  /** @type {Record<string, any>} */ const params = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) if (/** @type {any} */ (o)[k] !== undefined) params[k] = /** @type {any} */ (o)[k];
  const lod = { near: 900, mid: 2200, far: 5000, midFraction: 0.35, farFraction: 0.1, shadowDistance: 1500, ...(o.lod ?? {}) };
  let castShadow = o.castShadow ?? true;
  const receiveShadow = o.receiveShadow ?? true;

  // ---- la forma, en lo que entiende el núcleo
  /** @type {Record<string, any>} */ const forma = { level: o.level ?? 0, maskStep: o.maskStep };
  const sh = Array.isArray(o.shape) ? { polygon: o.shape } : o.shape;
  if (sh?.polygon || o.polygon) { forma.polygon = sh?.polygon ?? o.polygon; forma.holes = sh?.holes ?? o.holes ?? []; }
  /** @type {any} */ let huella = o.footprint;
  if (!huella && o.meshes) huella = o.meshes;
  if (!huella && o.root && o.material) {
    const ms = meshesByMaterial(o.root, o.material);
    if (!ms.length) throw new Error('ninguna malla usa ese material');
    huella = footprint(THREE, ms, { up: o.up, material: o.material });
  }
  if (huella && !huella.triangles) huella = footprint(THREE, huella, { up: o.up });
  if (huella) { forma.triangles3d = huella.triangles3d; if (!forma.triangles3d) { forma.triangles = huella.triangles; forma.level = o.level ?? huella.level; } }
  if (o.zone) forma.zone = o.zone;
  if (o.mask) { forma.mask = o.mask; forma.bounds = o.bounds; }
  else if (o.bounds) forma.bounds = o.bounds;
  if (o.heightAt) forma.heightAt = o.heightAt;
  if (o.ground) forma.heightAt = alturaPorRayo(THREE, o.ground, o.groundStep ?? 20);

  // ---- materiales: uno por nivel de LOD (cambia el ancho), con sus pares de profundidad
  const uniforms = {
    gTime: { value: 0 }, gStrength: { value: 0.35 }, gSpeed: { value: 1.5 },
    gWindDir: { value: new THREE.Vector2(1, 0) }, gTrample: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  const colores = () => ({ base: new THREE.Color(params.colorBase), tip: new THREE.Color(params.colorTip), dry: new THREE.Color(params.colorDry) });
  const NIVELES = [{ seg: 4 }, { seg: 2 }, { seg: 1 }];
  const geos = NIVELES.map((n) => createBladeGeometry(THREE, n.seg, colores()));
  const anchos = [{ value: 1 }, { value: 1 }, { value: 1 }];
  const fijarAnchos = () => { anchos[1].value = Math.min(3, 1 / Math.sqrt(lod.midFraction)); anchos[2].value = Math.min(4, 1 / Math.sqrt(lod.farFraction)); };
  fijarAnchos();
  const mats = anchos.map((w) => conViento(new THREE.MeshStandardMaterial({ name: 'pasto', vertexColors: true, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide, roughness: 0.82, metalness: 0 }), uniforms, w));
  const deps = anchos.map((w) => conViento(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }), uniforms, w));

  const group = new THREE.Group();
  group.name = 'pasto';
  Object.assign(group.userData, { noAO: true, noEdge: true, grass: true });
  /** @type {{ mesh: any, cell: any, level: number, center: any, radius: number }[]} */ let celdas = [];
  /** @type {ReturnType<typeof scatterGrass> | null} */ let blades = null;
  const stats = { blades: 0, cells: 0, visibleCells: 0, drawnBlades: 0, triangles: 0, generationMs: 0, buildMs: 0, area: 0, density: 0, limited: false };

  function tonos(/** @type {any} */ mesh, /** @type {any} */ cell) {
    const { tip, dry } = colores();
    const rel = [dry.r / Math.max(1e-4, tip.r), dry.g / Math.max(1e-4, tip.g), dry.b / Math.max(1e-4, tip.b)].map((v) => Math.min(4, v));
    const A = mesh.instanceColor.array, b = /** @type {any} */ (blades);
    for (let k = 0; k < cell.count; k++) {
      const q = cell.start + k, t = b.tone[q], luz = 0.86 + 0.28 * ((b.phase[q] / 6.2831853) % 1);
      for (let c = 0; c < 3; c++) A[k * 3 + c] = luz * (1 - t + rel[c] * t);
    }
    mesh.instanceColor.needsUpdate = true;
  }

  function construir() {
    for (const c of celdas) { group.remove(c.mesh); c.mesh.dispose?.(); }
    celdas = [];
    const t0 = performance.now();
    blades = scatterGrass({ ...forma, ...params });
    const t1 = performance.now();
    const b = blades;
    for (const cell of b.cells) {
      const mesh = new THREE.InstancedMesh(geos[0], mats[0], cell.count);
      const M = mesh.instanceMatrix.array;
      for (let k = 0; k < cell.count; k++) {
        const q = cell.start + k, o16 = k * 16;
        const r = b.rotation[q], h = b.height[q], w = b.width[q], be = b.bend[q];
        const cr = Math.cos(r), sr = Math.sin(r), zs = Math.max(0.03, be * 0.65) * h, hy = h * (1 - 0.3 * be);
        M[o16] = cr * w; M[o16 + 1] = 0; M[o16 + 2] = -sr * w; M[o16 + 3] = 0;
        M[o16 + 4] = 0; M[o16 + 5] = hy; M[o16 + 6] = 0; M[o16 + 7] = 0;
        M[o16 + 8] = sr * zs; M[o16 + 9] = 0; M[o16 + 10] = cr * zs; M[o16 + 11] = 0;
        M[o16 + 12] = b.x[q]; M[o16 + 13] = b.y[q]; M[o16 + 14] = b.z[q]; M[o16 + 15] = 1;
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cell.count * 3), 3);
      tonos(mesh, cell);
      const cx = (cell.min[0] + cell.max[0]) / 2, cz = (cell.min[1] + cell.max[1]) / 2, half = (cell.max[0] - cell.min[0]) / 2;
      const cy = (cell.minY + cell.maxY + cell.maxHeight) / 2, alto = (cell.maxY - cell.minY + cell.maxHeight) / 2 + cell.maxHeight * 0.5;
      const radius = Math.hypot(half, half, alto) + cell.maxHeight;
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), radius);
      mesh.boundingBox = new THREE.Box3(new THREE.Vector3(cell.min[0], cell.minY, cell.min[1]), new THREE.Vector3(cell.max[0], cell.maxY + cell.maxHeight, cell.max[1]));
      mesh.customDepthMaterial = deps[0];
      mesh.castShadow = castShadow; mesh.receiveShadow = receiveShadow;
      mesh.raycast = () => {};
      mesh.name = `pasto ${cell.i},${cell.j}`;
      Object.assign(mesh.userData, { noAO: true, noEdge: true, grass: true });
      group.add(mesh);
      celdas.push({ mesh, cell, level: 0, center: mesh.boundingSphere.center, radius: Math.hypot(half, half) });
    }
    Object.assign(stats, { blades: b.count, cells: b.cells.length, generationMs: t1 - t0, buildMs: performance.now() - t1, area: b.area, density: b.density, limited: b.limited });
    aplicarLOD(null);
    return stats;
  }

  const camLocal = new THREE.Vector3();
  /** Elige el nivel de cada celda según la distancia a la cámara (sin cámara: todo completo). */
  function aplicarLOD(/** @type {any} */ camera) {
    let vis = 0, dib = 0, tri = 0;
    if (camera) { camera.getWorldPosition(camLocal); group.worldToLocal(camLocal); }
    for (const c of celdas) {
      let nivel = 0, d = 0;
      if (camera) {
        const dx = Math.max(0, Math.abs(camLocal.x - c.center.x) - c.radius * 0.7071), dz = Math.max(0, Math.abs(camLocal.z - c.center.z) - c.radius * 0.7071), dy = camLocal.y - c.center.y;
        d = Math.hypot(dx, dy, dz);
        nivel = d < lod.near ? 0 : d < lod.mid ? 1 : d < lod.far ? 2 : 3;
      }
      const m = c.mesh;
      if (nivel === 3) { m.visible = false; continue; }
      m.visible = true; vis++;
      const n = c.cell.count;
      m.count = nivel === 0 ? n : Math.max(1, Math.ceil(n * (nivel === 1 ? lod.midFraction : lod.farFraction)));
      if (c.level !== nivel) { m.geometry = geos[nivel]; m.material = mats[nivel]; m.customDepthMaterial = deps[nivel]; c.level = nivel; }
      m.castShadow = castShadow && d < lod.shadowDistance;
      dib += m.count; tri += m.count * (NIVELES[nivel].seg * 2 - 1);
    }
    stats.visibleCells = vis; stats.drawnBlades = dib; stats.triangles = tri;
  }

  construir();

  const api = {
    group,
    uniforms,
    /** Los materiales (uno por nivel de LOD) y la geometría de cada nivel. */
    materials: mats, geometries: geos,
    /** Las briznas del núcleo (arreglos planos ordenados por celda). */
    get blades() { return blades; },
    get params() { return { ...params }; },
    get lod() { return { ...lod }; },
    stats,
    /**
     * Cambia parámetros. Los colores se repintan al toque; lo de la siembra (densidad, alto, …)
     * vuelve a sembrar. También `lod` y `castShadow`.
     * @param {Partial<typeof DEFAULTS> & { lod?: GrassLOD, castShadow?: boolean }} p
     */
    set(p) {
      validateGrassOptions(/** @type {any} */ (p));
      let resembrar = false, repintar = false;
      for (const [k, v] of Object.entries(p)) {
        if (v === undefined) continue;
        if (CLAVES_SIEMBRA.includes(k)) { if (params[k] !== v) { params[k] = v; resembrar = true; } }
        else if (CLAVES_COLOR.includes(k)) { if (params[k] !== v) { params[k] = v; repintar = true; } }
        else if (k === 'lod') { Object.assign(lod, v); fijarAnchos(); }
        else if (k === 'castShadow') castShadow = !!v;
        else throw new RangeError(`parámetro desconocido: ${k}`);
      }
      if (resembrar) construir();
      else if (repintar) { const c = colores(); for (const g of geos) pintarGeometria(g, c); for (const c2 of celdas) tonos(c2.mesh, c2.cell); }
      if (!resembrar) aplicarLOD(ultimaCamara);
      return api;
    },
    /** Vuelve a sembrar con los parámetros actuales. */
    regenerate() { construir(); aplicarLOD(ultimaCamara); return stats; },
    /**
     * El viento del visor (el path tracer no lo ve). strength 0..~1.5 (inclinación de la punta en
     * altos de brizna), speed (m/s a la que viajan las ráfagas), direction en grados (0 = +X, 90 = +Z) o [x, z].
     * @param {{ strength?: number, speed?: number, direction?: number | [number, number] }} w
     */
    wind(w = {}) {
      if (w.strength !== undefined) { if (!(w.strength >= 0)) throw new RangeError('strength va >= 0'); uniforms.gStrength.value = w.strength; }
      if (w.speed !== undefined) { if (!(w.speed >= 0)) throw new RangeError('speed va >= 0'); uniforms.gSpeed.value = w.speed; }
      if (w.direction !== undefined) {
        const d = Array.isArray(w.direction) ? w.direction : [Math.cos((w.direction * Math.PI) / 180), Math.sin((w.direction * Math.PI) / 180)];
        const l = Math.hypot(d[0], d[1]) || 1;
        uniforms.gWindDir.value.set(d[0] / l, d[1] / l);
      }
      const v = uniforms.gWindDir.value;
      return { strength: uniforms.gStrength.value, speed: uniforms.gSpeed.value, direction: (Math.atan2(v.y, v.x) * 180) / Math.PI };
    },
    /**
     * Aplasta el pasto alrededor de un punto (en coordenadas del grupo), p. ej. donde camina la
     * cámara. null lo suelta.
     * @param {{ x: number, y?: number, z: number } | [number, number, number] | null} punto @param {number} [radius] cm
     */
    trample(punto, radius = 40) {
      if (!punto) { uniforms.gTrample.value.w = 0; return; }
      const [x, y, z] = Array.isArray(punto) ? punto : [punto.x, punto.y ?? 0, punto.z];
      uniforms.gTrample.value.set(x, y, z, radius);
    },
    /**
     * Avanza el viento y elige el LOD de cada celda. Llamarlo en cada cuadro.
     * @param {number} dt segundos @param {import('three').Camera} [camera]
     */
    update(dt, camera) {
      uniforms.gTime.value += dt;
      if (camera) ultimaCamara = camera;
      aplicarLOD(ultimaCamara);
    },
    dispose() {
      for (const c of celdas) { group.remove(c.mesh); c.mesh.dispose?.(); }
      celdas = [];
      for (const g of geos) g.dispose();
      for (const m of [...mats, ...deps]) m.dispose();
      group.removeFromParent();
    },
  };
  /** @type {any} */ let ultimaCamara = null;
  api.wind(o.wind ?? {});
  return api;
}

/**
 * Altura del suelo por rayos hacia abajo contra unas mallas, en una grilla de `step` cm que se
 * llena a medida que se pide (bilineal entre nodos; null donde algún nodo no pegó).
 * @param {THREE} THREE @param {import('three').Object3D | import('three').Object3D[]} suelo @param {number} step
 */
export function alturaPorRayo(THREE, suelo, step = 20) {
  const objetos = [].concat(/** @type {any} */ (suelo));
  const caja = new THREE.Box3();
  for (const s of objetos) caja.expandByObject(s);
  const arriba = caja.max.y + 100;
  const ray = new THREE.Raycaster(), abajo = new THREE.Vector3(0, -1, 0), origen = new THREE.Vector3();
  /** @type {Map<number, number>} */ const cache = new Map();
  const nodo = (/** @type {number} */ i, /** @type {number} */ j) => {
    const key = i * 1048576 + j;
    let y = cache.get(key);
    if (y === undefined) {
      origen.set(i * step, arriba, j * step);
      ray.set(origen, abajo);
      const hit = ray.intersectObjects(objetos, true).find((h) => !(/** @type {any} */ (h.object).userData.grass));
      y = hit ? hit.point.y : NaN;
      cache.set(key, y);
    }
    return y;
  };
  return (/** @type {number} */ x, /** @type {number} */ z) => {
    const fx = x / step, fz = z / step, i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
    const a = nodo(i, j), b = nodo(i + 1, j), c = nodo(i, j + 1), d = nodo(i + 1, j + 1);
    if (!(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(d))) return null;
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  };
}
