# AFTERMAP — Arquitectura

> **Nota (diciembre de 2026):** AFTERMAP pasó de juego de supervivencia a tycoon de
> gestión municipal ([04-diseno-tycoon.md](04-diseno-tycoon.md)). Se retiraron la física
> (Rapier), el controlador de personaje y la costura de red (`src/net/`). Lo que este
> documento dice de ellos es historia: se conserva por el razonamiento, no describe el
> código actual.

## Las cinco capas

```
┌─────────────────────────────────────────────────────────────┐
│ 2. GEOGRAFÍA (Node, offline)                                │
│    Geofabrik / Overpass / sintético → entidades → chunks    │
│    tools/  ·  salida: public/world/                         │
└─────────────────────────────┬───────────────────────────────┘
                              │ ficheros estáticos (manifest + regiones)
┌─────────────────────────────▼───────────────────────────────┐
│ NAVEGADOR                                                   │
│                                                             │
│  ┌────────────────┐ bytes a pedir  ┌──────────────────────┐ │
│  │ chunk-manager  │ ─────────────► │ chunk-worker (2-4)   │ │
│  │ (qué existe    │ ◄───────────── │ Range, gzip, decode, │ │
│  │  ahora mismo)  │  typed arrays  │ geometry-builder     │ │
│  └───┬────────┬───┘                └──────────────────────┘ │
│      │        │                                             │
│      ▼        ▼                                             │
│  ┌────────┐  ┌──────────┐    ┌──────────┐   ┌─────────────┐ │
│  │ 1.     │  │ 3.       │    │ 5. UI    │   │ 4. net      │ │
│  │ RENDER │  │ FÍSICA   │    │ HUD,     │   │ transporte  │ │
│  │ three  │  │ Rapier   │    │ minimapa │   │ (local hoy) │ │
│  └────────┘  └──────────┘    └──────────┘   └─────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

La regla que lo sostiene: **la cartografía no llega viva al runtime**. El juego recibe
polígonos ya proyectados a metros; no sabe qué es un `way`, un `tag` ni la ODbL.

## El orden de un frame

```
fixedUpdate(1/60 s)            render(alpha, dt)
  1 entrada  → comando          1 interpolar jugador entre ticks
  2 comando  → transporte       2 cámara (seguimiento, giro, zoom amortiguados)
  3 intención → personaje       3 sol: la caja de sombras sigue al jugador
  4 physics.step()              4 streaming: pedir / construir / tirar chunks
  5 leer posición resuelta      5 HUD y minimapa
  6 publicar snapshot           6 renderer.render()
```

El bucle (`src/engine/loop.ts`) acumula tiempo y ejecuta tantos pasos fijos como quepan,
con un tope por frame para que una pestaña en segundo plano no intente recuperar minutos.
El sobrante se pasa como `alpha` al render, que interpola la posición del jugador.

Esto no es cosmética: un servidor autoritativo correrá exactamente este ritmo, y la
predicción en cliente solo funciona si ambos lados coinciden.

## Anclaje al suelo

El controlador de personaje de Rapier informa de que está en el suelo y, aun así, deja pasar
todo el movimiento descendente que se le pide: la cápsula se va metiendo en el terreno tick
tras tick y solo se detiene medio metro por debajo. Además, su *nudge* por defecto (1e-4 a lo
largo de cada normal de contacto) se acumula sobre un suelo horizontal y hace que el
personaje ascienda unos 6 mm/s hasta perder el contacto y caer.

`src/physics/character.ts` resuelve las dos cosas:

- `setNormalNudgeFactor(0)`: nuestra colisión es suelo plano más muros verticales, donde no
  hay rincones en los que quedarse encajado.
- **Anclaje por rayo**: tras resolver el movimiento, un rayo hacia abajo (excluyendo la
  propia cápsula) dice dónde está el suelo. El personaje nunca baja de ahí, y cuando está
  apoyado se asienta exactamente en esa altura en vez de flotar el offset del controlador.
  Cuesta un rayo por tick y hace que la altura de reposo sea exacta y reproducible, lo cual
  importa de cara al servidor autoritativo.
- `snapToGround` acotado a 0,1 m: ese rayo parte de dentro del suelo cuando la cápsula ya lo
  toca, no encuentra nada y aplica la distancia completa. Con 0,4 m eso lanzaba al personaje
  medio metro bajo tierra de un solo tick.
- El empuje descendente mientras está apoyado es de 0,1 m/s, muy por debajo del offset del
  controlador por tick: lo justo para mantener el contacto sin clavarse.

Las capas planas (suelo, agua, áreas, viales) se dibujan entre 0 y 3 cm, para que los pies no
queden visualmente hundidos en el asfalto.

## Ciclo de vida de un chunk

```
ausente → en cola → descargando → construyendo (worker) → subiendo (1/frame) → listo
                                                                              ↓
                                                        con colisión  ←→  sin colisión
                                                                              ↓
                                                                          destruido
```

Tres radios, en `src/config/game.config.ts`:

| Radio | Valor | Qué controla |
|---|---|---|
| `LOAD_RADIUS` | 3 chunks | Lo que se dibuja |
| `PHYSICS_RADIUS` | 1 chunk | Lo que tiene colisionadores |
| `UNLOAD_RADIUS` | 5 chunks | Histéresis: pasear por un borde no provoca descargas constantes |

El coste de física **no crece con el mundo**, crece con el radio activo. Lo mismo vale para
el render: el número de draw calls depende del radio, no del tamaño de la ciudad.

## Qué hace el worker

El gestor de chunks solo decide qué bytes hacen falta (la tabla de cada región dice dónde
está cada chunk) y se lo encarga a un worker: este hace la petición HTTP Range al paquete
de región, descomprime el gzip, decodifica y construye la geometría. Varios chunks
contiguos de una fila viajan en una petición, y una petición cuyos chunks ya no hacen
falta se cancela. Por chunk devuelve, en un mensaje con buffers transferidos (sin copia):

| Salida | Para qué |
|---|---|
| `buildingTiles` | por tesela de 64 m: malla completa, malla simplificada (LOD) y su mapa triángulo → edificio |
| `roads` | cintas planas de los viales |
| `areas` | suelo del chunk, agua, parques, pavimento |
| `collision` | trimesh de muros para Rapier |
| `meta` | id, uso, altura y plantas de cada edificio |
| `minimap` | caja envolvente de cada edificio, para dibujar el minimapa |
| `map` | calles, áreas y plantas de edificios en 2D, para el minimapa |

Viales y áreas son una malla por chunk; los edificios, una por tesela de 64 m, para que
el descarte por cámara y por sombra no dibuje chunks enteros de los que solo se ve una
esquina. Son decenas de draw calls, no uno por edificio. El color viaja en los vértices,
así que todas las teselas comparten programa de shader (cada una clona el material solo
para poder desvanecerse sola).

## La costura del multijugador

`src/net/transport.ts` define la interfaz; `local-transport.ts` la implementa en bucle
cerrado. Lo que ya está en su sitio:

- la entrada es un **comando numerado** (`seq`), no una lectura del teclado desde el juego,
- la simulación del personaje (`src/physics/character.ts`) no importa Three.js ni toca el
  DOM: entra velocidad deseada, sale posición,
- los snapshots son datos planos.

Lo que falta el día que entre Colyseus: una sala en Node que ejecute la misma simulación,
reconciliación por `ackSeq` y reproducción de los comandos posteriores, e interpolación de
las entidades remotas.

## Convenios

- **Ejes**: Y arriba, +X este, +Z sur. El norte es −Z.
- **Unidades**: metros. Siempre. La conversión a grados vive solo en
  `src/shared/projection.ts`.
- **Origen**: el punto geográfico de `config/world.config.json`, que el pipeline escribe en
  el manifiesto y el cliente lee de ahí.
- **Chunks**: cuadrados de 256 m indexados por `cx_cz`, con `cx = floor(x / 256)`.
