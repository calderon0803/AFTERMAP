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
npm run world:demo   # genera public/world/, obligatorio la primera vez
npm run dev          # http://localhost:5173
```

`public/world/` **no está versionado**: es salida del pipeline y se regenera. Si falta,
la pantalla de carga lo dice con el comando exacto.

Controles: en el propio HUD, abajo. Resumen: `WASD` moverse, `Shift` correr,
`Espacio` saltar, `F` mantener para registrar un edificio, **clic izquierdo** atacar,
`1-5`/`R` arma, `H` vendas, `C` comer, `B` beber, `G` fortificar refugio,
`Q`/`E` girar la cámara, rueda zoom,
**clic derecho** inspeccionar un edificio, `F3` sombras.

**Necesita aceleración por hardware en el navegador.** Sin ella, WebGL se dibuja con el
procesador (SwiftShader, WARP) y el juego cae por debajo de 30 fps hasta en una RTX 3070
que con aceleración pasa de 120. El juego lo detecta al arrancar (`detectGpu` en
`src/engine/renderer.js`): la fila **GPU** del HUD dice «sin aceleración» en rojo, avisa
en el registro y aplica `RENDER.SOFTWARE` (resolución 0,75, sin MSAA ni sombras). Si
alguien dice que va lento, mira esa fila antes que el código.

## 3. Decisiones ya tomadas (no las revisites sin motivo)

Están razonadas en [docs/01-decision-tecnologica.md](docs/01-decision-tecnologica.md),
con las alternativas descartadas y por qué. En una línea cada una:

| Capa | Elección | Razón corta |
|---|---|---|
| Render | **Three.js** | Librería, no framework: el streaming y los draw calls son nuestros |
| Geografía | **Pipeline propio en Node**, cero dependencias | Proyectar/trocear/recortar son ~300 líneas; GDAL y PostGIS llegarán con el relieve y el servidor |
| Física | **Rapier** (Apache-2.0) | El mismo motor corre en Node: simulación autoritativa futura con el mismo código |
| Build | **Vite** + JavaScript ESM + JSDoc | Restricción del proyecto: nada de TypeScript |
| UI | **DOM + CSS** sin framework | Son unas decenas de nodos; un framework competiría con el bucle |
| Servidor | **Ninguno**, costura preparada | Paso fijo 60 Hz, comandos numerados, interfaz de transporte |

La regla que lo sostiene todo: **la cartografía no es el motor gráfico**. El pipeline
produce chunks con polígonos ya proyectados a metros; el juego solo ve mallas y
colisionadores. No metas datos geográficos vivos en el runtime.

## 4. Mapa del código

```
config/world.config.json   zona, origen geográfico, tamaño de chunk, río o costa
tools/                     pipeline (Node, offline): Overpass | fichero | ciudad sintética
public/world/              salida: manifest.json + chunks/<cx>_<cz>.bin  (generado)
src/
  config/game.config.js    TODAS las constantes de ajuste (streaming, cámara, zombis, saqueo…)
  shared/                  proyección y direccionamiento de chunks (lo usan pipeline y cliente)
  engine/                  renderer, cámara isométrica, bucle de paso fijo, entrada
  world/                   streaming de chunks, worker de geometría, materiales, paleta
  physics/                 mundo Rapier y controlador de personaje
  game/                    ensamblado, jugador, avatar, zombis, saqueo, inventario, objetos
  net/                     interfaz de transporte (hoy local, mañana Colyseus)
  ui/                      HUD, minimapa, estilos
docs/                      decisión tecnológica, arquitectura, pipeline
```

Lectura recomendada en este orden: `docs/02-arquitectura.md` →
`src/game/game.js` (orden de un frame) → `src/world/chunk-manager.js` (streaming).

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
   Solución en `src/physics/character.js`: el controlador **filtra el terreno**
   (`physics.isTerrain`) y solo choca con muros; el suelo lo resuelve un **anclaje por
   rayo** (apoyo, aterrizaje, bajar escalones). Contra muros el *nudge* por defecto
   (1e-4) **es necesario**: sin él, rozar una fachada frenaba al personaje a la mitad.
   Si añades terreno nuevo (el relieve), regístralo en `isTerrain`.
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
   Hay guardas en `iso-camera.js` y `renderer.js`; si alguna vez ves la pantalla lisa,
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
   Lo que los datos reales obligaron a resolver (en `tools/lib/osm-to-features.js`):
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

## 6. Cómo verificar cambios

El proyecto se presta a comprobarlo todo en ejecución, y conviene hacerlo:

- `npm run build` detecta errores de importación en 2 segundos.
- El juego expone `window.aftermap.debug` con `{ scene, renderer, camera, physics,
  player, chunkManager, horde, inventory, needs, shelter, looting, manifest }`. Desde la
  consola se puede teletransportar al jugador, contar zombis, forzar saqueos o medir alturas.
- **La partida se guarda sola**, también al recargar. Para probar desde cero usa
  `window.aftermap.resetSave()`: borrar `localStorage` a mano no basta, porque el guardado
  de `pagehide` lo vuelve a escribir al recargar. `window.aftermap.save()` fuerza un guardado.
- Para simular entrada sin manos: `window.dispatchEvent(new KeyboardEvent('keydown',
  { code: 'KeyW' }))`. Las acciones mantenidas tienen *latch* (`src/engine/input.js`):
  un `keydown` seguido de `keyup` sin frame en medio cuenta igualmente durante un tick,
  así que un toque instantáneo basta para probar saltos o ataques.
- **Para medir rendimiento**, envuelve los métodos de los objetos de `debug` con
  `performance.now()` (se llaman por propiedad, así que se pueden sustituir en caliente) y
  cuenta por paso de simulación, no por frame. El panel de navegador oculto de las
  herramientas limita los fps y hace poco fiables los tiempos de GPU: compara costes de
  CPU por llamada, no fps.

## 7. Qué hay implementado, con detalle

**Mundo.** Pipeline en `tools/`: obtiene datos (Overpass, fichero o generador),
normaliza a edificios/viales/áreas, proyecta a plano local en metros, trocea en chunks
de 256 m. Los viales se densifican y se cortan por chunk; las áreas se recortan contra
los límites del chunk (Sutherland-Hodgman) para que el río no desaparezca al descargarse
un chunk. El generador sintético admite **costa** o **río** (`config/world.config.json`);
Torrelavega usa río, con las calles paralelas al cauce suprimidas y las perpendiculares
cruzándolo como puentes.

**Formato de chunk** (`src/shared/chunk-codec.js`). Binario, compartido por el pipeline
(codifica en Node) y el worker (decodifica). Coordenadas en **centímetros enteros
relativos a la esquina del chunk**, como diferencias entre vértices consecutivos en
*varint* zigzag; cadenas (ids, tipos, nombres) en una tabla sin repetir. Es **sin
pérdida**: decodificado es idéntico al JSON, porque el pipeline ya redondea al centímetro.
Torrelavega: 0,75 MB frente a 2,0 MB en JSON (0,45 frente a 0,62 MB con gzip). El hilo
principal ya no interpreta nada: descarga los bytes y los **transfiere** al worker sin
copiarlos. `--format json` sigue disponible para depurar el pipeline; el manifiesto dice
qué formato tiene el mundo. Cambiar el formato exige subir `CHUNK_FORMAT_VERSION`, y el
juego pide entonces regenerar el mundo.

**Streaming.** Tres radios independientes: dibujo 3 chunks, colisión 1, memoria 5.
La geometría se construye en *web workers* y se sube a GPU limitada por frame. Viales y
áreas: una malla por chunk. Edificios: por **teselas de 64 m**, con el color en los
vértices.

**Teselas y LOD de edificios** (`BUILDING_LOD`). El descarte por cámara funciona por
malla, y un chunk de 256 m es mucho más grande que lo que ve la cámara isométrica o la
caja de sombras: con una malla por chunk se dibujaban enteros todos los que la vista
rozaba. Cada edificio va a la tesela que contiene el centro de su huella, y cada tesela
tiene su material (la oclusión desvanece 64 m, no un chunk) y **dos mallas**: la completa
y otra con las huellas simplificadas a 1 m (Douglas-Peucker, `src/world/ring-simplify.js`),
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
muros, salud con regeneración, muerte y reaparición.

**Zombis** (`src/game/zombies.js`). Sin cuerpos de física: andan sobre suelo plano y
resuelven muros deslizando contra las cajas de los edificios que el chunk manager ya
tiene, indexadas por chunk en una rejilla de 16 m (`src/world/footprint-grid.js`): cada
zombi pregunta varias veces por paso, y recorrer todas las cajas de los 9 chunks vecinos
era lo más caro de la simulación (~2 ms por paso; ahora ~0,1 ms). Una sola `InstancedMesh` para toda la horda. Población fija alrededor del jugador
(aparecen en un anillo, desaparecen al alejarse), vagan hasta verte —línea de visión por
rayo contra los colisionadores— y entonces persiguen. El ruido (disparos, registrar un
edificio) los atrae.

**Saqueo** (`src/game/looting.js` + `items.js`). Mantener `F` junto a una fachada inicia
un registro cuya duración sale de la **superficie y las plantas** del edificio: desde ~6 s
en un bajo pequeño hasta el tope de 75 s en un bloque grande. Moverse lo cancela. Al
terminar se tira la tabla de botín según el uso del edificio (residencial, comercial,
industrial, dotacional) y el edificio queda marcado como vacío por su id cartográfico,
así que sigue vacío aunque el chunk se descargue y vuelva.

**Combate.** Cinco armas con daño, alcance, cadencia, cono y ruido propios; las de fuego
gastan munición. El ataque resuelve por cono, sin proyectiles.

**Hambre y sed** (`src/game/needs.js`). Bajan con el tiempo (la sed antes: 12 min frente a
20) y más rápido corriendo. A cero quitan vida, y la vida solo se regenera con las dos por
encima del 25 %. `C` come y `B` bebe, con la comida y el agua del saqueo.

**Refugio** (`src/game/shelter.js`). `G` junto a un edificio **ya registrado** lo fortifica
por 5 de chatarra. Al morir reapareces en el punto desde el que lo fortificaste (fuera del
edificio, así que es un sitio seguro), no aparecen zombis a menos de 45 m, y a su lado la
vida se regenera el triple de rápido y el hambre y la sed bajan a la mitad. Se marca en el
minimapa y, si queda fuera, en el borde, señalando el camino. Fortificar otro edificio
traslada el refugio.

**Guardado** (`src/game/save.js`). `localStorage`, una ranura por mundo
(`aftermap.save.v1.<nombre>.<fuente>`): los ids de edificio solo valen para el mundo del
que salieron. Guarda inventario, armas, edificios vaciados, vida, hambre, sed, refugio y
posición cada 10 s, al ocultar la pestaña y al cerrarla. Si se guarda estando muerto, se
guarda ya la reaparición. Si el almacenamiento falla (ventana privada, cuota), el juego
sigue sin guardar. Cambiar el formato exige subir `SAVE.VERSION`.

## 8. Qué falta, por orden de valor

1. **Relieve.** Hoy el terreno es plano (y = 0). Es el siguiente salto grande: DEM con
   GDAL, malla de terreno por chunk y heightfield de Rapier. El anclaje por rayo del
   personaje ya funcionaría sin cambios.
2. **Multijugador.** La costura está puesta (`src/net/`): paso fijo, comandos numerados,
   simulación del personaje sin dependencias de Three.js. Falta la sala de Colyseus en
   Node y la reconciliación.

## 9. Convenciones del repositorio

- **Código y comentarios en inglés**; documentación y mensajes de interfaz **en castellano**.
- **JavaScript, no TypeScript** (restricción explícita del proyecto). Tipos con JSDoc.
- Constantes de ajuste en `src/config/game.config.js`, nunca sueltas por el código.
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
