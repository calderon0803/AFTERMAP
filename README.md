# AFTERMAP

Videojuego 3D de supervivencia en el navegador sobre cartografía real. Ciudad reconstruida
a partir de datos geográficos, cámara isométrica, infectados y saqueo de edificios.

**Sin instalación de cliente**: se ejecuta en el navegador, que necesita la **aceleración
por hardware activada** (sin ella va por debajo de 30 fps; el juego lo avisa al arrancar y
el panel `F3` lo indica en la fila GPU).

El mundo es **Cantabria entera**, limitada a su frontera y con su **relieve** real, de la
costa a los 2.581 m de los Picos de Europa: 109.177 edificios reales de OpenStreetMap en
82.763 chunks que se cargan según te mueves.

> ¿Retomas el proyecto sin contexto? Empieza por **[HANDOFF.md](HANDOFF.md)**: qué hay,
> por qué está así, las trampas que ya costaron caras y qué viene después.

## Arrancar

```bash
npm install
npm run world:cantabria   # genera el mundo: Cantabria (obligatorio la primera vez, ~30 s)
npm run dev               # http://localhost:5173
```

Requiere Node 22.6 o superior. Sin red, `npm run world:demo` genera una ciudad sintética
en un segundo.

El juego **no arranca sin mundo**: `public/world/` no está versionado porque es salida
generada. Si falta, la pantalla de carga lo dice.

### Controles

`F1` muestra los controles dentro del juego (se abren solos la primera vez).

| Tecla | Acción |
|---|---|
| `W A S D` / flechas | Moverse (relativo a la cámara) |
| `Shift` | Correr |
| `Espacio` | Saltar |
| `F` (mantener) | Registrar el edificio que tienes delante |
| Clic izquierdo | Atacar con el arma equipada |
| `1` – `4` | Elegir arma (cuerpo a cuerpo, pistola, escopeta, rifle) |
| `R` | Recargar desde la mochila |
| `H` | Usar vendas |
| `C` / `B` | Comer / beber |
| `I` / `Tab` | Abrir la mochila (pausa el juego) |
| `G` | Fortificar como refugio el edificio registrado que tienes delante |
| `Q` / `E` | Girar la cámara en pasos de 90° |
| Rueda, `+` / `-` | Zoom |
| Clic derecho | Inspeccionar un edificio (id, uso, altura, plantas, superficie) |
| `F1` | Ver los controles (pausa el juego) |
| `F3` | Datos técnicos: fps, chunks, GPU, posición |
| `F4` | Activar o desactivar sombras |

## El juego

Al abrir el juego eliges en un **mapa de Cantabria con un punto por municipio** (a escala
de su población) dónde empezar: apareces en una calle de su capital, con las manos vacías.
Solo salen los municipios de **5.000 habitantes o más**, de Santander a Marina de Cudeyo.
Si tienes partida guardada, la misma pantalla te deja continuarla; empezar en otro
municipio la borra (lo pide confirmar).

- **Registrar edificios** es la única forma de conseguir comida, vendas, munición y armas.
  Lo que tardas depende del edificio: **cuanto más grande, más tiempo**, desde unos seis
  segundos en un bajo pequeño hasta más de un minuto en un bloque. Moverse cancela el
  registro, y un edificio vacío no vuelve a dar nada.
- **Los infectados** vagan hasta que te ven, y entonces no paran. El ruido los atrae:
  disparar mucho, y registrar un edificio también. Cada uno lleva encima su barra de vida.
- **El minimapa** muestra calles, parques, agua y edificios a tu alrededor, con los
  infectados en rojo y tu refugio en verde.
- **Las armas**: empiezas **sin ninguna**, y hasta encontrar una pegas con los puños (poco
  daño: siete golpes por infectado). El
  tercer edificio que registres trae siempre una palanca; luego hay pistola, escopeta y
  rifle. Las de fuego gastan munición y hacen mucho ruido; la palanca es silenciosa.
- **El hambre y la sed** bajan con el tiempo, más rápido si corres. A cero te van
  quitando vida a mordiscos, como el veneno en Pokémon: come (`C`) y bebe (`B`) lo que
  encuentres. La salud no se regenera sola: fuera del refugio solo curan las vendas (`H`).
- **Un refugio**: un edificio que ya hayas registrado se puede fortificar con chatarra
  (`G`). Es el único sitio donde la salud vuelve sola, los infectados no aparecen cerca y es donde vuelves si
  caes. Se mejora hasta el nivel 3 (el último con un generador que gasta combustible), y
  una **empalizada** lo rodea: mientras aguanta, los infectados no entran y la golpean a
  ella; si se rompe, el refugio deja de protegerte hasta que la repares. `G` en el refugio
  abre su ventana.
- **La mochila funciona como en Resident Evil 2/3:** 8 huecos para empezar, ampliables
  con riñoneras hasta 20. Un montón de un objeto ocupa uno (4 latas, 30 balas...) y las
  armas también: la escopeta y el rifle, dos. Lo que no te cabe se queda en el edificio,
  y en tu refugio hay un **baúl** sin límite para guardar lo que no quieras llevar. Se abre
  con su botón (abajo a la derecha), `I` o `Tab`, y **pausa el juego**: ahí usas, empuñas,
  recargas, guardas o tiras.
- **Las armas de fuego tienen cargador:** `R` recarga desde la mochila.
- Si caes, reapareces en tu refugio (o, si no tienes, en la calle donde empezaste) conservando la mochila.
- **La partida se guarda sola** en el navegador; al volver sigues donde lo dejaste.

## Stack

| Capa | Tecnología |
|---|---|
| Render | [Three.js](https://threejs.org) (MIT) |
| Geografía | Pipeline propio en Node, sin dependencias, sobre GeoJSON / OSM |
| Física | [Rapier](https://rapier.rs) WASM (Apache-2.0) |
| Lenguaje | TypeScript en modo estricto (solo comprobación de tipos; nada se compila a mano) |
| Build | [Vite](https://vite.dev) (MIT) |
| Interfaz | DOM + CSS, sin framework |
| Servidor | Nada todavía; interfaz de transporte preparada (Node + Colyseus) |

El porqué de cada elección, las alternativas descartadas y las limitaciones asumidas están
en [docs/01-decision-tecnologica.md](docs/01-decision-tecnologica.md).

## El mundo

El pipeline convierte cartografía en geometría de juego **antes** de ejecutar nada en el
navegador. Varias fuentes, una única salida:

```bash
npm run world:cantabria                               # extracto regional de Geofabrik: Cantabria
npm run world:demo                                    # ciudad sintética determinista
npm run world:osm                                     # descarga de Overpass (OpenStreetMap)
npm run world:file -- --input data/raw/ciudad.json    # JSON de Overpass ya descargado
```

El mundo del juego es Cantabria ([config/cantabria.config.json](config/cantabria.config.json)):
el extracto `.osm.pbf` de Geofabrik se lee con un lector propio, y la frontera
administrativa de la región, sacada del propio extracto, recorta el mundo: nada existe
fuera de ella y el jugador no puede cruzarla. Las otras fuentes usan
[config/world.config.json](config/world.config.json) (Torrelavega, con su río).

> La ciudad sintética existe porque un proxy corporativo, un límite de uso de Overpass o un
> portátil sin red no deben impedir que el juego arranque. Produce **las mismas entidades**
> que OSM y pasa por la misma proyección, troceado y render: nada aguas abajo sabe de dónde
> vinieron los datos.

Detalle del pipeline en [docs/03-pipeline-geografico.md](docs/03-pipeline-geografico.md).

## Estructura

```
config/            configuración del pipeline (zona, origen, tamaño de chunk, agua)
tools/             pipeline geográfico (Node, offline)
public/world/      salida del pipeline: manifest.json + chunks (no versionado)
src/
  config/          constantes de ejecución (streaming, cámara, jugador, zombis, saqueo)
  shared/          código que comparten pipeline y cliente (proyección, chunks)
  engine/          renderizador, cámara isométrica, bucle de paso fijo, entrada
  world/           streaming de chunks, worker de geometría, materiales, paleta
  physics/         mundo Rapier y controlador de personaje
  game/            ensamblado, jugador, avatar, zombis, saqueo, inventario, objetos
  net/             interfaz de transporte (hoy local, mañana Colyseus)
  ui/              HUD, minimapa, estilos
docs/              decisión tecnológica, arquitectura, pipeline
```

## Rendimiento

Decisiones que mantienen el coste plano al crecer el mundo:

- **Mallas fusionadas, no un draw call por edificio**: viales y áreas, una malla por
  chunk; edificios, una por tesela de 64 m, para que la cámara y las sombras descarten lo
  que no ven. El color va en los vértices. La horda entera es otra llamada más, mediante
  instanciado, y solo dibuja los infectados vivos; sus barras de vida, otra.
- **LOD por zoom**: con la cámara alejada, los edificios se dibujan con las huellas
  simplificadas (la mitad de triángulos, sin diferencia visible a esa escala).
- **Geometría en Web Workers**: extruir cientos de huellas nunca bloquea el hilo que dibuja.
- **Tres radios independientes**: lo que se dibuja (3 chunks), lo que tiene colisión
  (1 chunk) y lo que se conserva en memoria (5 chunks).
- **Zombis sin cuerpos de física**: andan sobre suelo plano y resuelven muros contra las
  cajas de los edificios que el streaming ya tiene en memoria.
- **Paso fijo a 60 Hz** con interpolación en el render.

Medidas en ejecución (Torrelavega, 4.476 edificios, 330 chunks, ~20 infectados, 49 chunks
cargados): 77–177 draw calls según el zoom, ~36.000–43.000 triángulos por frame sombras
incluidas y ~1,5 ms de CPU por frame.

## Licencias y atribución

Código propio. Dependencias: Three.js (MIT), Rapier (Apache-2.0), Vite (MIT).
Iconos del HUD: [game-icons.net](https://game-icons.net), de Lorc, Delapouite y otros
autores, con licencia [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); el juego
los cita en la hoja de controles (`F1`).
Si se usan datos de OpenStreetMap, la ODbL exige atribución: el HUD muestra la que indique
`config/world.config.json`.
