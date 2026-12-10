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

Estado: **fase 1 de 5 hecha** (base del tycoon): eliges municipio y te pones nombre, la
cámara libre recorre tu término municipal (lo de fuera se ve apagado), cada edificio
tiene ficha con sus vecinos, el tiempo corre con pausa y velocidades y la partida se
guarda. Todavía no hay economía, construcción ni elecciones.

## 2. Arrancar

```bash
npm install
npm run world:cantabria   # el mundo del juego: toda Cantabria (descarga ~36 MB la 1.ª vez, ~30 s)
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
a un sitio, `Espacio` pausa, `1`-`3` velocidad, `Esc` cerrar, `F3` datos técnicos, `F4`
sombras.

**HUD** (`index.html`, `src/ui/hud.ts`, `src/ui/styles.css`), pensado para el jugador:
arriba a la izquierda la barra del municipio (nombre, alcalde o alcaldesa, fecha con los
botones de velocidad, habitantes y edificios); arriba a la derecha el minimapa del término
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
data/raw/                  descargas (extracto .osm.pbf, JSON de Overpass), sin versionar
public/world/              salida: manifest.json + regions/<rx>_<rz>.pack
                           + municipalities/<INE>.json (término y censo)   (generado)
src/
  config/game.config.ts    TODAS las constantes de ajuste (streaming, cámara, tiempo, término…)
  shared/                  proyección, chunks, formato de chunk y de región, índice de
                           polígono, tipos (lo usan pipeline y cliente)
  engine/                  renderer, cámara isométrica libre, bucle de paso fijo, entrada
  world/                   streaming de chunks, worker de geometría, materiales con el
                           término, máscara del término (territory-mask.ts), paleta
  game/                    ensamblado (game.ts), municipio y censo, calendario, guardado
  ui/                      HUD, minimapa del término, mapa de inicio (start-map.ts), estilos
docs/                      decisión tecnológica, arquitectura, pipeline, diseño del tycoon
```

Lectura recomendada en este orden: [docs/04-diseno-tycoon.md](docs/04-diseno-tycoon.md) →
`src/game/game.ts` (orden de un frame) → `src/game/municipality.ts` →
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
  calendar, municipality, manifest }`. Desde la consola se puede mover la cámara
  (`camera.lookAt(x, z)`, `camera.setZoom(560)`), cambiar la fecha o consultar el censo
  (`municipality.building('w579799658')`).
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
nodos que nadie usa: 4,4 millones leídos en ~3 s). Resultado: **109.177 edificios,
82.763 chunks en 393 regiones, 25 MB**, en ~30 s y menos de 1 GB de memoria. Pipeline en
`tools/`: obtiene datos (Geofabrik/PBF, Overpass, fichero o generador),
normaliza a edificios/viales/áreas, proyecta a plano local en metros, trocea en chunks
de 256 m. Los viales se densifican y se cortan por chunk; las áreas se recortan contra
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
OSM, uso, huella, plantas, centro, nombre y, si OSM lo dice, el **servicio público** que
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
las viviendas, sus vecinos. Un edificio fuera del término lo dice. Un cono dorado flota
sobre el edificio elegido; `Esc` o la × cierran.

**Calendario** (`src/game/calendar.ts`, `TIME`). Empieza el **12 de junio de 2027** (toma
de posesión tras las municipales de mayo). Avanza en días de juego a 1 día por segundo a
×1 (un mes en 30 s, una legislatura en 24 min), con ×2 y ×4. Las fechas se calculan en UTC.
Avisa al empezar cada mes y cada año: ahí colgará la fase 2 la liquidación de cuentas.
La hoja de controles (`F1`) para el tiempo.

**Minimapa** (`src/ui/minimap.ts`). El término entero, con el norte arriba: su tierra,
cada edificio del censo como un cuadrado del tamaño de su huella y del color de su uso, el
límite en dorado y el trozo de suelo que ve la cámara (las cuatro esquinas de la pantalla
proyectadas al plano del suelo). El mapa se dibuja una vez en un canvas aparte; cada
redibujado solo lo copia y traza la vista. Clic o arrastre sobre él llevan la cámara.

**Guardado** (`src/game/save.ts`). `localStorage`, una ranura por mundo
(`aftermap.save.v2.<nombre>.<fuente>`). Guarda el municipio (código INE), el alcalde o
alcaldesa, los días transcurridos, la velocidad, si estaba en pausa y la cámara, cada 10 s
de tiempo real, al ocultar la pestaña y al cerrarla. Si el almacenamiento falla (ventana
privada, cuota), el juego sigue sin guardar. Las partidas de supervivencia (v1) se ignoran.
Cambiar el formato exige subir `SAVE.VERSION`.

## 8. Qué falta, por orden de valor

Las fases 2 a 5 de [docs/04-diseno-tycoon.md](docs/04-diseno-tycoon.md):

1. **Economía.** Ingresos (IBI, IVTM, IAE, tasas, transferencias) y gastos mensuales,
   ventana de presupuesto e impuestos, servicios obligatorios por tramo de población con
   niveles de calidad, deuda y bancarrota, informe de fin de año.
2. **Construcción.** Solares libres, colocación de equipamientos con validación (edificios,
   calles, término, pendiente: `chunkManager.isInsideBuilding` y `municipality.contains`
   ya están), obras con duración y cobertura de servicios.
3. **Política.** Grupos de vecinos y aprobación, peticiones y eventos, solicitudes al
   Gobierno de Cantabria, campaña y elecciones cada 4 años, fin de partida.
4. **Pulido.** Gráficas, noticias, tutorial, equilibrado y sonido. La paleta de colores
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
indique `config/world.config.json`.
