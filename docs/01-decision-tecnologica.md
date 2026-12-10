# AFTERMAP — Decisión tecnológica

> **Nota (diciembre de 2026):** AFTERMAP pasó de juego de supervivencia a tycoon de
> gestión municipal ([04-diseno-tycoon.md](04-diseno-tycoon.md)). Se retiraron la física
> (Rapier), el controlador de personaje y la costura de red (`src/net/`). Lo que este
> documento dice de ellos es historia: se conserva por el razonamiento, no describe el
> código actual.

> Documento de decisión. Resume las alternativas evaluadas, la combinación elegida,
> el porqué y las limitaciones que asumimos conscientemente.

## 0. Restricciones de partida

- Ejecución en navegador, sin instalación de cliente.
- Escenarios geográficos grandes construidos a partir de geometrías reales.
- Cámara isométrica, movimiento y colisiones.
- Carga progresiva del mundo.
- Multijugador persistente **posterior**, no ahora.
- Código de aplicación en **TypeScript estricto**, ejecutado sin paso de compilación propio.
- Licencias compatibles con un videojuego comercial.
- Mínimo número de dependencias.

## 1. Separación de capas

La decisión más importante no es "qué motor", sino **mantener cinco capas separadas**:

| Capa | Responsabilidad | Tecnología elegida |
|---|---|---|
| 1. Render | Dibujar el mundo | **Three.js** |
| 2. Geografía | Convertir cartografía en geometría de juego | **Pipeline propio en Node** (offline) |
| 3. Simulación | Movimiento, colisiones, reglas | **Rapier** (WASM) + bucle de paso fijo propio |
| 4. Servidor | Persistencia y autoridad | **Nada todavía**; interfaz preparada (Node + Colyseus) |
| 5. Interfaz | HUD, menús, minimapa | **DOM + CSS**, sin framework |

La cartografía **no** es el motor gráfico. Ningún dato geográfico llega vivo al runtime:
el pipeline produce ficheros de chunk con polígonos ya proyectados a metros, y el juego
solo sabe de mallas, colisionadores y materiales.

## 2. Motor de render: Three.js

Evaluados: Three.js, Babylon.js, PlayCanvas, y motores de mapas (MapLibre / deck.gl / Cesium).

**Three.js (elegido)**

- Licencia MIT, sin servicios asociados ni telemetría.
- Es una librería de render, no un framework de juego: podemos imponer **nuestra**
  estrategia de streaming (chunks, workers, fusión de geometría, instanciado) en vez de
  pelearnos con la del motor. En un mundo generado proceduralmente desde GIS, el control
  del número de draw calls es el factor número uno de rendimiento.
- Ecosistema mayor para geometría procedural: `ExtrudeGeometry`, `BufferGeometryUtils`,
  `InstancedMesh` / `BatchedMesh`, meshopt, y soporte WebGPU en progreso detrás de la misma API.
- API pequeña y estable, con tipos oficiales (`@types/three`).

**Babylon.js (descartado, segundo clasificado)**

- Técnicamente muy sólido: Havok integrado, inspector, scene optimizer, WebGPU maduro.
- Descartado por dos razones: (a) es un framework "todo incluido" cuyo peso y abstracciones
  no necesitamos cuando casi toda la geometría es nuestra y generada en caliente; (b) su
  integración cómoda de física (Havok) nos ataría a un binario cerrado (ver sección 4).
- Si el proyecto virase a necesitar editor, GUI 3D y física avanzada "de fábrica", sería la
  alternativa a reconsiderar.

**PlayCanvas (descartado)**

- Motor bueno, pero su propuesta de valor es el **editor cloud** y su flujo de trabajo de
  assets. AFTERMAP genera la práctica totalidad de su contenido por código desde datos
  geográficos: el editor no aporta y sí ata el proyecto a un ecosistema.

**MapLibre GL / deck.gl / Cesium (descartados por diseño)**

- Son motores de **mapas**, no de juego: su bucle, su cámara y su presupuesto de GPU están al
  servicio de visualizar teselas, no de simular un personaje con colisiones. Usarlos
  convertiría la cartografía en el motor gráfico, justo lo que queremos evitar.
- Siguen siendo útiles como **herramienta de inspección** fuera del juego.

## 3. Geografía: pipeline propio offline, cero dependencias

Evaluados: GeoJSON, Turf.js, GDAL/OGR, PostGIS, osmtogeojson, tippecanoe.

**Elegido:** formato de intercambio **GeoJSON** (WGS84) + un **pipeline en Node** que:

1. obtiene datos (Overpass API, fichero `.osm.json` / GeoJSON local, o generador sintético),
2. normaliza a entidades propias (edificios, viales, áreas),
3. **proyecta** a un plano local en metros (ENU equirectangular anclado a un origen),
4. **trocea** en chunks de 256 m y escribe un `manifest.json` más un fichero binario por
   chunk (o JSON con `--format json`, para depurar).

Por qué así:

- **Turf.js descartado por ahora**: solo necesitábamos proyección, centroides, área y
  troceado; son unas 150 líneas propias frente a una dependencia grande. Turf entrará el día
  que necesitemos buffers, offsets de polígono o booleanas serias (aceras, parcelas).
- **GDAL/OGR descartado por ahora**: es la herramienta correcta para formatos pesados
  (Shapefile, GeoPackage, GeoTIFF, `.osm.pbf`) y para el DEM del terreno. Es una dependencia
  nativa que no queremos imponer a cada desarrollador para arrancar el juego. No hizo falta
  para el relieve: las teselas Terrarium son PNG y se leen con un decodificador propio; el
  `.osm.pbf` también tiene lector propio. Entraría con datos catastrales o un MDT oficial.
- **PostGIS descartado por ahora**: no hay servidor. Su sitio está en la fase 4, como almacén
  autoritativo del mundo y de los datos persistentes del multijugador, y como generador de
  chunks bajo demanda en vez de ficheros estáticos.
- El pipeline es **offline**: el coste de parsear cartografía no lo paga nunca el navegador.

Fuente de datos de referencia: **OpenStreetMap** (ODbL). Importante para el uso comercial:
la ODbL afecta a la *base de datos derivada*, no obliga a liberar el código del juego, pero
exige atribución y compartir las mejoras de los datos. El pipeline está preparado para
sustituir la fuente (catastro, datos propios) sin tocar el juego.

## 4. Física: Rapier

Evaluados: Rapier, Havok (WASM), Jolt (WASM), Cannon-es, colisiones propias 2.5D.

**Rapier (elegido)**

- Licencia **Apache-2.0**: compatible con producto comercial, sin binario cerrado.
- Es el mismo motor en Rust: podemos ejecutarlo en el **servidor Node** cuando llegue el
  multijugador y tener simulación autoritativa con el mismo código y el mismo resultado.
  Esto es decisivo y es la razón principal de la elección.
- Determinismo entre plataformas (misma versión), controlador de personaje cinemático
  incluido, y colisionadores trimesh estáticos que encajan con nuestro troceado por chunks.

**Havok (descartado)**: más rápido en escenas grandes, pero es un binario propietario
distribuido gratuitamente a través de Babylon; no es código abierto y no lo queremos en el
núcleo de un producto comercial a largo plazo. **Jolt**: excelente, pero su binding web es
menos maduro y su fuerte (ragdolls, vehículos, mundos grandes de escritorio) no es nuestro
cuello de botella. **Cannon-es**: JS puro, más lento y sin mantenimiento comparable.
**Colisiones propias 2.5D**: lo más rápido posible para la v1, pero cierra la puerta a
vehículos, proyectiles y destrucción; preferimos pagar el WASM (~1,2 MB comprimido) una
sola vez.

Decisión complementaria: los **colisionadores solo existen cerca del jugador** (radio de 1
chunk). La física no escala con el tamaño del mundo, escala con el radio activo.

## 5. Web y build: Vite + TypeScript

- **Vite**: servidor de desarrollo con HMR instantáneo, build con Rollup, soporte nativo de
  **Web Workers** (`new Worker(new URL(...), { type: 'module' })`) y de WASM. Licencia MIT.
- **TypeScript en modo estricto.** El proyecto empezó en JavaScript con JSDoc por una
  supuesta restricción que el propietario nunca había puesto; se migró al pasar de 7.000
  líneas, con estructuras de datos (chunks, manifiesto, buffers del worker, tablas de
  región) que cruzan del pipeline al worker y al juego. En la migración los tipos ya
  cazaron un fallo real (la fuente `file` del pipeline devolvía datos con otra forma).
  `tsc` solo comprueba: Vite borra los tipos al servir y empaquetar, y Node ejecuta el
  pipeline con su soporte nativo de TypeScript, así que no hay JavaScript generado que
  mantener ni mapas de código que se desincronicen. A cambio, solo sintaxis borrable
  (nada de `enum` ni `namespace`) e importaciones con extensión `.ts`.
- Sin framework de UI: el HUD son unos pocos nodos del DOM y un canvas 2D para el minimapa.
  React o Vue añadirían peso y un segundo bucle de actualización compitiendo con el del juego.

## 6. Multijugador (preparado, no implementado)

Plan: **Node + Colyseus (MIT) + PostgreSQL/PostGIS**.

- Colyseus frente a WebSockets a pelo: aporta salas, sincronización de estado con esquema
  binario e interpolación, que es exactamente lo que habría que reescribir a mano.
- Lo que ya está preparado en el código:
  - **paso fijo a 60 Hz** con acumulador e interpolación en el render (`src/engine/loop.ts`),
  - entrada convertida en **comandos numerados** (`src/net/transport.ts`),
  - una **interfaz de transporte** con implementación local (bucle cerrado) que mañana se
    sustituye por la de Colyseus sin tocar la lógica del juego,
  - la simulación del jugador no lee del DOM ni de Three.js: solo estado y comandos.

## 7. Limitaciones asumidas

1. **Proyección plana local.** El mundo es un plano ENU anclado a un origen; el error es
   submétrico hasta unas decenas de km y crece con la distancia. Para un mundo continental
   habría que trabajar por regiones con origen propio, o pasar a coordenadas dobles con
   rebasing del origen.
2. **Relieve de ~30 m.** La elevación viene de Terrarium (fuentes de 25-30 m) en una
   rejilla de 32 m por chunk: valles y montañas sí, taludes y escalones no. Sin pendiente
   máxima para andar, y los puentes siguen el terreno. Un MDT oficial de 5 m (IGN) daría
   más detalle a cambio de más datos y de descargarlo a mano.
3. **Multipolígonos.** Los edificios conservan sus patios (anillos interiores); las áreas
   (agua, parques) se quedan con el anillo exterior.
4. **Alturas estimadas.** Donde OSM no da `height` ni `building:levels` se aplica una altura
   por tipología: el skyline es plausible, no exacto.
5. **Chunks binarios sin compresión propia.** El formato (`src/shared/chunk-codec.ts`)
   usa centímetros enteros relativos al chunk y *varints*, y deja la compresión general al
   servidor HTTP (gzip/brotli). Lo que queda de peso es sobre todo la tabla de cadenas.
6. **Rapier es el mayor coste de descarga.** Usamos la build para *bundlers*
   (`@dimforge/rapier3d`) con `vite-plugin-wasm`: 293 kB de JS (52 kB comprimidos) más un
   `.wasm` de 3,1 MB (1,18 MB comprimido), frente a los 4,3 MB (1,65 MB comprimidos) de la
   build `-compat`, que lo lleva en base64 dentro del JS. Además el navegador compila el
   WASM mientras lo descarga, en vez de decodificar y compilar una cadena de 4 MB, y lo
   puede cachear aparte del código del juego. Va en su propio chunk por importación
   dinámica, así que no bloquea la primera pintura. La build `-compat` sigue como
   dependencia de desarrollo para ejecutar la física en Node, que no carga la otra.
7. **WebGL2.** Sin fallback a WebGL1 (irrelevante a estas alturas) y sin WebGPU todavía;
   Three.js permitirá migrar el renderer sin reescribir la escena.
8. **LOD por zoom, no por distancia.** Con cámara ortográfica nada encoge al alejarse:
   lo lejano simplemente queda fuera de pantalla. Por eso los edificios van en teselas de
   64 m (el descarte por cámara y por sombra trabaja por malla) y la versión simplificada
   se elige por el zoom de la cámara, no por la distancia al jugador.
9. **Sin autoridad de servidor.** El cliente es autoritativo: aceptable en un prototipo
   monojugador, inaceptable el día que haya progresión persistente.
