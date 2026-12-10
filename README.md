# AFTERMAP

Tycoon de gestión municipal en 3D en el navegador sobre cartografía real. Eres el alcalde
o la alcaldesa de un municipio real de Cantabria, con sus edificios, calles y relieve
reales, vistos con cámara isométrica.

**Sin instalación de cliente**: se ejecuta en el navegador, que necesita la **aceleración
por hardware activada** (sin ella va por debajo de 30 fps; el juego lo avisa al arrancar y
el panel `F3` lo indica en la fila GPU).

El mundo es **Cantabria entera**, con su **relieve** real, de la costa a los 2.581 m de
los Picos de Europa: 109.177 edificios reales de OpenStreetMap en 82.763 chunks que se
cargan según mueves la cámara. Cada uno de sus 102 municipios lleva su **término
municipal** y su **censo** de edificios.

> ¿Retomas el proyecto sin contexto? Empieza por **[HANDOFF.md](HANDOFF.md)**: qué hay,
> por qué está así, las trampas que ya costaron caras y qué viene después. El diseño del
> juego está en **[docs/04-diseno-tycoon.md](docs/04-diseno-tycoon.md)**.

## Arrancar

```bash
npm install
npm run world:cantabria   # genera el mundo: Cantabria (obligatorio; la primera vez descarga también el Catastro)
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
| `W A S D` / flechas | Desplazar el mapa (relativo a la cámara) |
| `Shift` | Desplazar más rápido |
| Arrastrar con el ratón | Desplazar el mapa |
| Clic en el minimapa | Llevar la cámara a ese punto del término |
| Clic izquierdo | Ficha del edificio (uso, plantas, superficie, vecinos, servicios cerca) o de una obra |
| `Espacio` | Pausar o reanudar el tiempo |
| `1` – `3` | Velocidad ×1, ×2, ×4 |
| `Q` / `E` | Girar la cámara en pasos de 90° |
| Rueda, `+` / `-` | Zoom |
| `P` | Presupuesto: ingresos, gastos y resultado del año |
| `I` / `O` / `U` | Impuestos, servicios y deuda |
| `K` | Quejas de los vecinos: las cartas que llegan y lo que más quejas da |
| `B` | Construir: elegir un equipamiento y su sitio |
| `R` / `Shift+R` | Girar la obra que colocas 15° |
| Clic derecho | Cancelar la obra que colocas |
| `L` | Capas: cobertura de todos los servicios, de cada uno, estado de los edificios, ninguna |
| `Esc` | Cerrar la ficha, la hacienda, la ayuda o cancelar la obra |
| `F1` | Ver los controles (pausa el tiempo) |
| `F3` | Datos técnicos: fps, chunks, GPU, posición |
| `F4` | Activar o desactivar sombras |

## El juego

Al abrir el juego eliges en un **mapa de Cantabria con un punto por municipio** (a escala
de su población) cuál gobernar, escribes tu nombre y eliges si eres **alcalde o
alcaldesa**. Solo salen los municipios de **5.000 habitantes o más**, de Santander a
Marina de Cudeyo. Si tienes partida guardada, la misma pantalla te deja continuarla;
empezar otra la borra (lo pide confirmar).

Hoy están las **fases 1 a 3** del diseño ([docs/04-diseno-tycoon.md](docs/04-diseno-tycoon.md)):

- **Tomas posesión en junio de 2027**, tras las municipales, y la cámara empieza sobre el
  ayuntamiento. El tiempo corre (un mes dura medio minuto a ×1) y se puede pausar.
- **Tu término municipal** es el real: fuera de él todo se ve apagado y su límite se
  dibuja con una línea dorada. La cámara no sale de él.
- **La población es la del INE** (vía OpenStreetMap) y se reparte entre las viviendas
  reales según su superficie construida: cada edificio tiene sus vecinos.
- **Cada edificio tiene ficha**: su uso, plantas, superficie, el IBI que paga y, si es un
  servicio público que OSM conoce, cuál (ayuntamiento, colegio, centro de salud...).
- **Las cuentas del ayuntamiento** se liquidan cada mes, con números del orden de los de
  un ayuntamiento español real (~800 € por habitante y año). Ingresas el **IBI**, el
  impuesto de **vehículos**, el **IAE** de las empresas, las **tasas** de basura y agua y
  la participación en los tributos del Estado y de Cantabria. Pagas los **servicios que
  la ley exige** a tu municipio según su población (Ley 7/1985, art. 26): de alumbrado y
  agua para todos a transporte urbano desde 50.000 habitantes.
- **Tú decides**: los impuestos (las ordenanzas fiscales rigen desde el 1 de enero), cómo
  se presta cada servicio y la deuda (préstamos hasta el límite legal y amortizaciones).
  Cada servicio se gestiona con decisiones reales: días de recogida de basura,
  contenedores, agentes de policía por 1.000 habitantes, horas que se encienden las
  farolas, minutos entre autobuses… Cambiar el alumbrado a LED es una inversión que luego
  abarata la factura. El gasto cambia al momento, pero **la calidad sigue poco a poco**:
  un servicio recortado se deteriora en meses, recuperarlo lleva más, y las quejas avisan
  antes de que los vecinos se vayan. Cada mes llegan **cartas de vecinos** (`K`) sobre lo
  que peor funciona, firmadas desde una casa real del mapa: «Ver en el mapa» lleva a ella
  y «Ajustar» abre ese servicio. Los servicios que funcionan mal o los impuestos altos
  espantan vecinos; lo contrario los atrae, y la población cambia mes a mes.
- **Cada 31 de diciembre se cierra el ejercicio** con su informe. Dos años seguidos con la
  caja en negativo y el Gobierno de Cantabria **interviene** el ayuntamiento: fin de la
  partida.
- **Construyes equipamientos** (`B`): colegio, polideportivo, biblioteca, centro cívico,
  parque, parque infantil, pista polideportiva, skatepark, residencia, punto limpio,
  aparcamiento, vivienda protegida y polígono industrial. Se colocan sobre suelo libre de tu término (ni edificios, ni calles, ni
  vías del tren, ni agua, ni demasiada pendiente); la silueta se pone verde o roja y dice
  por qué. Las obras duran meses y se pagan mes a mes; luego cuestan su mantenimiento.
- **Mejoras de edificios**, desde la ficha de cada uno (clic). Cada edificio tiene su año
  de construcción (del Catastro) y envejece con la partida; a los 50 años **necesita
  rehabilitación**, como en la inspección técnica real.
  - **Edificios municipales** (ayuntamiento, colegios públicos, bibliotecas,
    polideportivos, centros cívicos...): **rehabilitar fachada y cubierta** ahorra
    energía cada año, y un equipamiento envejecido llega a menos vecinos hasta que se
    rehabilita. También se pueden **ampliar** (piscina cubierta, aulas y comedor, sala de
    estudio, centro de día, zona infantil): llegan más lejos, cuestan más de mantener, y
    la ficha dice a cuántos vecinos sin ese servicio llegaría.
  - **Viviendas**: **ayudas a la rehabilitación** para un edificio de más de 40 años o
    para toda la zona (200 m). Los vecinos valoran el estado de sus casas: un parque de
    viviendas que envejece hace perder población poco a poco.
  - Los centros de salud, los institutos o los colegios concertados no son del
    ayuntamiento: la ficha lo dice y no ofrece obras.
- **Parques, parques infantiles, pistas, boleras, skateparks y aparatos de gimnasia** de
  OpenStreetMap ya cuentan: cada uno tiene su icono en el mapa (clic para ver su ficha) y
  da zonas verdes o deporte a los vecinos de alrededor, a menos distancia que un
  polideportivo. Se pueden mejorar una vez: renovar los juegos infantiles, cubrir una
  pista, ampliar un skatepark, completar un circuito de aparatos... Los que están dentro
  de un colegio, los privados y las pistas de tenis o pádel de club no cuentan.
- **Cobertura y satisfacción** (`L`): cada servicio llega a un radio. La capa colorea el
  término según los servicios que cada casa tiene cerca, y la ficha de cada vivienda dice
  cuáles. Si la satisfacción sube, el pueblo atrae vecinos. La última capa colorea los
  edificios por su edad, de rojo (viejo) a verde (nuevo o rehabilitado).
- **El minimapa** muestra el término entero con sus edificios por uso, tus obras y el
  trozo que ves; con la capa de cobertura activa, colorea las casas como ella.
- **La partida se guarda sola** en el navegador; al volver sigues donde lo dejaste.

Viene después la política (aprobación vecinal y elecciones cada cuatro años).

## Stack

| Capa | Tecnología |
|---|---|
| Render | [Three.js](https://threejs.org) (MIT) |
| Geografía | Pipeline propio en Node, sin dependencias, sobre GeoJSON / OSM |
| Lenguaje | TypeScript en modo estricto (solo comprobación de tipos; nada se compila a mano) |
| Build | [Vite](https://vite.dev) (MIT) |
| Interfaz | DOM + CSS, sin framework |
| Servidor | Ninguno: un jugador, partida guardada en el navegador |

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
el extracto `.osm.pbf` de Geofabrik se lee con un lector propio, los edificios se
descargan del Catastro (servicio INSPIRE, un ZIP por municipio, guardados en
`data/raw/catastro/`), y la frontera
administrativa de la región, sacada del propio extracto, recorta el mundo: nada existe
fuera de ella. Del mismo extracto salen los 102 municipios, con su término y un censo de
sus edificios (`public/world/municipalities/<INE>.json`). Las otras fuentes usan
[config/world.config.json](config/world.config.json) (Torrelavega, con su río).

> La ciudad sintética existe porque un proxy corporativo, un límite de uso de Overpass o un
> portátil sin red no deben impedir que el juego arranque. Produce **las mismas entidades**
> que OSM y pasa por la misma proyección, troceado y render: nada aguas abajo sabe de dónde
> vinieron los datos.

Detalle del pipeline en [docs/03-pipeline-geografico.md](docs/03-pipeline-geografico.md).

## Estructura

```
config/            configuración del pipeline (zona, origen, tamaño de chunk, agua)
tools/             pipeline geográfico (Node, offline): chunks, municipios y su censo
public/world/      salida del pipeline: manifest.json, regiones y censos (no versionado)
src/
  config/          constantes de ejecución (streaming, cámara, tiempo, término)
  shared/          código que comparten pipeline y cliente (proyección, chunks, tipos)
  engine/          renderizador, cámara isométrica, bucle de paso fijo, entrada
  world/           streaming de chunks, worker de geometría, materiales, máscara del término,
                   mapa de ocupación, equipamientos en 3D, capa de cobertura
  game/            ensamblado, municipio y censo, calendario, economía, obras, cobertura,
                   colocación, guardado
  ui/              HUD, hacienda, construir y obras, minimapa, pantalla de inicio, estilos
docs/              decisión tecnológica, arquitectura, pipeline, diseño del tycoon
```

## Rendimiento

Decisiones que mantienen el coste plano al crecer el mundo:

- **Mallas fusionadas, no un draw call por edificio**: viales y áreas, una malla por
  chunk; edificios, una por tesela de 64 m, para que la cámara y las sombras descarten lo
  que no ven. El color va en los vértices.
- **LOD por zoom**: con la cámara alejada, los edificios se dibujan con las huellas
  simplificadas (la mitad de triángulos, sin diferencia visible a esa escala).
- **Geometría en Web Workers**: extruir cientos de huellas nunca bloquea el hilo que dibuja.
- **El término municipal es una textura**: atenuar lo de fuera cuesta una lectura de
  textura por píxel, nada por chunk.
- **La simulación trabaja con el censo**, no con los chunks cargados: no depende de lo que
  la cámara tenga a la vista.

## Licencias y atribución

Código propio. Dependencias: Three.js (MIT), Vite (MIT).
Iconos del HUD: [game-icons.net](https://game-icons.net), de Lorc, Delapouite y otros
autores, con licencia [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); el juego
los cita en la hoja de controles (`F1`).
Si se usan datos de OpenStreetMap, la ODbL exige atribución: el HUD muestra la que indique
`config/world.config.json`. Edificios de Cantabria: Dirección General del Catastro (uso
libre citando la fuente).
