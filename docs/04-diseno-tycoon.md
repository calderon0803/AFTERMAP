# AFTERMAP — Diseño del tycoon municipal

> Cambio de orientación: AFTERMAP deja de ser un juego de supervivencia y pasa a ser un
> **tycoon de gestión municipal**. El jugador es el alcalde o la alcaldesa de un municipio
> real de Cantabria, con sus edificios, calles y relieve reales.

## 1. Decisiones tomadas

| Pregunta | Decisión |
|---|---|
| Núcleo del juego | **Gestionar el pueblo real**: los edificios de OSM son el pueblo tal cual. Presupuesto, impuestos, servicios, equipamientos en solares libres, peticiones y eventos vecinales. |
| Objetivo | **Elecciones cada 4 años**: la aprobación decide la reelección; la bancarrota también acaba la partida. |
| Supervivencia | **Se elimina** (zombis, saqueo, mochila, hambre y sed, refugio, avatar, física del personaje). Queda en el historial de git. |
| Territorio | **Solo el término municipal**: fuera se ve atenuado y no se puede actuar. |

## 2. Qué se conserva y qué se va

**Se conserva** todo lo que hace único al proyecto: el pipeline geográfico (Cantabria
entera, relieve, frontera, municipios), el formato de chunks y regiones, el streaming, el
render isométrico con sus teselas y LOD de edificios, la oclusión, el minimapa, la pantalla
de inicio con el mapa de municipios, el guardado en `localStorage`, los iconos y la
inspección de edificios con clic derecho (que pasa a ser **la** interacción principal).

**Se elimina**: `zombies.ts`, `health-bars.ts`, `looting.ts`, `inventory.ts`, `items.ts`,
`stash.ts`, `needs.ts`, `shelter.ts`, `shelter-visual.ts`, `avatar.ts`, `player.ts`, el
controlador de personaje (`physics/character.ts`) y, si nada más la usa, **Rapier entero**
(la cámara libre no necesita física: `heightAt()` del terreno basta para apoyar la vista y
colocar edificios nuevos). También `src/net/`, que era la costura del multijugador de
acción y no tiene sentido en un juego de gestión de un jugador.

## 3. El bucle de juego

```
elegir municipio → tomar posesión → (cada mes) ingresos y gastos
      → decidir: presupuesto, impuestos, obras, respuesta a vecinos
      → la población crece o se va, la aprobación sube o baja
      → cada 4 años: elecciones → reelección (siguiente legislatura) o derrota
```

### Tiempo
- Calendario real desde junio de 2027 (toma de posesión tras las municipales de mayo).
- **Velocidades**: pausa, ×1, ×2, ×4 (`Espacio` pausa, `1`-`3` velocidad).
- Ajuste inicial: **1 mes = 30 s a ×1**, así que una legislatura dura 24 min a ×1 y 6 a ×4.
- La simulación avanza por **días** (paso fijo) y liquida cuentas **cada mes**; las
  decisiones grandes (presupuesto, ordenanzas fiscales) son **anuales**.

### Población
- La población inicial es **la real** (etiqueta `population` de OSM, que viene del INE).
- Se reparte entre los edificios residenciales **por su superficie construida**
  (huella × plantas): así cada vivienda real tiene vecinos, y los barrios densos pesan
  más. El censo de edificios del término lo calcula el pipeline (sección 6).
- Cada mes la población cambia según el **atractivo** del municipio (servicios,
  impuestos, empleo, vivienda libre) frente a la media de Cantabria.

### Economía (inspirada en la hacienda local española)
**Ingresos**
- **IBI** (impuesto de bienes inmuebles): tipo ajustable (0,4 %–1,1 %) sobre un valor
  catastral estimado por superficie construida y uso. Es la palanca principal.
- **IVTM** (vehículos), proporcional a la población, con coeficiente ajustable.
- **IAE e ICIO**: actividad económica (edificios comerciales e industriales) y obras.
- **Tasas**: basura y agua, que pueden cubrir o no el coste del servicio.
- **Transferencias**: participación en los tributos del Estado y del Gobierno de
  Cantabria, por habitante (no se controlan, pero dependen de la población).
- **Subvenciones**: algunas obras pueden pedirlas; llegan o no, y tarde.

**Gastos**
- **Servicios obligatorios**, según tramo de población (Ley 7/1985, art. 26): todos los
  municipios alumbrado, cementerio, recogida de basura, limpieza viaria, agua,
  alcantarillado y pavimentación; desde 5.000 habitantes además parque, biblioteca y
  tratamiento de residuos; desde 20.000 protección civil, servicios sociales, extinción
  de incendios e instalaciones deportivas; desde 50.000 transporte urbano y medio ambiente.
  Cada uno se gestiona con **decisiones en unidades reales** (días de recogida, agentes,
  horas de farolas, frecuencia del autobús...) de las que salen su coste y la calidad a la
  que tiende; la calidad real la sigue con retraso y las quejas la acompañan. Las quejas se
  leen: cada mes llegan cartas de vecinos con nombre y casa en el mapa sobre lo que peor
  funciona.
- **Personal**, **mantenimiento** de equipamientos y **obras** en curso.
- **Deuda**: se puede pedir un préstamo con límite legal (110 % de los ingresos
  corrientes). Si el remanente es negativo dos años seguidos, intervención y fin de
  partida.

### Equipamientos y obras
- Se construyen en **solares libres del término**: suelo sin edificio ni calle, dentro
  del término y con pendiente razonable. Se elige un tipo, se coloca una huella
  rectangular sobre el mapa (verde si cabe, roja si no) y empieza la obra, que tarda meses.
- Tipos iniciales: colegio (mantenimiento municipal), polideportivo, biblioteca, centro
  cívico, parque, punto limpio, aparcamiento, residencia de mayores, vivienda protegida,
  polígono industrial.
- Los **centros de salud e institutos** son del Gobierno de Cantabria: el alcalde no los
  construye, pero puede **solicitarlos cediendo un solar**; la respuesta tarda y depende
  de la población y de la relación con el Gobierno.
- Cada equipamiento tiene **radio de cobertura**: los vecinos de los edificios que quedan
  dentro están más satisfechos. Los edificios reales que OSM ya marca como colegio,
  centro de salud, biblioteca, etc. cuentan desde el principio.
- **Los edificios envejecen** desde su año de construcción real (Catastro). El
  ayuntamiento puede rehabilitar los suyos (fachada y cubierta: ahorran energía y un
  equipamiento viejo llega a menos vecinos), ampliar sus equipamientos (llegan más lejos)
  y dar ayudas para rehabilitar viviendas, porque los vecinos valoran el estado de sus
  casas. Solo sobre lo que es suyo: un centro de salud o un instituto no.

### Vecinos, aprobación y elecciones
- **Aprobación** global (0–100 %) como media ponderada de varios grupos: familias,
  mayores, jóvenes, comercio, industria. Cada grupo valora cosas distintas (impuestos,
  servicios, empleo, obras visibles, deuda).
- **Satisfacción por barrio**: sale de la cobertura de servicios de cada edificio y se
  puede ver en el mapa como capa de color.
- **Peticiones y eventos**: cartas de vecinos («arreglen la calle X», «queremos un parque»),
  temporales, fiestas patronales, una empresa que quiere instalarse, una subvención
  europea... Con opciones que cuestan dinero o aprobación.
- **Elecciones** cada 4 años (último domingo de mayo): con aprobación ≥ 50 % se gana y
  empieza otra legislatura; con menos se pierde y termina la partida con un resumen
  (población, cuentas, obras, legislaturas). La campaña previa permite gastar en
  actos y promesas.

## 4. Control y cámara

- **Sin personaje**: cámara isométrica libre. `WASD` o flechas desplazan, arrastrar con el
  botón central o el derecho también, la rueda hace zoom, `Q`/`E` giran 90°.
- La cámara **no sale del término municipal** (con un margen), y el streaming de chunks
  sigue al punto que mira la cámara en lugar de al jugador.
- **Clic izquierdo** sobre un edificio: ficha (uso, plantas, superficie, vecinos que
  viven o trabajan en él, servicios que lo cubren, satisfacción).
- El zoom máximo se amplía para ver el pueblo entero; el LOD de edificios ya está
  preparado para eso.

## 5. Interfaz

- **Barra superior**: municipio y nombre del alcalde/alcaldesa, fecha y velocidad, caja
  (€), balance del mes, población y aprobación.
- **Barra inferior**: Construir, Presupuesto, Servicios, Impuestos, Vecinos, Capas del
  mapa (satisfacción, cobertura de cada servicio, usos del suelo).
- **Ventanas** (pausan el juego como hoy la mochila): presupuesto anual, ficha de
  edificio, carta de vecinos, informe de fin de año, noche electoral.
- **Minimapa**: el término entero con su límite y sus edificios por uso (hecho en la
  fase 1); más adelante, los edificios propios del ayuntamiento marcados.
- Al empezar, el jugador escribe su nombre y elige **alcalde o alcaldesa**.

## 6. Cambios en el pipeline

- Para cada municipio, exportar su **límite simplificado** (ya se construye en
  `findMunicipalities` para buscar el punto de inicio; hoy se descarta).
- Generar un **censo del término**: `public/world/municipalities/<ine>.json` con cada
  edificio (id, uso, superficie, plantas, centro) y las etiquetas útiles de OSM
  (`amenity=school|clinic|library|townhall`, `leisure=park|sports_centre`...). La
  simulación trabaja con el censo agregado, **no con los chunks cargados**, así que no
  depende de lo que la cámara tenga a la vista.
- Detectar los **equipamientos existentes** a partir de esas etiquetas.
- Se mantiene `MIN_START_POPULATION` (hoy 5.000) o se abre a los 102 municipios: los
  pueblos pequeños son un reto distinto (pocos ingresos, muchos kilómetros de calle).
  El pipeline ya genera el censo de los 102; abrirlos es cambiar esa constante.

En la fase 1 el censo trae los equipamientos de los edificios (`amenity`, `building`,
`leisure`); los que OSM marca como **nodo** dentro de un edificio (una farmacia, un
consultorio) todavía no se recogen.

## 7. Fases de implementación

Cada fase deja el juego jugable y se sube por separado.

1. **Base del tycoon** (hecha). Quitar la supervivencia y Rapier; cámara libre limitada al
   término; streaming siguiendo a la cámara; límite y censo municipal en el pipeline;
   término atenuado fuera; ficha de edificio con clic; reloj con velocidades; barra
   superior; guardado v2 (la partida de supervivencia no se puede migrar).
2. **Economía** (hecha). Población inicial repartida por edificios; ingresos y gastos
   mensuales; ventana de presupuesto e impuestos; servicios obligatorios con niveles de
   calidad; deuda y bancarrota; informe de fin de año.
3. **Construcción** (hecha). Detección de solares; colocación de equipamientos con huella
   (validación contra edificios, calles, término y pendiente); obras con duración;
   equipamientos dibujados en 3D; cobertura y capa de satisfacción.
4. **Política.** Grupos de vecinos y aprobación; peticiones y eventos; solicitudes al
   Gobierno de Cantabria; campaña y noche electoral; fin de partida y resumen.
5. **Pulido.** Gráficas históricas, noticias del municipio, tutorial guiado, equilibrado
   por tamaño de municipio, sonido.

### Cómo quedó la fase 2

Decisiones tomadas al construirla (detalle en el HANDOFF, sección «Economía»):

- **Los impuestos se aprueban durante el año y rigen desde el 1 de enero**, como las
  ordenanzas fiscales reales. El gasto de los servicios cambia en el acto; su calidad, poco
  a poco (rehecho tras la fase 3: los tres niveles por servicio se quedaban cortos).
- **Cada municipio hereda un presupuesto equilibrado** (4 % de superávit): «otros
  ingresos» (plusvalías, ICIO, multas) se calibra para cada uno al empezar. Sin eso, los
  municipios dispersos quebraban sin hacer nada y los compactos nadaban en dinero.
- **La dispersión sale de la densidad real** (habitantes por km² del término), no de los
  edificios de OSM, que en muchos municipios están a medio mapear.
- **Los edificios sin uso en OSM cuentan como viviendas** (si miden 40 m² o más y no son
  un servicio público): en Cantabria son la mayoría.
- **Los edificios vienen del Catastro** (servicio INSPIRE, datos abiertos): OSM no los
  tiene todos (Cartes: 40 para 5.866 habitantes; en el Catastro, 993 con 2.805
  viviendas). OSM aporta nombres, servicios públicos y los edificios que el Catastro no
  publica (las grandes fábricas, naves y obras nuevas), sin viviendas. Los vecinos se reparten por
  viviendas oficiales, como mucho 4 por vivienda; el juego avisa si no caben.
- La **aprobación** aún no existe: por ahora la única respuesta de los vecinos es mudarse
  (hasta un 0,3 % al mes). Subir los impuestos al máximo da mucho superávit y solo cuesta
  un 6 % de población en cuatro años; la fase 4 tendrá que castigarlo en las urnas.
- Quiebra: **dos cierres de año seguidos con la caja en negativo**. El descubierto cuesta
  un 6 % anual.

### Cómo quedó la fase 3

Decisiones tomadas al construirla (detalle en el HANDOFF, sección «Construcción»):

- **Los solares no se precalculan**: cada chunk lleva un mapa de ocupación de 2 m (agua,
  edificios con un margen de una celda, calles) que hace el worker de geometría. Al
  colocar, la huella se muestrea celda a celda contra ese mapa, el término, las demás obras
  y el relieve. Así vale cualquier forma y giro, no solo solares rectangulares.
- **Pendiente**: el desnivel bajo la huella no puede pasar del 12 % de su lado mayor ni de
  6 m en total; el equipamiento se asienta en una plataforma nivelada.
- **Diez equipamientos** (`FACILITIES`): colegio, polideportivo, biblioteca, centro cívico,
  parque, residencia de mayores, punto limpio, aparcamiento, vivienda protegida y polígono
  industrial. Precios, plazos y mantenimiento son de orden de magnitud real.
- **Las obras se pagan mes a mes** mientras duran, pero hay que tener el dinero libre al
  empezarlas (caja menos lo que falta por pagar de las otras): si no llega, se pide un
  préstamo. Derribar o parar una obra no devuelve lo gastado.
- **La vivienda protegida y el polígono se venden al terminar**: la vivienda trae vecinos
  (2,3 por piso) y recupera parte del coste; el polígono se vende por algo más de lo que
  costó y añade suelo de empresas, que paga IAE e IBI.
- **Cobertura**: nueve categorías de servicio, cada una con su radio (de 250 m del
  aparcamiento a 3 km del punto limpio). Cuentan los servicios que ya hay en el censo
  (colegios, centros de salud, polideportivos...) y los que construyes. La
  **satisfacción** de un hogar es la parte ponderada de categorías que tiene cerca; la del
  municipio, su media por vecino.
- **La satisfacción mueve la población**: lo que suba respecto al día de la toma de
  posesión entra en el atractivo (×4).
- El reciclaje y el aparcamiento empiezan a cero en todas partes: el censo no los tiene.
  Las zonas verdes empezaban igual hasta que el censo incluyó los parques y pistas de OSM
  (abajo).
- **Mejoras de edificios** (añadidas después): año de construcción del Catastro,
  rehabilitación de edificios municipales, ayudas a viviendas y ampliaciones. Las
  ampliaciones dicen a cuántos vecinos sin servicio llegarían, porque en una ciudad ya
  cubierta como Torrelavega casi no aportan y en un municipio disperso sí.
- **Ocio al aire libre** (añadido después): los parques, parques infantiles, pistas,
  boleras, skateparks, aparatos de gimnasia y pistas de atletismo públicos de OSM entran
  en el censo con su icono y su ficha. Cubren zonas verdes o deporte a su propio radio
  (300 m un parque infantil, 500 m una pista, 800 m un skatepark), se mejoran una vez y
  bloquean las obras. Con ellos, las zonas verdes de Torrelavega pasan de 0 al 87 % de
  los vecinos y las de Piélagos al 54 %. El alcalde puede construir parques infantiles,
  pistas polideportivas y skateparks, baratos y al alcance de un pueblo pequeño.

## 8. Riesgos y preguntas abiertas

- **Población de OSM**: no todos los municipios tienen la etiqueta `population`; habrá que
  estimarla por superficie residencial con una densidad media de Cantabria.
- **Edificios sin plantas**: el pipeline ya aplica plantas por defecto según el uso, así
  que la superficie construida es una estimación; vale para repartir, no para catastro.
- **Solares**: el suelo «libre» de OSM incluye fincas privadas y monte. Para la fase 3
  basta con exigir que no haya edificio, calle ni agua y que la pendiente sea baja.
- **Equilibrado**: los números de la sección 3 son un punto de partida; van todos a
  `src/config/game.config.ts` para ajustarlos sin tocar código.
