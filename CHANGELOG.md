# Cambios

## 0.1.0 — 2026-12-11

- Núcleo (`src/`, puro): forma desde polígono con agujeros, triángulos XZ o 3D (altura
  baricéntrica, densidad por m² real en pendiente) o máscara/zona con caja (cacheada en grilla);
  siembra estratificada con jitter, matas, manchas de alto y parches secos por ruido, semilla,
  tope de briznas (baja la densidad pareja), celdas mezcladas para LOD. Pruebas con `node --test`.
- Adaptador three (`threejs-grass-engine/three`): `createGrass` con InstancedMesh por celda, LOD
  de 3 niveles + culling por celda, sombras solo cerca, MeshStandardMaterial doble cara con
  viento (ráfagas con ruido, dirección) y aplastado por onBeforeCompile (también en las sombras);
  `footprint`, `meshesByMaterial` (todas las piezas de un material), altura por rayo hacia abajo.
- Ejemplo: jardín de 10 × 10 m (o 22 × 22) con sendero, piezas con el mismo material (una en
  pendiente), sliders, viento, sol con sombras, contador y `bench()`.
