/**
 * Suggested maintenance plans per machine model: what to do, every how many
 * print hours and/or days, what it takes and where the interval comes from.
 * They are a starting point loaded into a machine's own plan, where the
 * workshop changes them as it learns.
 *
 * Researched 2026-12-16. Each task says whether its number is the maker's
 * ("oficial") or a suggestion where the maker gives none. Sources:
 * - Creality K1 series wiki, maintenance tips (K1C page, covers the K1 series):
 *   https://wiki.creality.com/en/k1-flagship-series/k1c/maintenance-tips
 * - Creality K1C manual V1.0 and K1 Max manual V1.7 (maintenance tables).
 * - Elegoo Centauri Carbon 2 maintenance guide and Centauri Carbon routine
 *   maintenance: https://wiki.elegoo.com/en/centauri-carbon-2-combo/printer-maintenance-guide
 *   Elegoo gives the procedures but almost no intervals.
 * Creality's own documents disagree on lubrication (wiki 300 h, K1C manual
 * 500 h): the shorter one is used.
 */

export type TareaPlantilla = {
  tarea: string;
  cada_horas?: number | null;
  cada_dias?: number | null;
  material?: string | null;
  /** Where this one interval comes from, when not from the plan's own source. */
  fuente?: string | null;
};

export type PlantillaMantenimiento = {
  nombre: string;
  /** Machine models it is for, as /maquinas names them without " - 2" or " AMS". */
  modelos: string[];
  /** The machine type it is the general plan of, for models without their own. */
  general?: string;
  fuente: string;
  tareas: TareaPlantilla[];
};

const SUGERIDO = 'Sugerido: el fabricante no da número';

export const PLANTILLAS_MANTENIMIENTO: PlantillaMantenimiento[] = [
  {
    nombre: 'Creality K1C',
    modelos: ['Creality K1C', 'Creality K1'],
    fuente: 'Creality, wiki de la serie K1 y manual de la K1C (oficial)',
    tareas: [
      {
        tarea: 'Limpiar y revisar ejes X, Y y Z',
        cada_horas: 300,
        material: 'Alcohol isopropílico y trapo sin pelusa; la grasa incluida donde el wiki lo indica (las varillas de carbono no se engrasan)'
      },
      {
        tarea: 'Engrasar husillos del eje Z',
        cada_horas: 300,
        material: 'Capa delgada de la grasa incluida en los 3 husillos; subir y bajar Z para repartirla'
      },
      {
        tarea: 'Autoprueba: input shaping y nivelación automática',
        cada_horas: 300,
        material: 'Desde el menú de la impresora; también después de cambiar boquilla o placa'
      },
      { tarea: 'Cambiar boquilla', cada_horas: 500, material: 'Boquilla de repuesto (punta endurecida); calentar antes de quitarla' },
      { tarea: 'Limpiar ventiladores', cada_dias: 7, material: 'Aire comprimido con la impresora apagada (hotend, garganta, auxiliar y cámara)' },
      { tarea: 'Cambiar filtro de carbón', cada_dias: 90, material: 'Filtro de carbón nuevo' },
      { tarea: 'Antióxido en ejes Y', cada_dias: 180, material: 'Aceite antióxido o grasa con un trapo' },
      {
        tarea: 'Revisar tensión de bandas y apretar tornillos',
        cada_horas: 300,
        material: 'Llaves Allen',
        fuente: `${SUGERIDO} (Creality dice "periódicamente"); va junto con la autoprueba`
      }
    ]
  },
  {
    nombre: 'Creality K1 Max',
    modelos: ['Creality K1 Max'],
    fuente: 'Creality, manual de la K1 Max y wiki de la serie K1 (oficial)',
    tareas: [
      {
        tarea: 'Engrasar ejes X, Y y Z y husillos',
        cada_horas: 300,
        material: 'Grasa en el centro de cada varilla y en los husillos; el movimiento la reparte'
      },
      {
        tarea: 'Autoprueba: input shaping y nivelación automática',
        cada_horas: 300,
        material: 'Desde el menú de la impresora; también después de cambiar boquilla o placa'
      },
      {
        tarea: 'Cambiar cartucho del filtro de aire',
        cada_horas: 300,
        cada_dias: 90,
        material: 'Cartucho nuevo',
        fuente: 'Creality: manual de la K1 Max (300 h) y wiki de la serie K1 (unos 3 meses), oficial'
      },
      { tarea: 'Cambiar boquilla', cada_horas: 500, material: 'Boquilla de repuesto (punta endurecida); calentar antes de quitarla' },
      { tarea: 'Limpiar ventiladores', cada_dias: 7, material: 'Aire comprimido con la impresora apagada' },
      { tarea: 'Antióxido en ejes Y', cada_dias: 180, material: 'Aceite antióxido o grasa con un trapo' },
      {
        tarea: 'Revisar tensión de bandas y apretar tornillos',
        cada_horas: 300,
        material: 'Llaves Allen',
        fuente: `${SUGERIDO} (Creality dice "periódicamente"); va junto con la autoprueba`
      }
    ]
  },
  {
    nombre: 'Elegoo Centauri 2',
    modelos: ['Elegoo Centauri 2', 'Elegoo Centauri Carbon 2', 'Elegoo Centauri Carbon'],
    fuente: 'Elegoo, guía de mantenimiento de la Centauri Carbon 2 (cómo se hace; casi no da intervalos)',
    tareas: [
      {
        tarea: 'Limpiar y engrasar ejes X y Y',
        cada_horas: 300,
        cada_dias: 90,
        material: 'Grasa blanca de litio y trapo sin pelusa',
        fuente: 'Elegoo: cada 3 meses (guía de la Centauri Carbon); las 300 h, como en las Creality'
      },
      {
        tarea: 'Limpiar y engrasar ejes Z y husillos',
        cada_horas: 300,
        cada_dias: 90,
        material: 'Grasa blanca de litio (aceite en el husillo si hace falta)',
        fuente: 'Elegoo: cada 3 meses (guía de la Centauri Carbon); las 300 h, como en las Creality'
      },
      { tarea: 'Revisar tensión de bandas', cada_horas: 300, material: 'Aflojar los 4 tornillos, mover la cabeza y volver a apretar', fuente: `${SUGERIDO} (Elegoo: "después de mucho uso")` },
      { tarea: 'Limpiar engranes del extrusor', cada_horas: 300, material: 'Cepillo; cambiar los engranes si están gastados', fuente: SUGERIDO },
      { tarea: 'Revisar o cambiar boquilla', cada_horas: 500, material: 'Boquilla de repuesto', fuente: `${SUGERIDO}; 500 h como en las Creality, con PLA y PETG` },
      { tarea: 'Limpiar ventiladores', cada_dias: 30, material: 'Aire comprimido o trapo seco', fuente: `${SUGERIDO} (Elegoo: "regularmente")` }
    ]
  },
  {
    nombre: 'impresora FDM en general',
    modelos: [],
    general: 'Impresora 3D',
    fuente: 'Sugerido para FDM: los números de Creality como referencia, sin dato del fabricante de esta máquina',
    tareas: [
      { tarea: 'Limpiar y engrasar ejes y husillos', cada_horas: 300, cada_dias: 90, material: 'Alcohol isopropílico, trapo sin pelusa y grasa (blanca de litio o la del fabricante)' },
      { tarea: 'Revisar tensión de bandas y apretar tornillos', cada_horas: 300, material: 'Llaves Allen' },
      { tarea: 'Nivelar o calibrar la cama', cada_horas: 300, material: 'También después de cambiar boquilla o placa' },
      { tarea: 'Revisar o cambiar boquilla', cada_horas: 500, material: 'Boquilla de repuesto' },
      { tarea: 'Limpiar ventiladores y engranes del extrusor', cada_dias: 30, material: 'Aire comprimido y cepillo' }
    ]
  }
];
