# AFTERMAP — Pipeline geográfico

Convierte cartografía en geometría de juego. Se ejecuta en Node, **fuera** del navegador, y
no tiene ninguna dependencia: Node 18+ trae `fetch`, y la proyección, el troceado y el
recorte son unas 300 líneas propias.

```bash
npm run world:cantabria                             # extracto de Geofabrik + frontera (el juego)
npm run world:demo                                  # ciudad sintética determinista
npm run world:osm                                   # descarga de Overpass
npm run world:file -- --input data/raw/ciudad.json  # JSON de Overpass local
node tools/build-world.ts --source pbf --input x.osm.pbf --config ...   # PBF local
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

**Extracto regional** (`--source geofabrik` / `pbf`, `tools/lib/pbf-reader.ts`). Para una
región entera Overpass no sirve: la consulta sería enorme y abusaría de la instancia
pública. Geofabrik publica extractos diarios por región en formato PBF; el pipeline
descarga el de la configuración una vez a `data/raw/` (bórralo para actualizarlo) y lo lee
con un lector propio sin dependencias (protobuf y zlib a mano). Tres pasadas, en el orden
en que PBF guarda los datos: relaciones útiles y sus vías miembro, vías útiles y sus nodos,
y por último las coordenadas de exactamente esos nodos, en arrays tipados ordenados y
buscados por bisección. Cantabria: 4,4 millones de nodos, 320.000 vías, ~3 s. Los
elementos salen con la misma forma que `out geom` de Overpass, así que la conversión es
la misma. El filtro (`isWantedWay`, `isWantedRelation`) replica la consulta de Overpass;
deja fuera `building:part`, que el catastro usa para cada bloque de plantas.

**Frontera** (`tools/lib/boundary.ts`, `"boundary"` en la configuración): la relación
administrativa del extracto (para Cantabria, `admin_level=4`). Sus vías se cosen en
anillos y se proyectan; luego cada celda de chunk se clasifica como dentro, frontera o
fuera (las de frontera, recorriendo el contorno; las de dentro, por su centro), y en las de
frontera el contorno se recorta a la celda para dar el suelo con la forma de la costa
(primero por filas, para no recortar un anillo de 38.000 vértices contra cada celda).

**Overpass** (`tools/lib/overpass.ts`): una consulta por caja envolvente con `out geom`,
que trae las coordenadas de los nodos en línea y evita una segunda resolución. Ante
429/502/503/504 (instancia pública saturada) reintenta con espera creciente. Si la red o
un proxy lo impiden, el error lo dice y propone descargar el JSON a mano y usar
`--source file`.

**Conversión** (`tools/lib/osm-to-features.ts`): los miembros de una relación se cosen
en anillos cerrados y cada anillo interior se asigna al exterior que lo contiene. Se
descarta lo que no está a pie de calle (túneles, `location=underground`, `layer<0`) y
los tejados sobre pilares (`building=roof|carport`). Las plazas `highway=* area=yes`
pasan a área pavimentada.

**Generador sintético** (`tools/lib/synthetic-city.ts`): retícula de calles con jitter
determinista, manzanas subdivididas en parcelas por bisección recursiva, alturas por
distancia al centro, patios interiores, parques y una línea de costa ondulada. Emite las
**mismas entidades en grados** que OSM: a partir de ahí, el pipeline no distingue.

### 2. Normalización

`tools/lib/osm-to-features.ts` traduce etiquetas OSM a semántica de juego:

- `building` → uso (residencial, comercial, industrial, dotacional) y altura, de `height`,
  de `building:levels × 3,2 m`, o por tipología si no hay nada.
- `highway` → tipo de vial y anchura (de `width` o de la tabla de `config/`).
- `natural=water`, `leisure=park`, `landuse=…`, `amenity=parking` → áreas.

### 3. Proyección

`src/shared/projection.ts`, compartido con el cliente para que no puedan divergir. Plano
tangente local (ENU) anclado a un origen, aproximación equirectangular:

```
x =  (lon − lon₀) · cos(lat₀) · R · π/180      (este)
z = −(lat − lat₀) · R · π/180                  (sur)
```

Exacta en el origen, submétrica hasta unas decenas de kilómetros. Para un mundo mucho mayor
habría que trabajar por regiones con origen propio.

### 4. Troceado

`tools/lib/chunker.ts`, con una regla distinta por tipo de entidad:

| Entidad | Regla | Por qué |
|---|---|---|
| Edificios | al chunk de su centroide | son pequeños; partirlos no compensa |
| Viales | densificados y cortados en tramos por chunk | una avenida de dos puntos cruza media ciudad; sin densificar caería entera en el chunk de su punto medio |
| Áreas | recortadas contra cada chunk (Sutherland-Hodgman) | el mar es mayor que un chunk: asignarlo por centroide lo haría desaparecer al descargarse ese chunk |

### Relieve

Con `"elevation"` en la configuración (Cantabria), `tools/lib/elevation.ts` descarga las
teselas Terrarium que cubren el mundo (una vez, a `data/raw/terrarium/`; cada píxel codifica
metros como R·256 + G + B/256 − 32768) y las muestrea con interpolación bilineal. Cada chunk
recibe una rejilla de `samples`×`samples` alturas (9×9: una cada 32 m), redondeadas al
decímetro y con 0 m como mínimo, porque junto a la costa el dato baja al fondo del mar. El
códec las guarda como diferencias en *varint* (formato v4). El mundo sintético no tiene
relieve.

### Salida

```
public/world/
  manifest.json            origen, tamaño de chunk, límites, punto de aparición, regiones,
                           frontera simplificada
  regions/<rx>_<rz>.pack   16×16 chunks: tabla de posiciones + cada chunk en gzip
                           (src/shared/region-pack.ts)
```

Con una frontera, solo se escriben chunks de tierra, pero todos los de tierra, también los
vacíos; y en los que cruza la frontera, el suelo son áreas de tipo `land` con la forma de
la tierra. El juego lee la tabla de cada región con una petición HTTP Range y después pide
solo los bytes de los chunks que necesita.

Los chunks son binarios: coordenadas en centímetros enteros relativos a la esquina del
chunk, como diferencias entre vértices consecutivos en *varint* zigzag, y una tabla de
cadenas. Es sin pérdida (el pipeline ya redondea al centímetro), ocupa ~37 % del JSON y se
decodifica en el worker. Con `--format json` se escriben en JSON legible, para depurar; el
campo `format` del manifiesto le dice al juego cuál leer.

El punto por defecto del manifiesto (`spawn`) es el vértice de vial más cercano al origen
del mundo; hoy solo lo usa la ciudad sintética para centrar su único municipio.

### Municipios y censo

Del extracto salen también las relaciones administrativas de nivel 8 con código INE: los
municipios (`findMunicipalities` en `tools/build-world.ts`). Para cada uno,
`tools/lib/census.ts` reparte los edificios ya troceados por el centro de su huella y
escribe `public/world/municipalities/<INE>.json`: el término simplificado a 4 m y el censo
por columnas (id de OSM, uso, huella, plantas, centro, nombres y servicios públicos que
alberga, sacados de `amenity`, `building` y `leisure` por `facilityOf`). El manifiesto
lista los municipios con su población y su caja, sin término ni censo. La población es la
etiqueta `population` de OSM; si falta, se estima por superficie de vivienda con la
densidad de los municipios que sí la tienen. Un mundo sin municipios (la ciudad sintética)
sale como un único municipio, `mundo`, con la caja del mundo como término.

## Lo que falta

- **Relieve más fino.** Hoy es Terrarium (~28 m) en una rejilla de 32 m por chunk; un MDT
  de 5 m del IGN daría taludes y escalones, con más datos por chunk.
- **Puentes.** Los viales siguen el terreno: un puente baja al fondo del valle.
- **Huecos en áreas.** Las áreas (agua, parques) se quedan con su anillo exterior: una
  isla en un estanque se pinta como agua.
- **Aceras y mobiliario.** Requieren offsets de polígono: ahí es donde entraría Turf.js.
- **Servicios en nodos.** El censo solo mira las etiquetas del propio edificio: una
  farmacia o un consultorio mapeados como punto dentro de él no cuentan todavía.
