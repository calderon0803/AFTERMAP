/**
 * What the residents write about each service, per lever (ECONOMY.SERVICES).
 *
 * `{v}` is the lever's current value with its unit ("3 días/semana"). A text
 * that quotes it is only used when the lever is below what the town had
 * (worse than its `ref`): nobody writes "only six days a week". Every lever
 * has texts without it, for the complaints of an ordinary service.
 */

import type { ServiceId } from './economy.ts';

export const LETTER_TEXTS: Record<ServiceId, Record<string, readonly string[]>> = {
  administration: {
    staff: [
      'Llevo tres semanas esperando una licencia de obra para cambiar las ventanas. Nadie me sabe decir en qué punto está.',
      'Pedí un certificado de empadronamiento y me dieron cita para dentro de un mes.',
      'Hay tan poco personal en las oficinas ({v}) que los papeles se amontonan. Así no hay quien haga un trámite.',
    ],
    hours: [
      'Trabajo de mañana y el registro cierra antes de que yo salga. ¿Cuándo voy?',
      'Solo atienden {v}. He pedido dos días libres para entregar un papel.',
    ],
  },
  lighting: {
    hours: [
      'A las dos de la madrugada mi calle está a oscuras. Vuelvo del turno de noche con la linterna del móvil.',
      'Las farolas solo están encendidas {v}. Al amanecer, cuando salgo a trabajar, no se ve nada.',
      'Hay una farola fundida delante de mi portal desde hace semanas.',
    ],
    led: [
      'Las farolas de mi calle dan una luz amarilla que apenas alumbra la acera.',
      'La farola de la esquina parpadea toda la noche. ¿Para cuándo las nuevas?',
    ],
  },
  cemetery: {
    hours: [
      'Fui a llevar flores a mis padres y el cementerio estaba cerrado. Solo abre {v}.',
      'El camino del cementerio está lleno de hierbas y los grifos no funcionan.',
    ],
  },
  collection: {
    days: [
      'La basura solo pasa {v} y el contenedor de mi calle rebosa. Huele fatal.',
      'El camión de la basura no pasó ayer y hoy hay bolsas por el suelo. Las gaviotas las están rompiendo.',
      'Con la recogida a {v}, el fin de semana es imposible tirar nada.',
    ],
    bins: [
      'El contenedor más cercano está a dos calles. Con mi edad, bajar la basura es un viaje.',
      'Hay pocos contenedores ({v}) y siempre están llenos. Dejo la bolsa al lado, como todos.',
      'El contenedor de mi portal tiene la tapa rota desde el invierno.',
    ],
  },
  cleaning: {
    sweeping: [
      'Hace semanas que no veo a nadie barrer mi calle. Hay hojas, colillas y excrementos de perro.',
      'Apenas se barre ({v}) y la acera está siempre sucia.',
    ],
    washing: [
      'Las aceras de la plaza están pegajosas desde las fiestas. Hace falta un baldeo.',
      'Debajo de los contenedores hay una mancha negra que no se quita nunca.',
    ],
  },
  water: {
    renewal: [
      'Es la tercera rotura de tubería este año en mi calle. Siempre la misma.',
      'El agua sale marrón por las mañanas. Las tuberías del barrio son de hace sesenta años.',
    ],
    response: [
      'Hubo una avería y estuvimos {v} sin agua. Con dos niños pequeños.',
      'Avisé de una fuga en la acera hace dos días y el agua sigue corriendo calle abajo.',
    ],
  },
  sewer: {
    cleaning: [
      'Cada vez que llueve fuerte se inunda el bajo de mi casa. Las alcantarillas están atascadas.',
      'Sale un olor horrible de la alcantarilla de mi calle, sobre todo en verano.',
    ],
  },
  roads: {
    paving: [
      'El asfalto de mi calle está lleno de grietas y parches. Parece un camino de cabras.',
      'Se asfaltan muy pocas calles al año ({v}): a mi barrio no le toca nunca.',
    ],
    potholes: [
      'Hay un bache enorme a la entrada de mi calle. Ya he reventado una rueda.',
      'Avisé de un socavón y tardaron {v} en arreglarlo. Mientras, un vecino se cayó con la bici.',
    ],
  },
  culture: {
    events: [
      'Este año casi no ha habido fiestas en el pueblo. Los jóvenes se van a las del municipio de al lado.',
      'No hay ninguna actividad para los niños los fines de semana.',
    ],
  },
  police: {
    officers: [
      'Me robaron la bici del portal y la Policía Local tardó una hora en venir.',
      'Los coches aparcan en doble fila todos los días delante del colegio y nadie dice nada.',
      'Hay tan pocos agentes ({v}) que no se ve a uno por mi barrio en toda la semana.',
    ],
    night: [
      'Los fines de semana hay ruido y peleas en la calle hasta las cinco. Llamé y no vino nadie.',
      'De noche se meten en los coches del aparcamiento. Solo patrullan {v}.',
    ],
  },
  parks: {
    mowing: [
      'El parque de al lado de casa tiene la hierba por las rodillas y los bancos rotos.',
      'Los columpios del parque están oxidados y llenos de pintadas. No dejo a mis hijos subir.',
    ],
  },
  library: {
    hours: [
      'Estudio oposiciones y la biblioteca solo abre {v}. No hay sitio donde estudiar.',
      'La biblioteca cierra en agosto, justo cuando los chavales tienen tiempo.',
    ],
    books: [
      'Pedí tres novelas que salieron el año pasado y la biblioteca no tiene ninguna.',
      'Los libros infantiles de la biblioteca están rotos y son de hace veinte años.',
    ],
  },
  treatment: {
    sorting: [
      'Quiero reciclar, pero el contenedor amarillo más cercano está lejísimos.',
      'Se separa muy poca basura ({v}). Lo demás va al vertedero.',
    ],
  },
  social: {
    workers: [
      'Pedí cita con la trabajadora social para lo de la dependencia de mi madre y me la dan para dentro de dos meses.',
      'Hay tan pocos trabajadores sociales ({v}) que no dan abasto. Mi vecina lleva medio año esperando una valoración.',
    ],
    homecare: [
      'A mi padre le han quitado horas de ayuda a domicilio y no puede ducharse solo.',
      'La auxiliar viene una hora a la semana. Mi madre tiene 91 años y vive sola.',
    ],
  },
  civil_protection: {
    volunteers: [
      'En la última riada nadie vino a ayudar a sacar el agua de los bajos.',
      'No hay voluntarios para la cabalgata ni para la carrera popular. Este año se suspende.',
    ],
  },
  fire: {
    arrival: [
      'Ardió una chimenea en mi calle y los bomberos tardaron {v} en llegar.',
      'Vivo en un pueblo alto y los bomberos tardan muchísimo en llegar. Me da miedo un incendio.',
    ],
  },
  sports: {
    hours: [
      'El polideportivo cierra cuando salimos de trabajar. Solo abre {v}.',
      'Las duchas del polideportivo llevan meses sin agua caliente.',
    ],
    schools: [
      'Mi hijo se ha quedado sin plaza en la escuela de fútbol: hay muy pocas ({v}).',
      'No hay escuela de natación para los niños; tenemos que ir a otro municipio.',
    ],
  },
  transport: {
    frequency: [
      'El autobús tarda muchísimo en pasar ({v}). Si lo pierdo, llego tarde al trabajo.',
      'El autobús de las ocho siempre va lleno y no para.',
    ],
    coverage: [
      'La parada más cercana está a un kilómetro de mi casa, cuesta arriba.',
      'Mi barrio no tiene autobús. Sin coche estamos aislados.',
    ],
  },
  environment: {
    trees: [
      'Talaron los árboles de mi calle y no han plantado ninguno. En verano no hay sombra.',
      'Se plantan poquísimos árboles ({v}). El municipio cada vez es más gris.',
    ],
  },
};

/** How a letter ends, by how bad things are. */
export const LETTER_ENDINGS = {
  angry: [
    '¿Para qué pago impuestos?',
    'Si esto sigue así, nos vamos del municipio.',
    'Ya está bien. Exijo una solución.',
    'Se acordarán en las próximas elecciones.',
    'Es una vergüenza.',
  ],
  polite: [
    'Gracias por su atención.',
    'Espero que lo tengan en cuenta.',
    'Un saludo.',
    'Confío en que se arregle pronto.',
  ],
} as const;

export const FIRST_NAMES = [
  'María', 'Carmen', 'Ana', 'Isabel', 'Pilar', 'Lucía', 'Marta', 'Rosa', 'Elena', 'Laura', 'Teresa', 'Begoña', 'Nuria', 'Sara', 'Paula',
  'José', 'Antonio', 'Manuel', 'Francisco', 'Javier', 'Luis', 'Carlos', 'Miguel', 'Pedro', 'Jesús', 'Alberto', 'Pablo', 'Rubén', 'Iván', 'Óscar',
];

/** Common surnames in Cantabria. */
export const SURNAMES = [
  'García', 'Fernández', 'González', 'Gutiérrez', 'Ruiz', 'Díaz', 'Sainz', 'Gómez', 'Martínez', 'López', 'Pérez', 'Herrera', 'Cobo',
  'Revuelta', 'Ceballos', 'Bustamante', 'Lavín', 'Diego', 'Velarde', 'Obregón', 'Saiz', 'Trueba', 'Cuesta', 'Arce', 'Escalante', 'Bárcena',
];
