import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scatterGrass, createShape, validateGrassOptions, DEFAULTS, pointInPolygon } from '../src/index.js';

const cuadrado = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

test('reproducible: misma semilla, mismas briznas; otra semilla, otras', () => {
  const o = { polygon: cuadrado(0, 0, 300, 300), density: 800 };
  const a = scatterGrass({ ...o, seed: 7 }), b = scatterGrass({ ...o, seed: 7 }), c = scatterGrass({ ...o, seed: 8 });
  assert.equal(a.count, b.count);
  assert.deepEqual(a.x, b.x); assert.deepEqual(a.height, b.height); assert.deepEqual(a.tone, b.tone);
  assert.notDeepEqual(a.x.slice(0, 50), c.x.slice(0, 50));
});

test('densidad: 2 × 2 m a 1000/m² da ~4000 (sin matas y con matas)', () => {
  for (const clumping of [0, 0.8]) {
    const g = scatterGrass({ polygon: cuadrado(0, 0, 200, 200), density: 1000, clumping, seed: 3 });
    assert.ok(Math.abs(g.count - 4000) / 4000 < 0.05, `vinieron ${g.count} (clumping ${clumping})`);
    assert.ok(Math.abs(g.area - 4) < 1e-9);
  }
});

test('respeta la forma: nada afuera ni en el sendero (agujero), con matas fuertes', () => {
  const borde = [[0, 0], [400, 0], [400, 300], [200, 380], [0, 300]];
  const sendero = [[-50, 120], [450, 140], [450, 190], [-50, 170]]; // cruza de lado a lado
  const g = scatterGrass({ polygon: borde, holes: [sendero], density: 1500, clumping: 1, clumpSize: 40, seed: 11 });
  assert.ok(g.count > 10000);
  for (let k = 0; k < g.count; k++) {
    const p = [g.x[k], g.z[k]];
    assert.ok(pointInPolygon(p, borde), `afuera: ${p}`);
    assert.ok(!pointInPolygon(p, sendero), `en el sendero: ${p}`);
  }
});

test('triángulos 3D: altura baricéntrica, densidad por m² real en la pendiente', () => {
  // un plano inclinado 45° (sube 100 cm en 100 cm de X): área real = √2 m²
  const tris = [0, 0, 0, 100, 100, 0, 100, 100, 100, 0, 0, 0, 100, 100, 100, 0, 0, 100];
  const g = scatterGrass({ triangles3d: tris, density: 2000, clumping: 0, seed: 5 });
  const esperado = 2000 * Math.SQRT2;
  assert.ok(Math.abs(g.count - esperado) / esperado < 0.06, `vinieron ${g.count}, esperaba ~${esperado.toFixed(0)}`);
  for (let k = 0; k < g.count; k++) assert.ok(Math.abs(g.y[k] - g.x[k]) < 1e-3, 'la altura sigue al plano');
  // dos piezas a distinta altura: cada brizna toma la suya
  const dos = [0, 10, 0, 50, 10, 0, 0, 10, 50, 100, 40, 0, 150, 40, 0, 100, 40, 50];
  const h = scatterGrass({ triangles3d: dos, density: 3000, seed: 2 });
  for (let k = 0; k < h.count; k++) assert.equal(h.y[k], h.x[k] < 75 ? 10 : 40);
});

test('máscara (zona del pincel): solo donde la densidad > 0, proporcional', () => {
  const zona = { density: ([x, , z]) => (Math.hypot(x, z) < 100 ? 1 : 0), bounds: () => ({ min: [-150, 0, -150], max: [150, 0, 150] }) };
  const g = scatterGrass({ zone: zona, density: 1000, clumping: 0.5, maskStep: 0, seed: 1 });
  for (let k = 0; k < g.count; k++) assert.ok(Math.hypot(g.x[k], g.z[k]) < 100);
  const esperado = 1000 * Math.PI; // π m²
  assert.ok(Math.abs(g.count - esperado) / esperado < 0.06, `vinieron ${g.count}`);
  // a media densidad, la mitad
  const m = scatterGrass({ mask: () => 0.5, bounds: { min: [0, 0], max: [200, 200] }, density: 1000, seed: 1 });
  assert.ok(Math.abs(m.count - 2000) / 2000 < 0.06, `vinieron ${m.count}`);
  // la máscara recibe la altura del suelo
  let ys = new Set();
  scatterGrass({ mask: (p) => { ys.add(p[1]); return 1; }, bounds: { min: [0, 0], max: [50, 50] }, level: 33, density: 100, maskStep: 0 });
  assert.deepEqual([...ys], [33]);
});

test('matas: con clumping las briznas se amontonan (más varianza por casillero)', () => {
  const varianza = (g) => {
    const n = 20, c = new Float64Array(n * n);
    for (let k = 0; k < g.count; k++) c[Math.min(n - 1, Math.floor(g.z[k] / 10)) * n + Math.min(n - 1, Math.floor(g.x[k] / 10))]++;
    const m = c.reduce((a, b) => a + b) / c.length;
    return c.reduce((a, b) => a + (b - m) ** 2, 0) / c.length / m;
  };
  const o = { polygon: cuadrado(0, 0, 200, 200), density: 2000, clumpSize: 25, seed: 4 };
  const suelto = varianza(scatterGrass({ ...o, clumping: 0 })), juntas = varianza(scatterGrass({ ...o, clumping: 0.9 }));
  assert.ok(juntas > suelto * 3, `suelto ${suelto.toFixed(2)} juntas ${juntas.toFixed(2)}`);
});

test('tope de briznas: baja la densidad pareja y lo avisa', () => {
  const g = scatterGrass({ polygon: cuadrado(0, 0, 1000, 1000), density: 2000, maxBlades: 20000, seed: 1 });
  assert.ok(g.count <= 20000 && g.count > 18000, `vinieron ${g.count}`);
  assert.equal(g.limited, true);
  assert.ok(g.density < 2000);
  // pareja: la última fila de celdas también tiene pasto
  const ultima = g.cells.filter((c) => c.j === Math.max(...g.cells.map((q) => q.j)));
  assert.ok(ultima.reduce((s, c) => s + c.count, 0) > 1000);
});

test('celdas: cubren todas las briznas, cada una dentro de su caja', () => {
  const g = scatterGrass({ polygon: cuadrado(-250, -100, 450, 330), density: 300, cellSize: 200, seed: 9 });
  assert.equal(g.cells.reduce((s, c) => s + c.count, 0), g.count);
  for (const c of g.cells) for (let k = c.start; k < c.start + c.count; k++) {
    assert.ok(g.x[k] >= c.min[0] - 1e-3 && g.x[k] <= c.max[0] + 1e-3 && g.z[k] >= c.min[1] - 1e-3 && g.z[k] <= c.max[1] + 1e-3);
    assert.ok(g.height[k] <= c.maxHeight);
  }
});

test('parches secos: dryness 0 no seca nada; dryness alto seca bastante', () => {
  const o = { polygon: cuadrado(0, 0, 600, 600), density: 200, seed: 2 };
  const nada = scatterGrass({ ...o, dryness: 0 }), mucho = scatterGrass({ ...o, dryness: 0.8 });
  assert.ok(Math.max(...nada.tone) < 0.1);
  const secas = mucho.tone.filter((t) => t > 0.5).length / mucho.count;
  assert.ok(secas > 0.3, `secas ${secas}`);
});

test('validación de opciones', () => {
  assert.ok(validateGrassOptions(DEFAULTS));
  assert.throws(() => scatterGrass({ polygon: cuadrado(0, 0, 10, 10), density: -1 }), /density/);
  assert.throws(() => scatterGrass({ polygon: cuadrado(0, 0, 10, 10), bend: 2 }), /bend/);
  assert.throws(() => scatterGrass({ polygon: cuadrado(0, 0, 10, 10), maxBlades: 1.5 }), /maxBlades/);
  assert.throws(() => scatterGrass({ polygon: cuadrado(0, 0, 10, 10), colorTip: 'verde' }), /colorTip/);
  assert.throws(() => scatterGrass({ density: 100 }), /forma/);
  assert.throws(() => scatterGrass({ polygon: [[0, 0], [1, 1]] }), /polígono/);
  assert.throws(() => createShape({ mask: () => 1, bounds: { min: [0, 0], max: [0, 10] } }), /caja/);
});
