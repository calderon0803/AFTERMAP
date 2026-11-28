# AFTERMAP — Pipeline geográfico

Convierte cartografía en geometría de juego. Se ejecuta en Node, **fuera** del navegador, y
no tiene ninguna dependencia: Node 18+ trae `fetch`, y la proyección, el troceado y el
recorte son unas 300 líneas propias.

```bash
npm run world:demo                                  # ciudad sintética determinista
npm run world:osm                                   # descarga de Overpass
npm run world:file -- --input data/raw/ciudad.json  # JSON de Overpass local
```

## Etapas

```
 fuente                 normalización            proyección           troceado
┌──────────┐          ┌───────────────┐        ┌──────────┐        ┌──────────────┐
│ Overpass │─────────►│ edificios     │───────►│ WGS84    │───────►│ chunks 256 m │
│ fichero  │          │ viales        │        │    ↓     │        │ + manifest   │
│ sintético│          │ áreas         │        │ metros   │        └──────────────┘
└──────────┘          └───────────────┘        │ (ENU)    │
                                               └──────────┘
```

### 1. Fuente

**Overpass** (`tools/lib/overpass.js`): una consulta por caja envolvente con `out geom`,
que trae las coordenadas de los nodos en línea y evita una segunda resolución. Ante
429/502/503/504 (instancia pública saturada) reintenta con espera creciente. Si la red o
un proxy lo impiden, el error lo dice y propone descargar el JSON a mano y usar
`--source file`.

**Conversión** (`tools/lib/osm-to-features.js`): los miembros de una relación se cosen
en anillos cerrados y cada anillo interior se asigna al exterior que lo contiene. Se
descarta lo que no está a pie de calle (túneles, `location=underground`, `layer<0`) y
los tejados sobre pilares (`building=roof|carport`). Las plazas `highway=* area=yes`
pasan a área pavimentada.

**Generador sintético** (`tools/lib/synthetic-city.js`): retícula de calles con jitter
determinista, manzanas subdivididas en parcelas por bisección recursiva, alturas por
distancia al centro, patios interiores, parques y una línea de costa ondulada. Emite las
**mismas entidades en grados** que OSM: a partir de ahí, el pipeline no distingue.

### 2. Normalización

`tools/lib/osm-to-features.js` traduce etiquetas OSM a semántica de juego:

- `building` → uso (residencial, comercial, industrial, dotacional) y altura, de `height`,
  de `building:levels × 3,2 m`, o por tipología si no hay nada.
- `highway` → tipo de vial y anchura (de `width` o de la tabla de `config/`).
- `natural=water`, `leisure=park`, `landuse=…`, `amenity=parking` → áreas.

### 3. Proyección

`src/shared/projection.js`, compartido con el cliente para que no puedan divergir. Plano
tangente local (ENU) anclado a un origen, aproximación equirectangular:

```
x =  (lon − lon₀) · cos(lat₀) · R · π/180      (este)
z = −(lat − lat₀) · R · π/180                  (sur)
```

Exacta en el origen, submétrica hasta unas decenas de kilómetros. Para un mundo mucho mayor
habría que trabajar por regiones con origen propio.

### 4. Troceado

`tools/lib/chunker.js`, con una regla distinta por tipo de entidad:

| Entidad | Regla | Por qué |
|---|---|---|
| Edificios | al chunk de su centroide | son pequeños; partirlos no compensa |
| Viales | densificados y cortados en tramos por chunk | una avenida de dos puntos cruza media ciudad; sin densificar caería entera en el chunk de su punto medio |
| Áreas | recortadas contra cada chunk (Sutherland-Hodgman) | el mar es mayor que un chunk: asignarlo por centroide lo haría desaparecer al descargarse ese chunk |

### Salida

```
public/world/
  manifest.json          origen, tamaño de chunk, límites, punto de aparición, índice
  chunks/<cx>_<cz>.bin   edificios, viales y áreas de ese chunk (src/shared/chunk-codec.js)
```

Los chunks son binarios: coordenadas en centímetros enteros relativos a la esquina del
chunk, como diferencias entre vértices consecutivos en *varint* zigzag, y una tabla de
cadenas. Es sin pérdida (el pipeline ya redondea al centímetro), ocupa ~37 % del JSON y se
decodifica en el worker. Con `--format json` se escriben en JSON legible, para depurar; el
campo `format` del manifiesto le dice al juego cuál leer.

El punto de aparición es el vértice de vial más cercano al origen del mundo: el jugador
empieza en una calle, no dentro de un edificio.

## Lo que falta

- **Relieve.** Hoy el terreno es plano (y = 0). El paso natural: un DEM, GDAL para
  recortarlo por chunk y un heightfield por chunk en Rapier.
- **Huecos en áreas.** Las áreas (agua, parques) se quedan con su anillo exterior: una
  isla en un estanque se pinta como agua.
- **Aceras y mobiliario.** Requieren offsets de polígono: ahí es donde entraría Turf.js.
- **Servidor de chunks.** Cuando llegue el multijugador, PostGIS puede generar los chunks
  bajo demanda en vez de servirlos como ficheros estáticos.
