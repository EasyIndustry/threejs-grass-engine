# threejs-grass-engine

Césped paramétrico como datos. Siembra briznas dentro de **cualquier forma**: un polígono en XZ con
agujeros (senderos, canteros), la huella de una o varias mallas vistas desde arriba (con la altura
real de cada punto, también en pendiente), o una **función de densidad** `([x, y, z]) → 0..1` con su
caja (una zona pintada con el pincel). Muestreo estratificado con jitter, **semilla** reproducible,
**matas**, manchas más altas/bajas y **parches secos** por ruido, tope de briznas y división en
**celdas** para LOD y culling.

El núcleo es puro (sin three ni DOM, JS + JSDoc, sin build ni dependencias). El adaptador three
dibuja cada celda con un `InstancedMesh` y un **`MeshStandardMaterial` estándar** (doble cara, color
por vértice base→punta, tono seco por `instanceColor`). La curvatura, el ancho, el alto y el giro
están en la geometría y en `instanceMatrix`; el **viento** y el **aplastado** se agregan solo en el
visor por `onBeforeCompile`, así el path tracer ve un material estándar quieto.

Escena en **cm**, Y arriba. Densidad en **briznas/m²**.

```js
import { scatterGrass } from 'threejs-grass-engine';
import { createGrass, footprint, meshesByMaterial } from 'threejs-grass-engine/three';

// un jardín con un sendero (agujero; puede pasarse del borde)
const pasto = createGrass({ THREE, polygon: borde, holes: [sendero], level: 0, density: 2000, height: 14 });
scene.add(pasto.group);
// en cada cuadro (la cámara elige el LOD de cada celda):
pasto.update(dt, camera);

pasto.set({ dryness: 0.4, colorTip: '#9cbf5a' }); // los colores repintan; lo demás vuelve a sembrar
pasto.wind({ strength: 0.5, speed: 2, direction: 30 }); // grados, 0 = +X, 90 = +Z
pasto.trample(camera.position, 40);               // aplasta alrededor de un punto (null suelta)
pasto.stats; // { blades, cells, visibleCells, drawnBlades, triangles, generationMs, buildMs, area, density, limited }
pasto.dispose();
```

## Dónde crece

`createGrass({ THREE, ...forma, ...parámetros })`, con una (o varias combinadas) de:

| forma | altura de cada brizna |
| --- | --- |
| `polygon` (+ `holes`) o `shape: { polygon, holes }` | `level`, o `ground` (rayo hacia abajo) / `heightAt(x, z)` |
| `footprint: mallas \| footprint(...)` o `meshes: [...]` | la cara de cada malla (interpolación baricéntrica) |
| `root` + `material` (nombre, `Material`, uuid o `m => bool`) | idem: todas las piezas con ese material |
| `zone` (`{ density(p), bounds() }`, la zona del pincel) o `mask` + `bounds` | `level`, `ground` o `heightAt`; con huella, la de la huella |

Con huella + zona, la zona queda recortada a las piezas. Con mallas en pendiente, la densidad se
cuenta por **m² de superficie real** (no proyectada). `footprint()` toma las caras que miran hacia
arriba (`up`: |normal.y| mínimo, 0,7 ≈ 45°), y con `material` solo las de ese material (sirve con
mallas de materiales múltiples). `meshesByMaterial(root, material)` devuelve las mallas que lo usan.

## Parámetros

| | por defecto | |
| --- | --- | --- |
| `density` | 1500 | briznas por m² |
| `height` | 12 | alto medio (cm) |
| `heightVariation` | 0,35 | 0..1: manchas por ruido + azar por brizna |
| `width` | 0,6 | ancho en la base (cm) |
| `bend` | 0,35 | 0..1: curvatura/inclinación |
| `clumping` | 0,35 | 0..1: cuánto se juntan en matas (se abren hacia afuera) |
| `clumpSize` | 14 | distancia entre matas (cm) |
| `dryness` | 0,15 | 0..1: cuánta superficie seca |
| `drynessScale` | 160 | tamaño de los parches secos (cm) |
| `noiseScale` | 120 | tamaño de las manchas más altas/bajas (cm) |
| `colorBase` / `colorTip` / `colorDry` | `#24401a` / `#86b04a` / `#c2a86a` | |
| `seed` | 1 | |
| `maxBlades` | 1 000 000 | tope: si la forma pide más, la densidad baja pareja (`stats.limited`) |
| `cellSize` | 200 | lado de las celdas (cm) |

Del adaptador: `lod: { near: 900, mid: 2200, far: 5000, midFraction: 0.35, farFraction: 0.1, shadowDistance: 1500 }`
(cm; cerca todas las briznas con 4 segmentos, a media distancia el 35 % con 2 segmentos y más
anchas, lejos el 10 % de un triángulo, más allá nada; las celdas más lejanas que `shadowDistance`
no proyectan sombra), `castShadow` (true), `receiveShadow` (true), `wind`, `ground` +
`groundStep` (20 cm), `maskStep` (10 cm: la grilla donde se cachea la máscara/zona).

Las mallas llevan `userData.noAO = noEdge = true` (para threejs-render-engine) y no se dejan
raycastear (con cientos de miles de instancias el pincel se colgaría).

## Núcleo

`scatterGrass(opciones)` → `{ count, x, y, z, rotation, height, width, bend, tone, phase, cells, bounds, area, density, limited, ms }`:
arreglos `Float32Array` ordenados por celda y mezclados dentro de cada una (cualquier prefijo de
una celda es un subconjunto parejo: así baja el LOD). `cells[k] = { i, j, start, count, min, max, minY, maxY, maxHeight }`.
También `createShape`, `validateGrassOptions`, `DEFAULTS`, `rng`, `fbm`, `pointInPolygon`, `polygonArea`.

## En decoracion-web

```js
import { createGrass, meshesByMaterial } from 'threejs-grass-engine/three';

// una zona del pincel (src/brush/zone.js) sobre el piso del jardín
const pasto = createGrass({ THREE, zone, ground: mallaDelPiso, density: 2500, height: 10 });
zone.onChange(() => pasto.regenerate()); // (con debounce: resembrar cuesta ~0,2 s cada 100 m²)

// click: una pieza; Shift+click: todas las piezas de su material
const pasto2 = createGrass({ THREE, meshes: [pieza], density: 2500 });
const pasto3 = createGrass({ THREE, root: modelo, material: pieza.material, density: 2500 });

motor.scene.add(pasto.group);
// en el bucle: pasto.update(dt, camara) — y si se quiere el mismo viento que los árboles,
// pasto.uniforms.gTime.value = VIENTO.tiempo.value
```

## Medido (RTX 3060, Chrome, 1904 × 878, timer query)

| escena | briznas | dibujadas | triángulos | GPU ms/cuadro | generación |
| --- | --- | --- | --- | --- | --- |
| 89 m² a 2000/m² (+17 m² de piezas), cámara a 1,7 m | 212 k | 169 k | 2,2 M | 2,9 | 0,15–0,25 s |
| 460 m² a 2000/m², cámara a 1,7 m | 954 k | 388 k | 3,0 M | 2,3 | 1,0 s |
| 460 m² a 4000/m², cámara a 1,7 m | 1,9 M | 776 k | 6,1 M | 3,9 | 2,0 s |
| idem con LOD largo (near 20 m) | 1,9 M | 1,5 M | 15 M | 8,7 | |

Sombras del sol incluidas (mapa 4096²). Memoria: 64 B por brizna de `instanceMatrix` + 12 B de
color en GPU (1,9 M briznas ≈ 145 MB), y en CPU esos buffers más los arreglos del núcleo (medido:
~370 MB de heap con 1,9 M briznas): por eso el tope por defecto es 1 M.

## Limitaciones

- El viento y el aplastado son solo del visor; el path tracer ve las briznas quietas (y para él
  2 M de instancias es demasiado: conviene marcar el pasto `noRender` o bajar la densidad).
- La fase del viento se deriva de la posición en el shader (el núcleo igual exporta `phase`).
- Normales hacia arriba: el pasto se ilumina como el suelo (no se ve oscuro de canto), sin
  translucidez ni brillo de borde.
- El LOD es por escalones (puede notarse el salto con cámara rápida); las celdas lejanas dibujan
  menos briznas más anchas, no tarjetas con textura.
- Con `ground` la altura sale de una grilla de rayos (bilineal, 20 cm); con huella 3D es exacta.
- Resembrar es en el hilo principal (~2 s por 2 M briznas).

## Ejemplo

`python3 -m http.server` en la raíz y abrir `examples/index.html` (`?size=22` para ~500 m²,
`?density=4000`). En la consola: `pasto`, `piezas`, `bench(frames)`, `vista('baja' | 'arriba' | 'lejos')`.

MIT.
