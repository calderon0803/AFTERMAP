# AFTERMAP — Documento de continuación

> Para quien retome el proyecto (persona o asistente) sin haber visto las sesiones
> anteriores. Explica qué hay, por qué está así, dónde están las trampas y qué sigue.

---

## 1. Qué es

Videojuego 3D de supervivencia que se ejecuta **en el navegador, sin instalación**.
Ciudad real (Torrelavega) reconstruida a partir de cartografía, cámara isométrica,
personaje tipo *crewmate*, infectados y saqueo de edificios.

Estado: **prototipo jugable completo**. Hay bucle de juego de principio a fin
(explorar → registrar edificios → encontrar recursos y armas → comer y beber →
fortificar un refugio → pelear o huir → morir y reaparecer en el refugio), y la partida
se guarda en el navegador. No hay multijugador.

## 2. Arrancar

```bash
npm install
npm run world:cantabria   # el mundo del juego: toda Cantabria (descarga ~36 MB la 1.ª vez, ~30 s)
npm run dev               # http://localhost:5173
```

Hace falta **Node 22.6 o superior**: el pipeline es TypeScript y Node lo ejecuta directamente.
`npm run world:demo` genera en su lugar la ciudad sintética, sin red y en un segundo.
`public/world/` **no está versionado**: es salida del pipeline y se regenera. Si falta,
la pantalla de carga lo dice con el comando exacto.

Controles: `F1` abre la hoja de controles (se abre sola en la primera partida y pausa el
juego). Resumen: `WASD` moverse, `Shift` correr, `Espacio` saltar, `F` mantener para
registrar un edificio, **clic izquierdo** atacar, `1-4` arma, `R` recargar, `H` vendas, `C` comer,
`B` beber, `G` fortificar refugio, `Q`/`E` girar la cámara, rueda zoom, **clic derecho**
inspeccionar un edificio, `F3` datos técnicos (fps, chunks, GPU, posición), `F4` sombras.

**HUD** (`index.html`, `src/ui/hud.ts`, `src/ui/styles.css`), pensado para el jugador:
abajo a la izquierda salud, hambre y sed, cada una con la tecla que la arregla y cuántas
unidades quedan (la tecla parpadea si el valor está bajo y tienes con qué); abajo en el
centro el aviso de lo que puedes hacer aquí (con la tecla dibujada) y la barra de armas
(un hueco fijo por **tipo** de arma con su tecla: `1` cuerpo a cuerpo, `2` pistola, `3`
escopeta, `4` rifle, en `WEAPON_SLOTS` de `items.ts`; cada hueco lleva la mejor de su tipo,
y se empieza sin ninguna; los tipos que aún no tienes salen como silueta tenue; solo icono, y balas en las de fuego; el nombre va en el *tooltip*); abajo a la derecha el refugio y el botón de la mochila; arriba a la derecha el minimapa
con su leyenda y la atribución. Lo técnico no se ve hasta `F3`.
**Iconos**: de [game-icons.net](https://game-icons.net) (CC BY 3.0, hay que citarlos: van
en la hoja `F1` y en el README). El paquete `@iconify-json/game-icons` trae más de 4.000;
`npm run icons` (`tools/build-icons.ts`) copia solo los que usa el HUD a
`src/ui/game-icons.ts` (~19 KB). Para añadir uno, se elige en game-icons.net, se añade a
`PICKS` y se vuelve a ejecutar. En el HTML se piden con `<i data-icon="nombre">`.

**Necesita aceleración por hardware en el navegador.** Sin ella, WebGL se dibuja con el
procesador (SwiftShader, WARP) y el juego cae por debajo de 30 fps hasta en una RTX 3070
que con aceleración pasa de 120. El juego lo detecta al arrancar (`detectGpu` en
`src/engine/renderer.ts`): la fila **GPU** del panel `F3` dice «sin aceleración» en rojo,
avisa en el registro y aplica `RENDER.SOFTWARE` (resolución 0,75, sin MSAA ni sombras). Si
alguien dice que va lento, mira esa fila antes que el código.

## 3. Decisiones ya tomadas (no las revisites sin motivo)

Están razonadas en [docs/01-decision-tecnologica.md](docs/01-decision-tecnologica.md),
con las alternativas descartadas y por qué. En una línea cada una:

| Capa | Elección | Razón corta |
|---|---|---|
| Render | **Three.js** | Librería, no framework: el streaming y los draw calls son nuestros |
| Geografía | **Pipeline propio en Node**, cero dependencias | Proyectar, trocear, recortar, leer PBF y teselas de elevación es código propio; PostGIS llegará con el servidor |
| Física | **Rapier** (Apache-2.0) | El mismo motor corre en Node: simulación autoritativa futura con el mismo código |
| Lenguaje | **TypeScript estricto** (sin emitir) | Tipos compartidos entre pipeline, worker y juego; Vite y Node solo borran los tipos |
| Build | **Vite** | Workers y WASM nativos, HMR instantáneo |
| UI | **DOM + CSS** sin framework | Son unas decenas de nodos; un framework competiría con el bucle |
| Servidor | **Ninguno**, costura preparada | Paso fijo 60 Hz, comandos numerados, interfaz de transporte |

La regla que lo sostiene todo: **la cartografía no es el motor gráfico**. El pipeline
produce chunks con polígonos ya proyectados a metros; el juego solo ve mallas y
colisionadores. No metas datos geográficos vivos en el runtime.

## 4. Mapa del código

```
config/cantabria.config.json  el mundo del juego: extracto de Geofabrik y frontera de Cantabria
config/world.config.json   Torrelavega: ciudad sintética y fuentes Overpass / fichero
tools/                     pipeline (Node, offline): Geofabrik/PBF | Overpass | fichero | sintética
data/raw/                  descargas (extracto .osm.pbf, JSON de Overpass), sin versionar
public/world/              salida: manifest.json + regions/<rx>_<rz>.pack  (generado)
src/
  config/game.config.ts    TODAS las constantes de ajuste (streaming, cámara, zombis, saqueo…)
  shared/                  proyección, chunks, formato de chunk y de región, índice de
                           polígono (lo usan pipeline y cliente)
  engine/                  renderer, cámara isométrica, bucle de paso fijo, entrada
  world/                   streaming de chunks, worker de geometría, materiales, paleta
  physics/                 mundo Rapier y controlador de personaje
  game/                    ensamblado, jugador, avatar, zombis, saqueo, inventario, objetos
  net/                     interfaz de transporte (hoy local, mañana Colyseus)
  ui/                      HUD, minimapa, mapa de inicio (start-map.ts), estilos
docs/                      decisión tecnológica, arquitectura, pipeline
```

Lectura recomendada en este orden: `docs/02-arquitectura.md` →
`src/game/game.ts` (orden de un frame) → `src/world/chunk-manager.ts` (streaming).

## 5. Trampas que ya costaron caras

Están documentadas donde corresponde, pero conviene conocerlas antes de tocar nada:

1. **Controlador de personaje de Rapier: no le dejes ver el suelo.** En contacto con una
   superficie a exactamente su distancia de margen (`CONTROLLER_OFFSET`), el controlador
   informa de un choque con tiempo de impacto 0 y **deja de deslizar**. Con el suelo eso
   pasaba siempre: según la dirección, el personaje iba a una décima de su velocidad, a
   tirones, o se quedaba clavado para siempre. Antes se probó de todo (gravedad, empuje
   hacia el suelo, `snapToGround`, reposar la cápsula al margen) y cada intento fallaba en
   otras direcciones; además el *nudge* sobre el suelo hacía despegar al personaje y
   `snapToGround` lo hundía medio metro.
   Solución en `src/physics/character.ts`: el controlador **filtra el terreno**
   (`physics.isTerrain`) y solo choca con muros; el suelo lo resuelve un **anclaje por
   rayo** (apoyo, aterrizaje, bajar escalones). Contra muros el *nudge* por defecto
   (1e-4) **es necesario**: sin él, rozar una fachada frenaba al personaje a la mitad.
   El relieve ya está registrado (`terrainHandles` en `physics-world.ts`): si añades otro
   tipo de suelo, regístralo en `isTerrain` o el personaje chocará contra él como un muro.
   Para probar cambios aquí, simula en Node con el mundo real (`createPhysicsWorld` +
   `createCharacter`) y barre **todas** las direcciones: los fallos dependen del ángulo.
   En Node, carga la física con `initPhysics(() => import('@dimforge/rapier3d-compat'))`
   (ver trampa 7).
2. **Cámara de sombras.** Three solo reconstruye el frustum de sombras si llamas a
   `shadow.camera.updateProjectionMatrix()` después de cambiar `left/right/top/bottom`.
   Sin eso las sombras existen pero cubren 10 m.
3. **Ángulo del sol.** Con el sol alto las sombras caen detrás de los edificios, donde
   una cámara isométrica no las ve nunca. Por eso el sol está a ~27°.
4. **Relación de aspecto NaN.** Un `resize` con altura 0 (panel oculto) producía
   `camera.left = NaN` y **toda la vista en blanco**, sin ningún error en consola.
   Hay guardas en `iso-camera.ts` y `renderer.ts`; si alguna vez ves la pantalla lisa,
   mira ahí primero.
5. **Oclusión isométrica.** La mitad del tiempo el jugador está detrás de un tejado.
   El jugador tiene silueta sin test de profundidad, y la tesela de edificios (64 m) que
   corta la línea cámara→jugador se desvanece (`chunkManager.updateOcclusion`). Sin eso
   parece que los zombis "no se renderizan": están ahí, tapados.
6. **Overpass.** Desde la red donde empezó el proyecto, `overpass-api.de` devolvía 406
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
7. **Dos paquetes de Rapier.** El navegador usa `@dimforge/rapier3d`, la build para
   *bundlers*: importa su `.wasm` como módulo ES y `vite-plugin-wasm` lo convierte en un
   fichero aparte que el navegador compila mientras lo descarga. Node no puede cargar esa
   build (importaciones sin extensión, un `.wasm` como módulo), así que para Node está
   `@dimforge/rapier3d-compat` como dependencia de desarrollo, que lleva el WASM dentro.
   `initPhysics()` acepta cuál cargar. **Los dos van fijados a la misma versión exacta**:
   si actualizas uno, actualiza el otro, o las pruebas en Node dejarán de representar
   lo que corre en el navegador.
8. **Precisión lejos del origen: la física usa origen flotante.** Cantabria llega a 75 km
   del origen (Torrelavega) y Rapier trabaja en float32, cuya resolución allí es de ~8 mm:
   cada paso de 7 cm se redondeaba a esa rejilla y la velocidad de andar variaba hasta un
   5 % según la dirección. Por eso el espacio físico se centra en un origen móvil cerca del
   jugador (`physics.rebase`, cada 1 km), los trimeshes de chunk llevan vértices relativos
   a su esquina y todo lo de fuera de `src/physics/` habla en coordenadas del mundo. **Si
   lanzas rayos o creas cuerpos, pasa por `physics.toLocal()` / `toWorld()`** (los zombis
   lo hacen para su línea de visión). El render no lo necesita: Three multiplica matrices
   en float64 y a la escala de la cámara el error queda por debajo del píxel.
9. **`building:part` del catastro.** En España la importación del catastro mapea cada
   bloque de plantas de un edificio como `building:part` encima de su contorno. Overpass
   nunca los devolvía (la consulta pide `building`), pero el extracto PBF sí, y dibujarlos
   duplicaba triángulos con parpadeo entre superficies. `isWantedWay` los deja fuera.

## 6. Cómo verificar cambios

El proyecto se presta a comprobarlo todo en ejecución, y conviene hacerlo:

- `npm run typecheck` (TypeScript estricto, ~2 s) es lo primero: caza errores de tipos e
  importaciones en todo el proyecto. `npm run build` lo incluye.
- El juego expone `window.aftermap.debug` con `{ scene, renderer, camera, physics,
  player, chunkManager, horde, inventory, needs, shelter, looting, manifest }`. Desde la
  consola se puede teletransportar al jugador, contar zombis, forzar saqueos o medir alturas.
- **La partida se guarda sola**, también al recargar. Para probar desde cero usa
  `window.aftermap.resetSave()`: borrar `localStorage` a mano no basta, porque el guardado
  de `pagehide` lo vuelve a escribir al recargar. `window.aftermap.save()` fuerza un guardado.
- Para simular entrada sin manos: `window.dispatchEvent(new KeyboardEvent('keydown',
  { code: 'KeyW' }))`. Las acciones mantenidas tienen *latch* (`src/engine/input.ts`):
  un `keydown` seguido de `keyup` sin frame en medio cuenta igualmente durante un tick,
  así que un toque instantáneo basta para probar saltos o ataques.
- **Para ir a cualquier sitio de Cantabria**: `window.aftermap.debug.player.teleport({ x, z })`
  con las coordenadas del mundo (este y sur en metros desde Torrelavega; `pos-geo` en el
  HUD da la latitud y longitud). Un punto fuera de la frontera (el mar, una playa) devuelve
  al jugador a su última posición válida.
- **Para medir rendimiento**, envuelve los métodos de los objetos de `debug` con
  `performance.now()` (se llaman por propiedad, así que se pueden sustituir en caliente) y
  cuenta por paso de simulación, no por frame. El panel de navegador oculto de las
  herramientas limita los fps y hace poco fiables los tiempos de GPU: compara costes de
  CPU por llamada, no fps.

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
del suelo, el trimesh de física, `heightAt()` y el **drapeado**, que recorta cada
triángulo de una calle, un área o la costa contra los triángulos del terreno y lo apoya en
su plano, así que nada flota ni se hunde entre muestras. Los edificios se extruyen desde
medio metro bajo el punto más bajo de su huella hasta su altura sobre el más alto.
El terreno es un trimesh por chunk registrado como **terreno** en la física (trampa nº 1).
El jugador se coloca con `placeOnGround` (`game.ts`): al arrancar, al reaparecer y si cae
por debajo del suelo; si el terreno de destino aún no ha llegado, queda retenido ahí
hasta que llega. Los zombis andan a la altura del suelo y su línea de visión va de ojos a
ojos en 3D: una colina tapa, una cuesta no. Medido: los pies siguen el suelo con desviación
0 en el chunk más empinado de Cantabria (492 m de desnivel en 256 m), a velocidad completa;
el worker tarda ~1,3 ms por chunk y dar de alta el terreno en Rapier, ~0,06 ms.
Limitaciones asumidas: no hay pendiente máxima (se sube cualquier ladera a la misma
velocidad), los puentes siguen el terreno del valle y la rejilla de 32 m suaviza
acantilados.

**Frontera** (`tools/lib/boundary.ts`, `config.boundary`). La de Cantabria sale de su
relación administrativa en el propio extracto (349013: la costa, los islotes y el enclave
de Villaverde). Solo existe lo que queda dentro: edificios por centroide, calles tramo a
tramo; toda celda de tierra es un chunk, aunque esté vacía, y en las que cruza la frontera
el suelo se recorta a la forma de la tierra (áreas `land`), así que la costa es costa y no
una escalera de cuadrados. Fuera se ve un plano de mar oscuro que sigue al jugador. La
frontera simplificada a 8 m va en el manifiesto: **el jugador no puede cruzarla** (se
desliza por ella, `player.constrainTo`), los zombis tampoco y el minimapa la dibuja. El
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

**Streaming** (`src/world/chunk-manager.ts`, `chunk-worker.ts`). Tres radios
independientes: dibujo 3 chunks, colisión 1, memoria 5. El **worker hace todo el camino**
de un chunk: petición Range, gzip, decodificación y geometría; el hilo principal solo
sube buffers terminados. La cola va por cercanía y, a igual distancia, primero lo que
queda **por delante** del jugador; los vecinos contiguos de una fila viajan en **una sola
petición** (hasta 6); lo que el jugador deja atrás sale de la cola y su petición se
**cancela**; la subida a GPU tiene presupuesto de 3 ms por frame y los trimeshes de física
van de uno en uno, el del chunk bajo el jugador primero. Medido: los 49 chunks del
arranque llegan en ~25 peticiones; una ciudad nueva tras un teletransporte, en ~0,6 s;
corriendo a 25 m/s no queda nunca un hueco alrededor, y a 84 m/s falta el chunk bajo los
pies 3 frames de 291. `update()` cuesta 0,1 ms de mediana. (Antes había un fallo: si el
jugador cambiaba de chunk antes de que se descargaran los encolados, esos se quedaban
«en cola» para siempre.) Viales y
áreas: una malla por chunk. Edificios: por **teselas de 64 m**, con el color en los
vértices.

**Teselas y LOD de edificios** (`BUILDING_LOD`). El descarte por cámara funciona por
malla, y un chunk de 256 m es mucho más grande que lo que ve la cámara isométrica o la
caja de sombras: con una malla por chunk se dibujaban enteros todos los que la vista
rozaba. Cada edificio va a la tesela que contiene el centro de su huella, y cada tesela
tiene su material (la oclusión desvanece 64 m, no un chunk) y **dos mallas**: la completa
y otra con las huellas simplificadas a 1 m (Douglas-Peucker, `src/world/ring-simplify.ts`),
con el 48 % de los triángulos. Con cámara ortográfica nada encoge con la distancia, así que
el LOD lo decide el **zoom**: la simplificada se dibuja desde 150 m de altura de vista (y
vuelve la completa por debajo de 135). El rayo de oclusión y el clic derecho siempre
prueban la malla completa: los rayos ignoran la visibilidad y la completa es la que tiene
el mapa triángulo → edificio.

**Coste de dibujo**, Torrelavega con 49 chunks y unos 20 infectados: ~36.000–43.000
triángulos por frame en cualquier zoom, sombras incluidas (antes ~180.000). La mayor parte
de lo que sobraba eran los zombis: la malla instanciada dibujaba siempre las 42 plazas de
la reserva, muertas incluidas, a 1.308 triángulos cada una y dos veces (cámara y sombras).
Ahora solo se dibujan los vivos y con un tercio de los triángulos (`ZOMBIES.MESH_DETAIL`).

**Jugador.** Cápsula cinemática de Rapier con anclaje al suelo, avatar *crewmate*
articulado (cuerpo, mochila, visor, piernas que caminan), silueta visible a través de
muros, salud **sin regeneración** (fuera del refugio solo curan las vendas), muerte y
reaparición.

**Inicio: mapa de municipios** (`src/ui/start-map.ts`, `findMunicipalities` en
`tools/build-world.ts`). Al abrir el juego, antes de cargar nada más que el manifiesto, se
muestra Cantabria en un canvas 2D (la frontera que ya trae el manifiesto) con un punto por
municipio a escala de su población; los de más de 15.000 habitantes llevan nombre (sin
solaparse), el resto lo enseña al pasar el ratón, y hay un desplegable con los mismos para
teclado y lectores de pantalla. Solo se puede empezar en los de **5.000 habitantes o más**
(`MIN_START_POPULATION` en la pantalla de inicio): 22 de los 102, para que el mapa sea una
elección y no una nube de puntos. El manifiesto sigue trayendo los 102, y si ninguno
llegara al mínimo se mostrarían todos. El jugador elige y empieza en **una calle de la
capital** del municipio. El pipeline saca los municipios del propio extracto: relaciones
administrativas de nivel 8 **con código INE** (`ine:municipio`; así queda fuera la
Mancomunidad de Campoo-Cabuérniga, que también es nivel 8), con el punto en su
`admin_centre` (o `label`, o el centro de su término) y solo si ese punto cae dentro de la
frontera (el extracto trae también municipios vecinos de Burgos o Palencia). La calle de
inicio es el punto de vial más cercano a la capital que esté **dentro del término**, en
tierra, dentro de la frontera y fuera de toda huella de edificio, en un chunk con al menos 4
edificios; la mediana queda a 15 m de la capital. Para eso el lector PBF resuelve ahora
también las coordenadas de los nodos miembros de una relación. Con partida guardada, la
pantalla ofrece **Continuar**; empezar en otro municipio borra la partida y pide
confirmarlo con un segundo clic. El punto de inicio va en la partida (`start`): es donde
se reaparece mientras no hay refugio. Un mundo sin municipios (la ciudad sintética) se
salta el mapa.

**Zombis** (`src/game/zombies.ts`). Sin cuerpos de física: andan sobre suelo plano y
resuelven muros deslizando contra las cajas de los edificios que el chunk manager ya
tiene, indexadas por chunk en una rejilla de 16 m (`src/world/footprint-grid.ts`): cada
zombi pregunta varias veces por paso, y recorrer todas las cajas de los 9 chunks vecinos
era lo más caro de la simulación (~2 ms por paso; ahora ~0,1 ms). Una sola `InstancedMesh` para toda la horda. Población fija alrededor del jugador
(hasta 14, que aparecen de uno en uno cada 2 s en un anillo de 34-72 m y desaparecen al
alejarse), vagan hasta verte —línea de visión por
rayo contra los colisionadores— y entonces persiguen. El ruido (disparos, registrar un
edificio) los atrae.
Cada zombi lleva su **barra de vida** encima (`src/game/health-bars.ts`, `HEALTH_BARS` en
la configuración): un solo quad instanciado para todas, con el ancla y la fracción de vida
como atributos por instancia; el *shader* lo orienta a la cámara y pinta marco, fondo y
relleno (verde → amarillo → rojo), así que cambiar la vida no reconstruye nada. Es un draw
call más. Al alejar la cámara no bajan de 28×5 px, para que se lean aunque el zombi sea
diminuto.

**Minimapa** (`src/ui/minimap.ts`, `MINIMAP` en la configuración). Canvas 2D con el norte
arriba, 220 m de lado (~1 px por metro), redibujado cada 0,2 s. Pinta el suelo de los
chunks cargados (o su tierra, donde la frontera los corta), las áreas (pavimento, parques,
agua), las calles con grosor y color por categoría, la planta real de los edificios con
sus patios, la frontera, los zombis, el refugio y el jugador. Calles, áreas y plantas las
prepara el worker (`src/shared/map-layer.ts`) como arrays transferidos; las plantas,
simplificadas a 0,5 m y con los patios en sentido contrario, para rellenarlas todas con un
solo `fill` *nonzero*. Todo se dibuja agrupado por tipo: un trazo por categoría, no uno
por calle ni por edificio. Medido en Santander: ~0,5 ms por redibujado. Fuera del mundo
queda oscuro, sea mar o tierra vecina: la línea azul de la frontera marca el borde.

**Saqueo** (`src/game/looting.ts` + `items.ts`). Mantener `F` junto a una fachada inicia
un registro cuya duración sale de la **superficie y las plantas** del edificio: desde ~6 s
en un bajo pequeño hasta el tope de 75 s en un bloque grande. Moverse lo cancela. Al
terminar se tira la tabla de botín según el uso del edificio (residencial, comercial,
industrial, dotacional) y el edificio queda marcado como vacío por su id cartográfico,
así que sigue vacío aunque el chunk se descargue y vuelva.

**Mochila, al estilo Resident Evil 2/3 Remake** (`src/game/inventory.ts`, `stash.ts`,
`BACKPACK` en la configuración).
- **Huecos:** empiezas con 8. Un montón de un objeto ocupa uno (4 latas, 4 botellas,
  4 vendas, 10 chatarras, 2 bidones, 30 balas) y **las armas también van dentro**: la
  palanca y la pistola ocupan 1, la escopeta y el rifle 2 (`WEAPONS[].size`). Las
  **riñoneras** (botín raro) suman 2 huecos cada una, hasta 20.
- **Cargadores:** cada arma de fuego lleva sus balas (`magazine`: pistola 12, escopeta 8
  = 4 disparos, rifle 5); al disparar se gastan del cargador. `R` recarga desde la mochila
  (`reloadSeconds`, 1,4–2,4 s; cambiar de arma la cancela) y con el cargador vacío se
  recarga sola si hay balas. Un arma encontrada viene cargada. Las partidas anteriores a
  los cargadores empiezan con el arma vacía y las balas en la mochila.
- **Baúl:** en el refugio, sin límite, como el baúl de objetos de RE. Solo se usa estando
  en casa (`SHELTER.HOME_RADIUS`). Guarda montones enteros y armas con sus balas.
- **Lo que no cabe** al registrar se queda en el edificio (`leftovers` en `looting.ts`):
  al volver con sitio, `F` lo recoge en 2 s. Un arma que ya tienes (en la mochila o en el
  baúl) no vuelve a salir. Lo que suelta un infectado y no cabe se pierde.
- **Ventana** (`I`, `Tab` o el botón de abajo a la derecha; `Esc`, la × o clic fuera
  cierran). **Pausa el juego.** Casillas de la mochila (armas largas a doble ancho, libres
  con borde discontinuo), el baúl si estás en casa, y a la derecha el detalle de lo
  elegido con sus acciones: **Usar**, **Empuñar**, **Recargar** (instantáneo, porque está
  en pausa), **Guardar en el baúl**, **Sacar a la mochila** y **Tirar** (pide
  confirmación; las balas de un arma tirada vuelven a la mochila si caben). Los textos de
  cada objeto están en `ITEMS` (`items.ts`).

**Equipo** (`ARMOR` en `items.ts`, `inventory.ts`, `avatar.ts`). Casco de moto (cabeza,
20 %), chaqueta de cuero (torso, 15 %) y chaleco antibalas (torso, 35 %, 2 huecos). El
escudo antidisturbios existió y se quitó a propósito: no lo vuelvas a meter. Cada
pieza es única, se desgasta lo que absorbe y se rompe a cero; se repara en el refugio con
chatarra (40 de aguante por pieza). Puesta no ocupa hueco; al cogerla se pone sola si su
sitio está libre. Se ve en el personaje y en la ventana de la mochila («Equipo»), y los
vitales muestran la protección total.

**Combate.** Cuatro armas (palanca, pistola, escopeta, rifle) con daño, alcance, cadencia,
cono y ruido propios; las de fuego disparan de su cargador. El ataque resuelve por cono, sin
proyectiles. **Se empieza sin ningún arma**: hasta encontrar una se pega con los puños (`FISTS` en
`items.ts`, 9 de daño; no es un objeto, no ocupa hueco ni sale en la barra).
Por eso el **tercer edificio registrado trae siempre una palanca**
(`LOOT.GUARANTEED_WEAPON_SEARCH` y `GUARANTEED_WEAPON`), salvo que ya tengas una.

**Hambre y sed** (`src/game/needs.ts`). Bajan con el tiempo (la sed antes: 12 min frente a
20) y más rápido corriendo. A cero muerden la vida **como el veneno en
Pokémon**: 1/16 de la salud (6,25) cada 15 s por cada necesidad vacía, con aviso en el
registro de eventos (`NEEDS.POISON_DAMAGE`, `POISON_INTERVAL`). Una sola tarda 4 min en
matarte; las dos, 2. La salud no vuelve sola en ninguna parte salvo descansando en el
refugio, y allí solo con las dos por encima del 25 %. `C` come y `B` bebe, con la comida y el agua del saqueo.

**Refugio** (`src/game/shelter.ts`, `shelter-visual.ts`, `SHELTER` en la configuración).
`G` junto a un edificio **ya registrado** lo fortifica por 5 de chatarra. Al morir
reapareces en el punto desde el que lo fortificaste (la «puerta», fuera del edificio). Se
marca en el minimapa y, si queda fuera, en el borde, señalando el camino. Fortificar otro
edificio traslada el refugio y vuelve a empezar en el nivel 1.
- **Niveles** (`SHELTER.LEVELS`): 1 Tapiado (5 chatarra), 2 Reforzado (10), 3 Con
  generador (15 chatarra y 2 combustible). Cada uno amplía el radio sin infectados nuevos
  (35 / 50 / 70 m), la curación en casa (×2 / ×3 / ×4), cuánto bajan hambre y sed
  (×0,7 / ×0,5 / ×0,35) y la resistencia de la empalizada (100 / 220 / 350).
- **Empalizada:** un círculo de 6 m alrededor de la puerta (`BARRIER_RADIUS`). Mientras
  aguanta, los infectados no pueden entrar (`Barrier` en `zombies.ts`) y, si estás dentro,
  golpean la empalizada en vez de a ti (12 por golpe). Se repara con chatarra (1 por 30).
  **Rota**, el refugio no da nada (ni radio seguro ni bonificaciones) hasta repararla.
- **Generador** (nivel 3): cada bidón da 5 minutos de juego, caben 4. Gasta aunque no
  estés. Sin combustible, el refugio funciona como el nivel 2.
- **En el mundo:** una empalizada de postes y travesaños (más alta y densa con el nivel;
  pierde travesaños con el daño y queda en tocones al romperse), una bandera verde (roja
  si está rota) y, en el nivel 3, el generador con su farol encendido si tiene combustible.
  Son dos mallas instanciadas que solo se rehacen cuando el refugio cambia.
- **Ventana:** `G` estando en el refugio. Pausa el juego. Muestra nivel, empalizada,
  generador, lo que da ahora y lo que daría el siguiente nivel, con **Reparar**,
  **Repostar** y **Mejorar**. El aviso de abajo a la derecha dice el estado de la
  empalizada si está dañada.

**Guardado** (`src/game/save.ts`). `localStorage`, una ranura por mundo
(`aftermap.save.v1.<nombre>.<fuente>`): los ids de edificio solo valen para el mundo del
que salieron. Guarda inventario, armas, edificios vaciados, vida, hambre, sed, refugio,
posición y punto de inicio cada 10 s, al ocultar la pestaña y al cerrarla. Si se guarda estando muerto, se
guarda ya la reaparición. Si el almacenamiento falla (ventana privada, cuota), el juego
sigue sin guardar. Cambiar el formato exige subir `SAVE.VERSION`.

## 8. Qué falta, por orden de valor

1. **Multijugador.** La costura está puesta (`src/net/`): paso fijo, comandos numerados,
   simulación del personaje sin dependencias de Three.js. Falta la sala de Colyseus en
   Node y la reconciliación.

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
- Hay un plugin de convenciones de Vue activo en el entorno del autor cuyos hooks avisan
  al tocar CSS. **No aplican a este proyecto** (no es Vue); el autor lo indicó
  explícitamente.

## 10. Licencias

Código propio. Three.js (MIT), Rapier (Apache-2.0), Vite (MIT): todas compatibles con un
producto comercial. Si se usan datos de OpenStreetMap, la ODbL exige atribución y
compartir las mejoras **de los datos**, no del código; el HUD muestra la atribución que
indique `config/world.config.json`.
