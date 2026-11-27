# AFTERMAP

Videojuego 3D en navegador sobre cartografía real. Cámara isométrica, mundo troceado en
chunks que se cargan progresivamente, personaje con colisiones, y una base preparada para
multijugador persistente.

**Sin instalación de cliente**: se ejecuta en el navegador.

## Stack

| Capa | Tecnología |
|---|---|
| Render | [Three.js](https://threejs.org) (MIT) |
| Geografía | Pipeline propio en Node, sin dependencias, sobre GeoJSON / OSM |
| Física | [Rapier](https://rapier.rs) WASM (Apache-2.0) |
| Build | [Vite](https://vite.dev) (MIT), JavaScript ESM + JSDoc |
| Interfaz | DOM + CSS, sin framework |
| Servidor | Nada todavía; interfaz de transporte preparada (Node + Colyseus) |

El porqué de cada elección, las alternativas descartadas y las limitaciones asumidas están
en [docs/01-decision-tecnologica.md](docs/01-decision-tecnologica.md).

## Arrancar

```bash
npm install
npm run world:demo   # genera el mundo (obligatorio la primera vez)
npm run dev          # http://localhost:5173
```

El juego **no arranca sin mundo**: `public/world/` no está versionado porque es salida
generada. Si falta, la pantalla de carga lo dice.

### Controles

| Tecla | Acción |
|---|---|
| `W A S D` / flechas | Moverse (relativo a la cámara) |
| `Shift` | Correr |
| `Espacio` | Saltar |
| `Q` / `E` | Girar la cámara en pasos de 90° |
| Rueda, `+` / `-` | Zoom |
| Clic | Inspeccionar un edificio (id, uso, altura, plantas) |
| `F3` | Activar o desactivar sombras |

## El mundo

El pipeline convierte cartografía en geometría de juego **antes** de ejecutar nada en el
navegador. Tres fuentes, una única salida:

```bash
npm run world:demo                                    # ciudad sintética determinista
npm run world:osm                                     # descarga de Overpass (OpenStreetMap)
npm run world:file -- --input data/raw/ciudad.json    # JSON de Overpass ya descargado
```

La zona, el origen geográfico y el tamaño de chunk se configuran en
[config/world.config.json](config/world.config.json). Por defecto, Santander.

> La ciudad sintética existe porque un proxy corporativo, un límite de uso de Overpass o un
> portátil sin red no deben impedir que el juego arranque. Produce **las mismas entidades**
> que OSM y pasa por la misma proyección, troceado y render: nada aguas abajo sabe de dónde
> vinieron los datos.

Detalle del pipeline en [docs/03-pipeline-geografico.md](docs/03-pipeline-geografico.md).

## Estructura

```
config/            configuración del pipeline (zona, origen, tamaño de chunk)
tools/             pipeline geográfico (Node, offline)
public/world/      salida del pipeline: manifest.json + chunks (no versionado)
src/
  config/          constantes de ejecución (streaming, cámara, jugador, render)
  shared/          código que comparten pipeline y cliente (proyección, chunks)
  engine/          renderizador, cámara isométrica, bucle de paso fijo, entrada
  world/           streaming de chunks, worker de geometría, materiales, paleta
  physics/         mundo Rapier y controlador de personaje
  game/            ensamblado y jugador
  net/             interfaz de transporte (hoy local, mañana Colyseus)
  ui/              HUD, minimapa, estilos
docs/              decisión tecnológica, arquitectura, pipeline
```

## Rendimiento

Decisiones que mantienen el coste plano al crecer el mundo:

- **Un draw call por capa y chunk**: edificios, viales y áreas se fusionan en una sola malla
  cada uno; el color va en los vértices, así que todo el mundo comparte tres materiales.
- **Geometría en Web Workers**: extruir cientos de huellas nunca bloquea el hilo que dibuja.
- **Tres radios independientes**: lo que se dibuja (3 chunks), lo que tiene colisión
  (1 chunk) y lo que se conserva en memoria (5 chunks).
- **Subida a GPU limitada por frame** para que la carga no provoque tirones.
- **Paso fijo a 60 Hz** con interpolación en el render.

Medidas en ejecución (ciudad demo, 4.282 edificios, 152 chunks): ~30 draw calls,
~28.000 triángulos y ~1 ms de CPU por frame con 49 chunks cargados.

## Licencias y atribución

Código propio. Dependencias: Three.js (MIT), Rapier (Apache-2.0), Vite (MIT).
Si se usan datos de OpenStreetMap, la ODbL exige atribución: el HUD muestra la que indique
`config/world.config.json`.
