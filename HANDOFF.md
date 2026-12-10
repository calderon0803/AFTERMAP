# AFTERMAP — Documento de continuación

> Para quien retome el proyecto (persona o asistente) sin haber visto las sesiones
> anteriores. Explica qué hay, por qué está así, dónde están las trampas y qué sigue.

---

## 1. Qué es

**Tycoon de gestión municipal** en 3D que se ejecuta **en el navegador, sin
instalación**. El jugador es el alcalde o la alcaldesa de un municipio real de Cantabria,
con sus edificios, calles y relieve reales, visto con cámara isométrica.

Hasta diciembre de 2026 AFTERMAP fue un juego de supervivencia (infectados, saqueo,
refugio) sobre el mismo mundo. Se cambió de orientación por completo: todo lo de
supervivencia, la física (Rapier) y la costura de multijugador se **eliminaron**; siguen en
el historial de git (último commit de supervivencia: `35adc32`). El diseño del tycoon, sus
decisiones y sus fases están en **[docs/04-diseno-tycoon.md](docs/04-diseno-tycoon.md)**.

Estado: **fases 1 y 2 de 5 hechas**. Fase 1 (base): eliges municipio y te pones nombre,
la cámara libre recorre tu término municipal (lo de fuera se ve apagado), cada edificio
tiene ficha con sus vecinos, el tiempo corre con pausa y velocidades y la partida se
guarda. Fase 2 (economía): cuentas mensuales, impuestos, calidad de los servicios
obligatorios, deuda, cierre de año e intervención por quiebra. Todavía no hay
construcción ni elecciones.

## 2. Arrancar

```bash
npm install
npm run world:cantabria   # el mundo del juego: toda Cantabria (la 1.ª vez descarga OSM, 36 MB, y Catastro, ~75 MB; luego ~35 s)
npm run dev               # http://localhost:5173
```

Hace falta **Node 22.6 o superior**: el pipeline es TypeScript y Node lo ejecuta directamente.
`npm run world:demo` genera en su lugar la ciudad sintética, sin red y en un segundo (se
gobierna como un único municipio, «mundo»).
`public/world/` **no está versionado**: es salida del pipeline y se regenera. Si falta,
la pantalla de carga lo dice con el comando exacto. **Tras cambiar el pipeline hay que
regenerarlo**: el juego lee los censos de `public/world/municipalities/`.

Controles: `F1` abre la hoja de controles (se abre sola en la primera partida y para el
tiempo). Resumen: `WASD`/flechas o arrastrar desplazan el mapa, `Shift` más rápido, rueda
zoom, `Q`/`E` girar, **clic izquierdo** ficha de un edificio, clic en el minimapa para ir
a un sitio, `Espacio` pausa, `1`-`3` velocidad, `P` presupuesto, `I` impuestos, `O`
servicios, `U` deuda, `Esc` cerrar, `F3` datos técnicos, `F4` sombras.

**HUD** (`index.html`, `src/ui/hud.ts`, `src/ui/styles.css`), pensado para el jugador:
arriba a la izquierda la barra del municipio (nombre, alcalde o alcaldesa, fecha con los
botones de velocidad, habitantes, edificios y la caja con el resultado del último mes,
que abre el presupuesto); abajo a la izquierda la barra de gobierno (presupuesto,
impuestos, servicios, deuda); arriba a la derecha el minimapa del término
con su leyenda y la atribución; a la izquierda la ficha del edificio pulsado; en el centro
el registro de avisos. Lo técnico no se ve hasta `F3`.
**Iconos**: de [game-icons.net](https://game-icons.net) (CC BY 3.0, hay que citarlos: van
en la hoja `F1` y en el README). El paquete `@iconify-json/game-icons` trae más de 4.000;
`npm run icons` (`tools/build-icons.ts`) copia solo los que usa el HUD a
`src/ui/game-icons.ts` (~25 KB). Para añadir uno, se elige en game-icons.net, se añade a
`PICKS` y se vuelve a ejecutar. En el HTML se piden con `<i data-icon="nombre">`.

**Necesita aceleración por hardware en el navegador.** Sin ella, WebGL se dibuja con el
procesador (SwiftShader, WARP) y el juego cae por debajo de 30 fps hasta en una RTX 3070
que con aceleración pasa de 120. El juego lo detecta al arrancar (`detectGpu` en
`src/engine/renderer.ts`): la fila **GPU** del panel `F3` dice «sin aceleración» en rojo,
avisa en el registro y aplica `RENDER.SOFTWARE` (resolución 0,75, sin MSAA ni sombras). Si
alguien dice que va lento, mira esa fila antes que el código.

## 3. Decisiones ya tomadas (no las revisites sin motivo)

Las técnicas están razonadas en [docs/01-decision-tecnologica.md](docs/01-decision-tecnologica.md)
(escrito para el juego de acción: lo de física y servidor ya no aplica); las de juego, en
[docs/04-diseno-tycoon.md](docs/04-diseno-tycoon.md). En una línea cada una:

| Capa | Elección | Razón corta |
|---|---|---|
| Render | **Three.js** | Librería, no framework: el streaming y los draw calls son nuestros |
| Geografía | **Pipeline propio en Node**, cero dependencias | Proyectar, trocear, recortar, leer PBF y teselas de elevación es código propio |
| Física | **Ninguna** | Una cámara libre y edificios colocados con `heightAt()` no la necesitan |
| Lenguaje | **TypeScript estricto** (sin emitir) | Tipos compartidos entre pipeline, worker y juego; Vite y Node solo borran los tipos |
| Build | **Vite** | Workers nativos, HMR instantáneo |
| UI | **DOM + CSS** sin framework | Son unas decenas de nodos; un framework competiría con el bucle |
| Servidor | **Ninguno** | Un jugador; la partida va en `localStorage` |
| Simulación | **Sobre el censo**, no sobre los chunks | Lo que pasa en el municipio no puede depender de lo que la cámara tenga cargado |

La regla que lo sostiene todo: **la cartografía no es el motor gráfico**. El pipeline
produce chunks con polígonos ya proyectados a metros y un censo por municipio; el juego
solo ve mallas y tablas. No metas datos geográficos vivos en el runtime.

## 4. Mapa del código

```
config/cantabria.config.json  el mundo del juego: extracto de Geofabrik y frontera de Cantabria
config/world.config.json   Torrelavega: ciudad sintética y fuentes Overpass / fichero
tools/                     pipeline (Node, offline): Geofabrik/PBF | Overpass | fichero | sintética
  lib/census.ts            censo de edificios y población por municipio
  lib/catastro.ts          edificios del Catastro (INSPIRE): descarga, ZIP, GML, UTM
  balance-economy.ts       npm run balance: juega los 102 municipios para equilibrar la economía
data/raw/                  descargas (extracto .osm.pbf, Catastro, JSON de Overpass), sin versionar
public/world/              salida: manifest.json + regions/<rx>_<rz>.pack
                           + municipalities/<INE>.json (término y censo)   (generado)
src/
  config/game.config.ts    TODAS las constantes de ajuste (streaming, cámara, tiempo, término…)
  shared/                  proyección, chunks, formato de chunk y de región, índice de
                           polígono, tipos (lo usan pipeline y cliente)
  engine/                  renderer, cámara isométrica libre, bucle de paso fijo, entrada
  world/                   streaming de chunks, worker de geometría, materiales con el
                           término, máscara del término (territory-mask.ts), paleta,
                           mapa de ocupación (occupancy.ts), equipamientos en 3D
                           (facility-meshes.ts), capa de cobertura (coverage-layer.ts)
  game/                    ensamblado (game.ts), municipio y censo, calendario, guardado,
                           economía (economy.ts: funciones puras + createTreasury),
                           obras (facilities.ts), cobertura (coverage.ts), colocación
                           (placement.ts)
  ui/                      HUD, ventana de hacienda (budget.ts), construir y obras
                           (works.ts), minimapa del término,
                           mapa de inicio (start-map.ts), formatos (format.ts), estilos
docs/                      decisión tecnológica, arquitectura, pipeline, diseño del tycoon
```

Lectura recomendada en este orden: [docs/04-diseno-tycoon.md](docs/04-diseno-tycoon.md) →
`src/game/game.ts` (orden de un frame) → `src/game/economy.ts` → `src/game/municipality.ts` →
`src/world/chunk-manager.ts` (streaming).

## 5. Trampas que ya costaron caras

Están documentadas donde corresponde, pero conviene conocerlas antes de tocar nada:

1. **Cámara de sombras.** Three solo reconstruye el frustum de sombras si llamas a
   `shadow.camera.updateProjectionMatrix()` después de cambiar `left/right/top/bottom`.
   Sin eso las sombras existen pero cubren 10 m.
2. **Ángulo del sol.** Con el sol alto las sombras caen detrás de los edificios, donde
   una cámara isométrica no las ve nunca. Por eso el sol está a ~27°.
3. **Relación de aspecto NaN.** Un `resize` con altura 0 (panel oculto) producía
   `camera.left = NaN` y **toda la vista en blanco**, sin ningún error en consola.
   Hay guardas en `iso-camera.ts` y `renderer.ts`; si alguna vez ves la pantalla lisa,
   mira ahí primero.
4. **Overpass.** Desde la red donde empezó el proyecto, `overpass-api.de` devolvía 406
   por un proxy; por eso existe el generador de ciudad sintética. Desde otra red
   `npm run world:osm` funciona (Torrelavega: ~8 MB, ~40 s, 4476 edificios), pero la
   instancia pública a veces responde 502/503/429: el cliente reintenta solo. Para iterar
   sobre el conversor, descarga una vez a `data/raw/` y usa `world:file`.
   Lo que los datos reales obligaron a resolver (en `tools/lib/osm-to-features.ts`):
   contornos de multipolígono partidos en varias vías (se cosen), patios (anillos
   interiores, ahora huecos con muros), túneles y edificios subterráneos (fuera),
   marquesinas y tejadillos `building=roof|carport` (fuera: saldrían como bloques
   macizos), plazas `highway=* area=yes` (área pavimentada, no calle), carriles bici y
   caminos, y casetas, garajes y cuadras (una planta salvo etiqueta).
5. **`building:part` del catastro.** En España la importación del catastro mapea cada
   bloque de plantas de un edificio como `building:part` encima de su contorno. Overpass
   nunca los devolvía (la consulta pide `building`), pero el extracto PBF sí, y dibujarlos
   duplicaba triángulos con parpadeo entre superficies. `isWantedWay` los deja fuera.
6. **La cámara y el relieve.** La cámara mira a un punto **sobre el suelo**
   (`camera.setGroundHeight` con `heightAt()` en cada frame) y está a 1.500 m de él
   (`CAMERA.DISTANCE`). Con el punto a nivel del mar, en un municipio de montaña la cámara
   quedaría por debajo del terreno y el plano cercano se comería la vista; y con los
   400 m del juego de acción, cualquier ladera más alta que la cámara junto al foco
   quedaría cortada. Comprobado en Reinosa (850 m) con el zoom máximo. La niebla y la
   caja de sombras se ajustan al zoom (`fitView` en `renderer.ts`): la niebla empieza más
   allá del borde superior de la vista, que con la cámara alejada queda cientos de metros
   más hondo que el foco.
7. **El término en los materiales.** El atenuado de fuera del municipio se inyecta en los
   tres `MeshLambertMaterial` del mundo con `onBeforeCompile` (`src/world/materials.ts`),
   con uniformes **compartidos** entre los tres. Si clonas un material, el clon **no**
   hereda `onBeforeCompile`: vuelve a pasarlo por `withTerritory`. La máscara es una
   textura con `flipY` desactivado (fila 0 = `minZ`); la línea del borde sale de
   `fwidth()` sobre el escalón suave del filtrado lineal, por eso tiene el mismo grosor
   en pantalla con cualquier zoom.
8. **Vite recarga la página** la primera vez que optimiza una dependencia nueva (por
   ejemplo, tras `npm install`): si al probar vuelves de golpe a la pantalla de inicio,
   mira el registro del servidor antes de buscar un fallo.

## 6. Cómo verificar cambios

El proyecto se presta a comprobarlo todo en ejecución, y conviene hacerlo:

- `npm run typecheck` (TypeScript estricto, ~2 s) es lo primero: caza errores de tipos e
  importaciones en todo el proyecto. `npm run build` lo incluye.
- El juego expone `window.aftermap.debug` con `{ scene, renderer, camera, chunkManager,
  calendar, municipality, treasury, manifest }`. Desde la consola se puede mover la cámara
  (`camera.lookAt(x, z)`, `camera.setZoom(560)`), consultar el censo
  (`municipality.building('w579799658')`) o las cuentas (`treasury.state()`,
  `treasury.forecast()`).
- **`npm run balance`** (`tools/balance-economy.ts`) juega los 102 municipios cuatro años y
  medio con una política fija (`--policy default|cheap|max|lux|cut`, `--min 5000`) usando
  el mismo `src/game/economy.ts` que el juego. Tras tocar `ECONOMY` en la configuración,
  pásalo: con `default` no debe quebrar ninguno.
- **Para probar el cierre de año sin esperar**: en la pantalla de inicio (con el juego
  aún sin cargar, así que nada lo sobrescribe) edita la partida en `localStorage`
  (`days` a 200,5 es el 30 de diciembre de 2027; `economy.cash` y `economy.redYears`
  fuerzan la quiebra) y pulsa Continuar.
- **La partida se guarda sola**, también al recargar. Para probar desde cero usa
  `window.aftermap.resetSave()`: borrar `localStorage` a mano no basta, porque el guardado
  de `pagehide` lo vuelve a escribir al recargar. `window.aftermap.save()` fuerza un guardado.
- Para probar el pipeline sin pisar el mundo de Cantabria, escribe a otra carpeta:
  `node --experimental-strip-types tools/build-world.ts --source demo --out <carpeta>`.
- **Para medir rendimiento**, envuelve los métodos de los objetos de `debug` con
  `performance.now()` (se llaman por propiedad, así que se pueden sustituir en caliente).
  El panel de navegador oculto de las herramientas limita los fps y hace poco fiables los
  tiempos de GPU: compara costes de CPU por llamada, no fps.

## 7. Qué hay implementado, con detalle

**Mundo: Cantabria entera.** `npm run world:cantabria` descarga el extracto regional de
Geofabrik (`data/raw/cantabria-latest.osm.pbf`, 36 MB) y lo lee con un lector PBF propio
sin dependencias (`tools/lib/pbf-reader.ts`, tres pasadas para no tener en memoria los
nodos que nadie usa: 4,4 millones leídos en ~3 s; de los nodos sueltos solo guarda los
que pide `keepNode`, como un parque infantil mapeado como punto). Los **edificios vienen del Catastro**
(ver abajo), más los que solo tiene OSM. Resultado: **181.396 edificios, 82.764 chunks en
393 regiones, 40 MB**, en ~45 s (la primera vez, más la descarga del Catastro: 103 ZIP, ~75 MB, unos minutos) y
menos de 1 GB de memoria. Pipeline en
`tools/`: obtiene datos (Geofabrik/PBF, Overpass, fichero o generador),
normaliza a edificios/viales/áreas, proyecta a plano local en metros, trocea en chunks
de 256 m. Las **vías del tren** (`railway` = rail, narrow_gauge, light_rail, tram,
preserved, disused; sin túneles) son viales de tipo `rail`, de 4 m de balasto por vía:
se dibujan con sus dos carriles y la colocación de obras las respeta. Los viales se densifican y se cortan por chunk; las áreas se recortan contra
los límites del chunk (Sutherland-Hodgman) para que el río no desaparezca al descargarse
un chunk. El generador sintético admite **costa** o **río** (`config/world.config.json`);
Torrelavega usa río, con las calles paralelas al cauce suprimidas y las perpendiculares
cruzándolo como puentes.


**Relieve** (`tools/lib/elevation.ts`, `src/world/terrain.ts`, `config.elevation`). La
elevación sale de las teselas Terrarium (AWS Open Data, sin clave; en España, fuentes de
25-30 m), al zoom 12 (~28 m por píxel): 273 teselas para Cantabria, 30 MB, descargadas una
vez a `data/raw/terrarium/`. Cada chunk lleva una rejilla de **9×9 alturas** (cada 32 m,
en decímetros, compartidas en los bordes con sus vecinos): 9 MB más para toda la región.
Máximo: 2.581 m en los Picos. Junto a la costa el dato baja al fondo del mar, así que la
tierra se recorta a 0 m.
Todo usa **la misma triangulación** (cada celda partida por la misma diagonal): la malla
del suelo, `heightAt()` y el **drapeado**, que recorta cada triángulo de una calle, un
área o la costa contra los triángulos del terreno y lo apoya en su plano, así que nada
flota ni se hunde entre muestras. Los edificios se extruyen desde medio metro bajo el
punto más bajo de su huella hasta su altura sobre el más alto. Limitaciones asumidas: los
puentes siguen el terreno del valle y la rejilla de 32 m suaviza acantilados.

**Frontera** (`tools/lib/boundary.ts`, `config.boundary`). La de Cantabria sale de su
relación administrativa en el propio extracto (349013: la costa, los islotes y el enclave
de Villaverde). Solo existe lo que queda dentro: edificios por centroide, calles tramo a
tramo; toda celda de tierra es un chunk, aunque esté vacía, y en las que cruza la frontera
el suelo se recorta a la forma de la tierra (áreas `land`), así que la costa es costa y no
una escalera de cuadrados. Fuera se ve un plano de mar oscuro que sigue a la cámara. El
índice de polígono por bandas (`src/shared/polygon-index.ts`) responde «¿dentro?» en
microsegundos con un contorno de miles de vértices.

**Formato en disco: paquetes de región** (`src/shared/region-pack.ts`). 82.763 ficheros
sueltos serían inmanejables, así que los chunks van en paquetes de 16×16 (4 km), con una
tabla al principio y cada chunk comprimido en gzip (los servidores estáticos rara vez
comprimen binarios; el navegador descomprime gzip de forma nativa). El juego lee la tabla
con una petición HTTP Range de 2 KB y luego pide solo los bytes de cada chunk. El
manifiesto ya no lista chunks: solo las regiones y la frontera (123 KB).

**Formato de chunk** (`src/shared/chunk-codec.ts`). Binario, compartido por el pipeline
(codifica en Node) y el worker (decodifica). Coordenadas en **centímetros enteros
relativos a la esquina del chunk**, como diferencias entre vértices consecutivos en
*varint* zigzag; cadenas (ids, tipos, nombres) en una tabla sin repetir. Es **sin
pérdida**: decodificado es idéntico al JSON, porque el pipeline ya redondea al centímetro.
Torrelavega: 0,75 MB frente a 2,0 MB en JSON (0,45 frente a 0,62 MB con gzip).
`--format json` sigue disponible para depurar el pipeline; el manifiesto dice qué formato
tiene el mundo. Cambiar el formato exige subir `CHUNK_FORMAT_VERSION`, y el
juego pide entonces regenerar el mundo.

**Streaming** (`src/world/chunk-manager.ts`, `chunk-worker.ts`). Dos radios: dibujo 3
chunks y memoria 5, alrededor del punto al que mira la cámara. El **worker hace todo el
camino** de un chunk: petición Range, gzip, decodificación y geometría; el hilo principal
solo sube buffers terminados. La cola va por cercanía y, a igual distancia, primero lo que
queda **por delante** del desplazamiento de la cámara; los vecinos contiguos de una fila
viajan en **una sola petición** (hasta 6); lo que la cámara deja atrás sale de la cola y su
petición se **cancela**; la subida a GPU tiene presupuesto de 3 ms por frame. Con el zoom
máximo (`CAMERA.MAX_VIEW_SIZE`, 560 m de alto de vista) la esquina más lejana de la
pantalla queda a ~700 m del centro: dentro del radio de dibujo (≥ 768 m). Si subes el zoom
máximo, sube también `LOAD_RADIUS`. Viales y áreas: una malla por chunk. Edificios: por
**teselas de 64 m**, con el color en los vértices.

**Teselas y LOD de edificios** (`BUILDING_LOD`). El descarte por cámara funciona por
malla, y un chunk de 256 m es mucho más grande que lo que ve la cámara isométrica o la
caja de sombras: con una malla por chunk se dibujaban enteros todos los que la vista
rozaba. Cada edificio va a la tesela que contiene el centro de su huella, y cada tesela
tiene **dos mallas**: la completa y otra con las huellas simplificadas a 1 m
(Douglas-Peucker, `src/world/ring-simplify.ts`), con el 48 % de los triángulos. Con cámara
ortográfica nada encoge con la distancia, así que el LOD lo decide el **zoom**: la
simplificada se dibuja desde 150 m de altura de vista (y vuelve la completa por debajo de
135). El clic siempre prueba la malla completa: los rayos ignoran la visibilidad y la
completa es la que tiene el mapa triángulo → edificio.

**Municipios y censo** (`findMunicipalities` en `tools/build-world.ts`,
`tools/lib/census.ts`, `src/game/municipality.ts`). El pipeline saca los municipios del
propio extracto: relaciones administrativas de nivel 8 **con código INE**
(`ine:municipio`; así queda fuera la Mancomunidad de Campoo-Cabuérniga, que también es
nivel 8), con el punto en su `admin_centre` (o `label`, o el centro de su término) y solo
si ese punto cae dentro de la frontera (el extracto trae también municipios vecinos de
Burgos o Palencia). Para cada uno escribe `public/world/municipalities/<INE>.json` con su
**término simplificado a 4 m** y su **censo**: cada edificio cuyo centro cae dentro (id de
OSM o referencia catastral, uso, huella, plantas, centro, nombre y, si OSM lo dice, el **servicio público** que
alberga: ayuntamiento, colegio, centro de salud, biblioteca, templo…; `facilityOf` en
`osm-to-features.ts`). Va por columnas para ocupar poco: 4,4 MB los 102, Santander
(17.475 edificios) 0,7 MB. La **población** es la etiqueta `population` de OSM (del INE);
si faltara, se estima por superficie de vivienda con la densidad de los municipios que la
tienen (hoy la tienen los 102). En el juego, la población se **reparte entre las viviendas
por superficie construida** (huella × plantas): un bloque de 10 plantas y 736 m² de huella
en Torrelavega sale con ~95 vecinos. Un mundo sin municipios (la ciudad sintética) se
gobierna como uno solo.

**Inicio** (`src/ui/start-map.ts`). Al abrir el juego, antes de cargar nada más que el
manifiesto, se muestra Cantabria en un canvas 2D con un punto por municipio a escala de su
población; los de más de 15.000 habitantes llevan nombre (sin solaparse), el resto lo
enseña al pasar el ratón, y hay un desplegable con los mismos para teclado y lectores de
pantalla. Solo se pueden gobernar los de **5.000 habitantes o más** (`MIN_START_POPULATION`):
22 de los 102 (abrirlo a todos está como pregunta abierta en el diseño). El jugador escribe
su **nombre** (obligatorio) y elige **alcalde o alcaldesa**. Con partida guardada, la
pantalla ofrece **Continuar**; empezar otra borra la partida y pide confirmarlo con un
segundo clic.

**Cámara libre** (`src/engine/iso-camera.ts`, `CAMERA`). Isométrica ortográfica como
antes, pero sin personaje: mira a un punto del suelo que se desplaza con `WASD`/flechas
(a velocidad proporcional al zoom, `Shift` más rápido) o arrastrando con cualquier botón
(`src/engine/input.ts`: una pulsación es clic hasta que el puntero se mueve 5 px). El
punto no sale de la caja del término más 150 m. Zoom de 30 a 560 m de alto de vista. La
caja de sombras crece con el zoom hasta 420 m de semilado.

**Término municipal en el mundo** (`src/world/territory-mask.ts`, `materials.ts`,
`TERRITORY`). El término se dibuja en un canvas (blanco dentro, negro fuera, hasta 2048 px
de lado y como mucho 2 m por píxel) que se usa como textura sobre el plano del suelo. Los
materiales de edificios, calles y suelo la leen por posición del mundo: fuera, el color se
apaga y se desatura; en el borde, una línea dorada (trampa nº 7). Cuesta una lectura de
textura por píxel y nada por chunk.

**Ficha de edificio** (`hud.showFeature`). Clic izquierdo sobre un edificio: nombre (si lo
tiene), servicio público o uso con su icono, plantas, huella, superficie construida y, en
las viviendas, sus vecinos y el IBI que pagan (los edificios públicos están exentos). Un
edificio fuera del término lo dice.

**Edificios del Catastro** (`tools/lib/catastro.ts`, bloque `catastro` de
`config/cantabria.config.json`). OSM no tiene todos los edificios: en Cartes había 40 para
5.866 habitantes, en Polanco 126 y en Piélagos 1.348 para 26.859 (comprobado contra el
extracto y contra Overpass: no los perdía el pipeline). El Catastro los tiene todos. Su
servicio INSPIRE de descarga publica un índice Atom por provincia
(`.../INSPIRE/buildings/39/ES.SDGC.bu.atom_39.xml`) con un ZIP por municipio, que el
pipeline guarda en `data/raw/catastro/39/` y no vuelve a bajar. Cada ZIP trae
`building.gml` (planta, uso, **viviendas**, **superficie construida oficial**, estado) y
`buildingpart.gml` (las piezas de cada edificio con sus **plantas sobre rasante**), en
ETRS89 / UTM 30N (EPSG:25830). Sin dependencias: lector de ZIP propio
(`tools/lib/zip-reader.ts`, `zlib.inflateRaw`), GML leído por búsqueda de etiquetas (Cartes:
992 edificios en ~60 ms) y UTM → latitud/longitud con la serie de Snyder
(`tools/lib/utm.ts`, centimétrica). Plantas de un edificio: la media de sus piezas
ponderada por superficie. Se descartan las ruinas y lo que no tiene nada sobre rasante
(sótanos, piscinas). Usos: residencial, agrario (`agricultural`, nuevo), industrial,
oficinas y comercio (`commercial`) y servicios públicos (`civic`). Los códigos de
municipio del Catastro **no** son los del INE (Santander es 39900), pero da igual: el censo
se hace por posición.

De OSM quedan los **nombres, los servicios públicos y los edificios que el Catastro no
tiene**. Cada edificio de OSM con nombre o servicio se los pasa al edificio del Catastro
que contiene más puntos de su planta (el centro y un punto cerca de cada esquina, para que
un colegio en U cuyo centro es el patio encuentre su edificio): 3.649 los pasan. Un
edificio de OSM sin edificio del Catastro debajo se dibuja con su forma de OSM: los 421
servicios públicos siempre (colegios, polideportivos e iglesias que el Catastro no
publica; una veintena pueden solaparse con un vecino) y **34.081 edificios más** si el
Catastro cubre menos del 15 % de su planta (rejilla de 6×6 puntos; por encima es el mismo
edificio dibujado unos metros desplazado). Son sobre todo las grandes fábricas, que el
Catastro trata como bienes de características especiales y no publica en sus datos
abiertos (Sniace y Solvay en Torrelavega), y naves, supermercados, cobertizos y obras
nuevas. No tienen viviendas oficiales, así que no se llevan vecinos; sí pagan IBI y, si
son industria o comercio, cuentan como suelo de empresas. El id de un edificio del Catastro es `c` + su
referencia catastral, y la ficha la enseña.

**Viviendas.** Con el Catastro, la población del INE se reparte por **viviendas
oficiales** (`dwellings` en el censo), no por superficie: un bloque de 40 pisos aloja 40
veces una casa. Los habitantes por vivienda salen entre 1,9 y 2,3 en los municipios
grandes. Ninguna vivienda aloja a más de 4 (`CENSUS.MAX_RESIDENTS_PER_DWELLING`); solo
San Roque de Riomiera se queda corto (57 viviendas para 332 vecinos: sus cabañas pasiegas
están como agrarias), y el juego lo avisa con `municipality.coverage()` por debajo del
90 %, al empezar y en el título de los habitantes. No se puede jugar allí: el juego solo
empieza en municipios de 5.000 habitantes o más.

Sin el Catastro (los mundos de Overpass o sintéticos), las viviendas son los edificios
`residential` y los que OSM deja sin uso (`building=yes`) con al menos 40 m² de huella,
salvo los que albergan un servicio público, y el reparto es por superficie con un tope de
un vecino por cada 30 m² (`CENSUS.MIN_FLOOR_PER_RESIDENT`).

**Economía** (`src/game/economy.ts`, `ECONOMY` en la configuración, `src/ui/budget.ts`).
Funciones puras sobre un estado serializable (`EconomyState`), sin DOM, para que
`npm run balance` las ejecute en Node; `createTreasury` lo envuelve para el juego y avisa
a la ventana de cada cambio. Todo son euros al año por habitante, del orden de los de un
ayuntamiento español real:
- **Ingresos.** IBI = tipo × valor catastral (35.000 € por habitante en vivienda más
  250 €/m² de comercio e industria); IVTM = 0,5 vehículos por habitante × 60 € ×
  coeficiente; IAE sobre la superficie de comercio e industria; tasas = un porcentaje del
  coste de recogida, tratamiento, agua y alcantarillado; participación del Estado por
  tramos de población; Fondo de Cooperación de Cantabria; y «otros» (plusvalías, ICIO,
  multas).
- **La superficie de negocio se acota** a entre 8 y 30 m² por habitante: OSM no tiene
  muchos comercios y archiva como industria los garajes y las cuadras.
- **«Otros ingresos» se calibra al empezar** para que el presupuesto heredado cierre con
  un 4 % de superávit (la ley exige presupuestos equilibrados). Sin eso, los municipios
  dispersos quebraban sin tocar nada. Se guarda por partida (`otherPerResident`).
- **Gastos**: los servicios de `ECONOMY.SERVICES`, por tramo de población, a un coste por
  habitante que depende de sus **palancas** (ver abajo). Los de red (calles, alumbrado, agua, basura,
  transporte) se encarecen en los municipios **dispersos**, según la densidad real
  (habitantes por km² del término) y no según los edificios de OSM, que no son fiables.
  La administración tiene además un coste fijo, que reparten los pueblos pequeños.
- **Deuda**: préstamos a 10 años al 3,5 % con cuota fija (sistema francés), hasta el 110 %
  de los ingresos corrientes. El ayuntamiento heredado debe el 30 % de un año y tiene en
  caja el 8 %. La caja negativa paga un 6 % de descubierto.
- **Calendario fiscal**: cada cambio de mes liquida una doceava parte del año más las
  cuotas; el 31 de diciembre se cierra el ejercicio (`closeYear`), entran en vigor los
  impuestos aprobados durante el año y se cuentan los años en rojo: dos seguidos y la
  partida termina (se borra el guardado).
- **Servicios con palancas** (`ECONOMY.SERVICES[].levers`, `ECONOMY.SERVICE_QUALITY`).
  Cada servicio tiene una o dos decisiones en unidades reales (días de recogida, agentes
  por 1.000 hab., horas de farolas, minutos entre autobuses...), con un valor de
  referencia `ref` que es el que hereda el municipio y por el que se paga `cost`. Cada
  palanca mueve en proporción su parte del coste (`share`; el resto es fijo) y su peso en
  la calidad (`weight`), con rendimientos decrecientes: calidad objetivo = 0,5 + 0,9 ×
  ln(palanca / referencia), entre 0 y 1. Las palancas `inverse` son mejores cuanto más
  bajas (minutos, horas de espera). Las de **inversión** (`investment`: farolas LED) se
  compran de una vez (€ por habitante y punto, como «Obras e inversiones») y abaratan el
  servicio (`saving` al 100 %): en Torrelavega pasar del 40 % al 100 % de LED cuesta
  2,2 M€ y ahorra 0,3 M€ al año.
- **Calidad con inercia**: cada mes la calidad real (`EconomyState.services[id].quality`)
  recorre un 12 % de lo que le falta hasta la objetiva si baja y un 7 % si sube. Bajar la
  recogida de 6 a 3 días ahorra un 35 % y lleva la calidad del 50 % al 25 % en un año;
  volver a 6 días solo la sube al 39 % en otro. Las **quejas** al mes son
  población / 1.000 × 2 × (1 − calidad)²; al bajar del 30 % (o volver a pasarlo) el juego
  lo avisa. Las partidas guardadas con niveles (0/1/2) se convierten en palancas al 75 %,
  100 % o 130 %.
- **Cartas de quejas** (`src/game/complaints.ts`, textos en `src/game/complaint-texts.ts`,
  ventana `src/ui/complaints.ts`, tecla `K`, `ECONOMY.LETTERS`). Una muestra legible del
  registro: cada mes llegan Σ quejas por 1.000 hab. × 0,5 cartas (≈ 5 con todo al 50 %,
  hasta 8). Cada carta va sobre un servicio elegido en proporción a (1 − calidad)⁶, para
  que el que falla llene el buzón, y sobre su palanca peor; los textos que citan el valor
  (`{v}`: «la basura solo pasa 2 días/semana») solo salen si la palanca está por debajo de
  la heredada. La firma un vecino de una vivienda elegida por sus habitantes, con el
  edificio con nombre más cercano (300 m) o la distancia y el rumbo desde el ayuntamiento.
  Con la calidad bajo el 30 % el tono es enfadado. Se guardan las 80 últimas
  (`SaveData.letters`, validadas al cargar); «Ver en el mapa» lleva la cámara y abre la
  ficha del edificio en cuanto su chunk está cargado.
- **Población**: cada mes cambia hasta un 0,3 % según el **atractivo** (−1 a +1): calidad
  real media de los servicios frente a lo que pagan los vecinos (IBI, vehículos y tasas; el IAE
  no). Al cruzar 5.000, 20.000 o 50.000 habitantes cambian los servicios obligatorios.
- Con los valores por defecto ningún municipio quiebra en cuatro años; con los impuestos
  al mínimo o todas las palancas un 30 % arriba (`--policy lux`), todos; con los impuestos al máximo, sobra dinero pero
  se pierde un 6 % de población (en la fase 4 la aprobación lo castigará más).

**Ventanas** (`src/ui/budget.ts`, `hud.showReport`, `hud.showFinal`). La hacienda, con
pestañas de resumen (previsión anual y lo que va de año), impuestos (deslizadores con lo
que recaudarían desde enero), servicios (tres niveles por servicio, con su coste) y deuda
(pedir o amortizar). Se reconstruye entera con cada cambio de la tesorería, nunca por
frame. El informe de cierre de año y la intervención paran el tiempo, como la hacienda y
la ayuda. Un cono dorado flota
sobre el edificio elegido; `Esc` o la × cierran.

**Calendario** (`src/game/calendar.ts`, `TIME`). Empieza el **12 de junio de 2027** (toma
de posesión tras las municipales de mayo). Avanza en días de juego a 1 día por segundo a
×1 (un mes en 30 s, una legislatura en 24 min), con ×2 y ×4. Las fechas se calculan en UTC.
Cada cambio de mes liquida las cuentas y cada cambio de año cierra el ejercicio. La hoja de
controles, la hacienda y el informe de fin de año paran el tiempo.

**Minimapa** (`src/ui/minimap.ts`). El término entero, con el norte arriba: su tierra,
cada edificio del censo como un cuadrado del tamaño de su huella y del color de su uso, el
límite en dorado y el trozo de suelo que ve la cámara (las cuatro esquinas de la pantalla
proyectadas al plano del suelo). El mapa se dibuja en un canvas aparte, de nuevo solo
cuando cambia la capa (con la de cobertura, las casas toman sus colores); cada redibujado
lo copia, pinta las obras (naranja) y traza la vista. Clic o arrastre sobre él llevan la cámara.

**Guardado** (`src/game/save.ts`). `localStorage`, una ranura por mundo
(`aftermap.save.v3.<nombre>.<fuente>`). Guarda el municipio (código INE), el alcalde o
alcaldesa, los días transcurridos, la velocidad, si estaba en pausa, la cámara, las obras
y la economía entera (`restoreEconomyState` la revisa campo a campo al cargarla), cada 10 s
de tiempo real, al ocultar la pestaña, al cerrarla y al cerrar cada año. Si el
almacenamiento falla (ventana privada, cuota), el juego sigue sin guardar. Las partidas
anteriores (v1 de supervivencia, v2 de la fase 1) se ignoran.
Cambiar el formato exige subir `SAVE.VERSION`.

**Construcción** (fase 3). Piezas, de abajo arriba:

- **Mapa de ocupación** (`src/world/occupancy.ts`). El worker de geometría rasteriza cada
  chunk en celdas de `PLACEMENT.CELL` (2 m): agua, edificios (dilatados una celda, para
  dejar un paso), calles (con su anchura) y vías del tren (código propio, `RAIL`, para que
  la colocación diga «Cruza la vía del tren»). Los contornos de edificio que se salen de su
  chunk viajan aparte (`overhangs`) y `chunkManager.occupancyAt` los prueba en los chunks
  vecinos. Devuelve `null` si el chunk aún no ha cargado.
- **Obras** (`src/game/facilities.ts`, `FACILITIES`). Estado puro: lista de obras con su
  tipo, centro, ángulo, meses hechos y dinero gastado. `advanceMonth` avanza todas, cobra
  la cuota del mes (coste / meses) y devuelve las que abren y lo que se ingresa por ventas
  (vivienda protegida, polígono). `committedOf` es lo que falta por pagar: el dinero libre
  para una obra nueva es la caja menos eso.
- **Colocación** (`src/game/placement.ts`). `checkPlacement` muestrea la huella girada
  celda a celda y devuelve el primer problema, por este orden: fuera del término, agua,
  edificios, calle, solape con otra obra (2 m de margen), terreno sin cargar, pendiente
  (`MAX_SLOPE` del lado mayor) y desnivel (`MAX_RISE`). `game.ts` añade la falta de
  dinero. El puntero se proyecta al suelo con un rayo contra un plano a la altura del
  terreno, refinado tres veces con `heightAt`; solo se vuelve a comprobar al moverse,
  girar o cada medio segundo.
- **Cobertura** (`src/game/coverage.ts`, `COVERAGE`). Sitios = servicios del censo (por su
  `facility` de OSM) + obras abiertas con categoría. `computeCoverage` da, por edificio del
  censo, un bit por categoría cubierta (fuerza bruta: en Torrelavega, 5.348 edificios × 85
  sitios en 0,6 ms; solo se recalcula cuando abre o se derriba algo), la parte de vecinos
  cubiertos por categoría y la satisfacción media (pesos de `COVERAGE.CATEGORIES`).
  `satisfactionStart` se fija al empezar la partida y se guarda.
- **Efectos en la economía** (`FacilityEffects`): mantenimiento (gasto `facilities`),
  suelo de empresas (más IAE e IBI), subida de satisfacción (× `ATTRACTIVENESS_WEIGHT` en
  el atractivo) y obras previstas en los 12 meses siguientes (para la previsión). Las
  cuotas de obra salen en el gasto `works` y las ventas en el ingreso `sales`. Una obra
  que abre cuenta en las cuentas desde el mes siguiente.
- **Mejoras de edificios** (`src/game/upgrades.ts`, `CONDITION` y `EXPANSIONS` en la
  configuración). El pipeline guarda el año de construcción (`buildings.years`: el
  `dateOfConstruction` del Catastro, o `start_date` de OSM; 0 si no se sabe; en Torrelavega
  lo tienen 5.296 de 7.695). La edad cuenta desde ese año o desde la última
  rehabilitación (`FacilitiesState.renovated`, índice del censo → año): bueno < 30 años,
  envejecido < 50, «necesita rehabilitación» desde 50 (la IEE). Tres obras, que se pagan
  como las demás y viven en `FacilitiesState.improvements`:
  - **Rehabilitar** un edificio municipal (`CONDITION.MUNICIPAL`; los colegios con nombre
    de instituto, «CIFP», «Escuela Oficial»... o «Colegio» sin «Público» no lo son):
    150 €/m² construido, 4 meses + 1 por 1.000 m² (máx. 12). Hecha, ahorra 8 €/m² al año
    de energía, que se resta de «Administración general» (`FacilityEffects.energySaving`).
    Un equipamiento municipal de 50 años o más llega al 80 % de su radio (`POOR_REACH`).
  - **Ayudas** a viviendas de 40 años o más: 4.000 € por vivienda (la parte municipal),
    12 meses, para un edificio o para todos los que cumplan en 200 m.
  - **Ampliar** un equipamiento municipal del censo o propio: radio × 1,4-1,5 y más
    mantenimiento. La ficha calcula a cuántos vecinos sin esa categoría cerca llegaría:
    en Torrelavega casi ninguno (ya está cubierta), en Cartes o Camargo cientos o miles.
  - **Estado de las viviendas**: la media por vecino de 1 − (edad − 30) / 50 (entre 0 y
    1). Lo que suba o baje respecto a la toma de posesión (`housingStart`) entra en la
    satisfacción con peso 0,5. Sin hacer nada, en Torrelavega baja del 55 % al 49 % en
    cuatro años (≈ −0,4 % de población al año al cabo de ellos).
  - Las partidas anteriores se adaptan al cargar: `satisfactionStart` se corrige con la
    diferencia que da el estado de los equipamientos (`conditionAware`) y `housingStart`
    se fija ese día, así que cargar no cambia nada.
  - Cada 1 de enero los edificios cumplen un año: se recalculan la cobertura y el estado,
    y el informe anual cuenta los edificios municipales que necesitan obras.
  - Capa «Estado de los edificios» (última de `L`): cuadrados del tamaño de cada huella
    sobre la textura de la capa, y el minimapa coloreado igual.
- **Ocio al aire libre** (`MunicipalityData.spots`, `SPOTS` y `PARK_SIZES` en la
  configuración). El pipeline lee de OSM `leisure` = playground, pitch, skatepark,
  fitness_station, track (atletismo) y park, en vías, relaciones y nodos sueltos
  (`leisureKindOf`), más los recintos de colegios (`amenity` = school, kindergarten,
  college sin `building`). `publicSpots` (`tools/lib/census.ts`) los pasa a metros y
  quita los privados (`access` = private, customers, members...), los que están dentro
  de un colegio, los de deportes que no son municipales (hípica, tiro, toros...) y las
  pistas solo de tenis o pádel sin `access=yes` (casi siempre de club o urbanización).
  Junta los de un tipo que están cerca (pistas a menos de 40 m, aparatos de un circuito
  a 80 m, un parque infantil mapeado dos veces). Cantabria: 3.370 leídos, 2.164
  públicos; Torrelavega tiene 48 parques, 43 pistas, 44 parques infantiles y 2
  skateparks.
  - Cubren su categoría (`spotCategory`) a su radio (`spotRadius`): 300 m un parque
    infantil o aparatos, 500 m una pista, 800 m un skatepark, 1,2 km una pista de
    atletismo, 400 m un parque (250 m uno de menos de 3.000 m², 700 m uno de más de
    5 ha). Con ellos, las zonas verdes de Torrelavega pasan de 0 al 87 % y su satisfacción
    de 0,71 a 0,82.
  - Iconos: `src/world/spot-markers.ts`, un sprite por sitio de 26 px en pantalla,
    ocultos con la vista más ancha de 1,6 km. Se pican antes que los edificios; la ficha
    es el mismo panel (`hud.showSpot`).
  - Mejora, una por sitio (`SPOTS.*.upgrade`): una `Improvement` de tipo `expand` con
    `spot`; al terminar su id entra en `expandedSpots` y el radio se multiplica por
    `reach`.
  - Las pistas y parques infantiles con contorno se dibujan como áreas `pitch` y
    `playground` y son `LEISURE` en el mapa de ocupación: las obras no pueden pisarlas.
  - Se construyen tres nuevos (`FACILITIES` con `spot`): parque infantil, pista
    polideportiva y skatepark, con el radio y la mejora de su tipo de sitio
    (`typeRadius`, `upgradeForType`).
  - Partidas anteriores: si no tienen `spotsAware`, al cargar `satisfactionStart` suma lo
    que los sitios añaden a la cobertura, así que cargar no cambia nada.
- **3D** (`src/world/facility-meshes.ts`). Cada obra es un grupo de cajas sobre una
  plataforma nivelada; se reconstruye solo cuando cambian sus meses. En obras, tierra o un
  bloque de hormigón que crece dentro de un andamio naranja. La silueta de colocación y
  su radio de cobertura se dibujan por encima de todo (`depthTest: false`).
- **Capa** (`src/world/coverage-layer.ts`). Un canvas de `LAYER_SIZE` sobre la caja del
  término, recortado a su tierra, que el shader de los materiales mezcla con el color
  (`uLayer`, `uLayerOn`). Todos los servicios: rampa rojo → verde por satisfacción; una
  categoría: cubierto o no. `L` recorre ninguna → todas → cada categoría.
- **Interfaz** (`src/ui/works.ts`). Ventana Construir (catálogo, pausa el juego), barra de
  colocación, ficha de obra (progreso, coste, vecinos a su alcance, derribar o parar con
  doble clic) y leyenda de la capa. La ficha de vivienda añade «Servicios cerca».
- Guardado: el campo `facilities` (revisado con `restoreFacilitiesState`); no hizo falta
  subir `SAVE.VERSION`, las partidas sin él empiezan sin obras.
- Depuración: `__aftermap.debug.works`, `.coverage()` y `.skipMonth()` (liquida el mes
  siguiente al instante).

## 8. Qué falta, por orden de valor

Las fases 4 y 5 de [docs/04-diseno-tycoon.md](docs/04-diseno-tycoon.md):

1. **Política.** Grupos de vecinos y aprobación, peticiones y eventos, solicitudes al
   Gobierno de Cantabria, campaña y elecciones cada 4 años, fin de partida.
2. **Pulido.** Gráficas, noticias, tutorial, equilibrado y sonido. De la fase 3 quedan
   por pulir: un aviso de dónde faltan servicios (la capa lo enseña, pero nadie lo dice),
   equipamientos con aspecto propio en lugar de cajas y la cobertura de los servicios de
   los municipios vecinos (hoy solo cuenta lo del propio término). La paleta de colores
   (`src/world/palette.ts`) sigue siendo la apagada del juego de supervivencia: un tycoon
   pide una más viva.

## 9. Convenciones del repositorio

- **Código y comentarios en inglés**; documentación y mensajes de interfaz **en castellano**.
- **TypeScript en modo estricto**, sin `any` explícitos. `tsc` solo comprueba (`noEmit`):
  Vite borra los tipos al servir y empaquetar, y Node ejecuta el pipeline con su soporte
  nativo (`--experimental-strip-types`, Node ≥ 22.6). Por eso:
  - las importaciones relativas llevan la extensión **`.ts`** (Node la exige);
  - solo sintaxis borrable (`erasableSyntaxOnly`): **nada de `enum`, `namespace` ni
    propiedades en el constructor**; usa uniones de literales y objetos `as const`;
  - los tipos de datos compartidos (chunk, manifiesto, buffers del worker) están en
    `src/shared/types.ts`; los de OSM y la configuración, en `tools/lib/osm-types.ts`.
  `npm run typecheck` comprueba todo; `npm run build` lo hace antes de empaquetar.
- Constantes de ajuste en `src/config/game.config.ts`, nunca sueltas por el código.
- Mensajes de commit en inglés.
- Flujo de git del propietario del repositorio: rama local nueva desde `main`, commit ahí,
  `git switch main`, `git pull`, `git merge --no-ff <rama>`, `git push origin main`.
  **La rama no se sube y no se abren PR.**
- Hay un plugin de convenciones de Vue activo en el entorno del autor cuyas reglas y hooks
  avisan al tocar CSS o JS. **No aplican a este proyecto** (no es Vue); el autor lo indicó
  explícitamente.

## 10. Licencias

Código propio. Three.js (MIT) y Vite (MIT): compatibles con un producto comercial. Si se usan datos de OpenStreetMap, la ODbL exige atribución y
compartir las mejoras **de los datos**, no del código; el HUD muestra la atribución que
indique `config/world.config.json`. Los edificios del Catastro son de uso libre, también
comercial, citando a la **Dirección General del Catastro** como autora; la atribución de
`config/cantabria.config.json` la incluye.
