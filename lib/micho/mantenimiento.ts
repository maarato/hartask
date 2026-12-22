import { getDb } from '@/lib/db/client';
import { impresionesDe, modeloDeMaquina } from '@/lib/micho/impresion';
import { listarMaquinas, type Maquina } from '@/lib/micho/maquinas';
import { PLANTILLAS_MANTENIMIENTO, type PlantillaMantenimiento } from '@/lib/micho/mantenimiento-plantillas';

/**
 * Print hours and maintenance of each machine.
 *
 * Hours are written down per print or per batch (micho_maquina_horas): what a
 * job of the queue took when it is finished, a batch typed by hand, the hours a
 * machine already had before this was kept (a "carga inicial" spread over the
 * days it took), or an "ajuste" that squares the total with the machine's own
 * counter. Their sum is the machine's hours.
 *
 * A machine's maintenance plan says what is done every so many print hours
 * and/or days. Each time something is done it is written with the hours the
 * machine had then, so the next time is counted from there; the pace of the
 * last 30 days turns "faltan 40 h" into a date.
 */

export const TIPOS_HORAS = ['impresión', 'carga inicial', 'ajuste'] as const;
export type TipoHoras = (typeof TIPOS_HORAS)[number];

export type FilaHoras = {
  id: number;
  maquina_id: number;
  /** Day it was printed (the last one, for a range), YYYY-MM-DD. */
  fecha: string;
  /** First day, when it covers several. */
  desde: string | null;
  /** Machine hours of the whole row (pieces × hours each). */
  horas: number;
  piezas: number | null;
  producto_slug: string | null;
  descripcion: string | null;
  trabajo_id: number | null;
  tipo: TipoHoras;
  created_at: string;
};

export type Mantenimiento = {
  id: number;
  maquina_id: number;
  tarea: string;
  cada_horas: number | null;
  cada_dias: number | null;
  /** What it takes: grease, alcohol, a nozzle... */
  material: string | null;
  /** Where the interval comes from: the maker's guide, the community, the workshop. */
  fuente: string | null;
  orden: number;
  created_at: string;
};

export type Hecho = {
  id: number;
  mantenimiento_id: number;
  fecha: string;
  /** The machine's print hours when it was done: the next time counts from here. */
  horas_maquina: number;
  nota: string | null;
  created_at: string;
};

export class ErrorMantenimiento extends Error {}

/** Days of print history the pace is measured over. */
export const VENTANA_DIAS = 30;
/** Fewer days than this and the pace is a guess: it is shown, but no date is promised from it. */
export const DIAS_MINIMOS = 7;
/** From this share of the interval on, it is "pronto". */
export const UMBRAL_PRONTO = 0.8;

// ---------------------------------------------------------------------------
// Dates (the workshop's own calendar days, not UTC)
// ---------------------------------------------------------------------------

const dos = (n: number) => String(n).padStart(2, '0');

/** Today in the computer's local time, YYYY-MM-DD. */
export function hoyLocal(d = new Date()): string {
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

export function esFecha(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function diaNum(fecha: string): number {
  return Math.round(Date.parse(`${fecha}T00:00:00Z`) / 86_400_000);
}

/** Whole days from `a` to `b` (negative when b is earlier). */
export function diasEntre(a: string, b: string): number {
  return diaNum(b) - diaNum(a);
}

export function sumarDias(fecha: string, n: number): string {
  return new Date((diaNum(fecha) + n) * 86_400_000).toISOString().slice(0, 10);
}

/** "2026-12-25" → "25 dic", with the year only when it is not this one. */
export function fechaCorta(fecha: string, hoy = hoyLocal()): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  const mismoAnio = fecha.slice(0, 4) === hoy.slice(0, 4);
  return d.toLocaleDateString('es-MX', {
    day: 'numeric',
    month: 'short',
    ...(mismoAnio ? {} : { year: 'numeric' }),
    timeZone: 'UTC'
  }).replace('.', '');
}

/** 119 → "119 h", 7.5 → "7.5 h", 0.25 → "15 min". */
export function horasTexto(h: number): string {
  const abs = Math.abs(h);
  if (abs > 0 && abs < 1) return `${Math.round(abs * 60)} min`;
  return `${Number(abs.toFixed(abs < 10 ? 1 : 0))} h`;
}

// ---------------------------------------------------------------------------
// Hours
// ---------------------------------------------------------------------------

function filasHoras(maquinaId: number): FilaHoras[] {
  return getDb()
    .prepare(`SELECT * FROM micho_maquina_horas WHERE maquina_id = ? ORDER BY fecha, id`)
    .all(maquinaId) as FilaHoras[];
}

export type DatosHoras = {
  /** Hours of the whole row; or pieces × hours each. */
  horas?: number | null;
  piezas?: number | null;
  horasPieza?: number | null;
  fecha?: string | null;
  desde?: string | null;
  productoSlug?: string | null;
  descripcion?: string | null;
  trabajoId?: number | null;
  tipo?: TipoHoras | null;
};

const MAX_HORAS = 100_000;

function numeroValido(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

/** Writes a print, a batch or what the machine already had. Throws ErrorMantenimiento on what makes no sense. */
export function anotarHoras(maquinaId: number, datos: DatosHoras, hoy = hoyLocal()): FilaHoras {
  const tipo: TipoHoras = datos.tipo && (TIPOS_HORAS as readonly string[]).includes(datos.tipo) ? datos.tipo : 'impresión';
  const piezas = datos.piezas == null ? null : datos.piezas;
  if (piezas !== null && (!Number.isInteger(piezas) || piezas < 0)) throw new ErrorMantenimiento('piezas: un entero de 0 o más');
  let horas = datos.horas ?? null;
  if (horas === null && numeroValido(datos.horasPieza)) {
    if (datos.horasPieza <= 0) throw new ErrorMantenimiento('Las horas por pieza tienen que ser más de 0');
    horas = (piezas ?? 1) * datos.horasPieza;
  }
  if (!numeroValido(horas)) throw new ErrorMantenimiento('Faltan las horas (o piezas y horas por pieza)');
  if (tipo === 'ajuste' ? horas === 0 : horas <= 0) throw new ErrorMantenimiento('Las horas tienen que ser más de 0');
  if (Math.abs(horas) > MAX_HORAS) throw new ErrorMantenimiento(`¿${horas} horas? Revisa el número`);

  const fecha = datos.fecha ?? hoy;
  if (!esFecha(fecha)) throw new ErrorMantenimiento('fecha: AAAA-MM-DD');
  const desde = datos.desde ?? null;
  if (desde !== null) {
    if (!esFecha(desde)) throw new ErrorMantenimiento('desde: AAAA-MM-DD');
    if (desde > fecha) throw new ErrorMantenimiento('"desde" no puede ser después de la fecha');
  }
  const info = getDb()
    .prepare(
      `INSERT INTO micho_maquina_horas (maquina_id, fecha, desde, horas, piezas, producto_slug, descripcion, trabajo_id, tipo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      maquinaId,
      fecha,
      desde === fecha ? null : desde,
      Math.round(horas * 100) / 100,
      piezas,
      datos.productoSlug ?? null,
      datos.descripcion?.trim() || null,
      datos.trabajoId ?? null,
      tipo
    );
  return getDb().prepare(`SELECT * FROM micho_maquina_horas WHERE id = ?`).get(Number(info.lastInsertRowid)) as FilaHoras;
}

/**
 * Squares the total with what the machine's own counter says ("Tiempo de
 * impresión total" in its settings). Null when they already agree.
 */
export function ajustarContador(maquinaId: number, totalMaquina: number, hoy = hoyLocal()): FilaHoras | null {
  if (!numeroValido(totalMaquina) || totalMaquina < 0) throw new ErrorMantenimiento('El contador tiene que ser 0 o más horas');
  const diferencia = Math.round((totalMaquina - resumenHoras(maquinaId, hoy).total) * 100) / 100;
  if (Math.abs(diferencia) < 0.01) return null;
  return anotarHoras(
    maquinaId,
    { horas: diferencia, tipo: 'ajuste', descripcion: `El contador de la máquina dice ${horasTexto(totalMaquina)}` },
    hoy
  );
}

export function borrarHoras(id: number): void {
  getDb().prepare(`DELETE FROM micho_maquina_horas WHERE id = ?`).run(id);
}

export function obtenerHoras(id: number): FilaHoras | null {
  return (getDb().prepare(`SELECT * FROM micho_maquina_horas WHERE id = ?`).get(id) as FilaHoras | undefined) ?? null;
}

/** Newest first. */
export function historialHoras(maquinaId: number, limite = 50): FilaHoras[] {
  return getDb()
    .prepare(`SELECT * FROM micho_maquina_horas WHERE maquina_id = ? ORDER BY fecha DESC, id DESC LIMIT ?`)
    .all(maquinaId, limite) as FilaHoras[];
}

/** The hours of a row that fall between two days (both included), spread evenly over the days it covers. */
function horasEnRango(f: FilaHoras, inicio: string, fin: string): number {
  const a = f.desde ?? f.fecha;
  const b = f.fecha;
  const desde = a > inicio ? a : inicio;
  const hasta = b < fin ? b : fin;
  if (desde > hasta) return 0;
  return (f.horas * (diasEntre(desde, hasta) + 1)) / (diasEntre(a, b) + 1);
}

export type ResumenHoras = {
  /** All print hours, adjustments included. */
  total: number;
  piezas: number;
  /** First day anything was printed (adjustments aside). */
  primerDia: string | null;
  /** Average print hours a day over the last days with history. */
  horasDia: number | null;
  /** Days that average is taken over (up to VENTANA_DIAS). */
  diasMuestra: number;
  /** Enough days to trust the pace for a date. */
  confiable: boolean;
};

/** Total, pieces and pace of a machine, as of a day. */
export function resumenHoras(maquinaId: number, hoy = hoyLocal()): ResumenHoras {
  return resumirFilas(filasHoras(maquinaId), hoy);
}

function resumirFilas(filas: FilaHoras[], hoy: string): ResumenHoras {
  const hasta = filas.filter((f) => (f.desde ?? f.fecha) <= hoy);
  const total = hasta.reduce((s, f) => s + horasEnRango(f, '0000-01-01', hoy), 0);
  const impresas = hasta.filter((f) => f.tipo !== 'ajuste');
  const piezas = impresas.reduce((s, f) => s + (f.piezas ?? 0), 0);
  const primerDia = impresas.reduce<string | null>((min, f) => {
    const d = f.desde ?? f.fecha;
    return min === null || d < min ? d : min;
  }, null);
  if (!primerDia) return { total, piezas, primerDia, horasDia: null, diasMuestra: 0, confiable: false };
  const inicioVentana = sumarDias(hoy, -(VENTANA_DIAS - 1));
  const inicio = primerDia > inicioVentana ? primerDia : inicioVentana;
  const diasMuestra = diasEntre(inicio, hoy) + 1;
  const enVentana = impresas.reduce((s, f) => s + horasEnRango(f, inicio, hoy), 0);
  return {
    total: Math.round(total * 100) / 100,
    piezas,
    primerDia,
    horasDia: diasMuestra > 0 ? enVentana / diasMuestra : null,
    diasMuestra,
    confiable: diasMuestra >= DIAS_MINIMOS
  };
}

/**
 * Hours a finished job probably took, to offer when it is marked done: what
 * the same product took per piece last time (on this kind of machine first),
 * else the print time saved with the product for this kind of machine.
 */
export function horasSugeridas(maquina: Pick<Maquina, 'id' | 'nombre'>, trabajo: { producto_slug: string | null; piezas: number }): number | null {
  if (!trabajo.producto_slug) return null;
  const piezas = trabajo.piezas > 0 ? trabajo.piezas : 1;
  const modelo = modeloDeMaquina(maquina.nombre).toLowerCase();
  const previas = getDb()
    .prepare(
      `SELECT h.horas, h.piezas, m.nombre FROM micho_maquina_horas h JOIN micho_maquinas m ON m.id = h.maquina_id
        WHERE h.producto_slug = ? AND h.tipo = 'impresión' AND h.piezas > 0
        ORDER BY h.fecha DESC, h.id DESC LIMIT 20`
    )
    .all(trabajo.producto_slug) as { horas: number; piezas: number; nombre: string }[];
  const previa = previas.find((p) => modeloDeMaquina(p.nombre).toLowerCase() === modelo) ?? previas[0];
  if (previa) return Math.round((previa.horas / previa.piezas) * piezas * 100) / 100;

  const deEsta = [...impresionesDe(trabajo.producto_slug).values()]
    .flat()
    .filter((i) => i.maquina.toLowerCase() === modelo && i.minutos != null);
  const elegida = deEsta.find((i) => i.archivo?.toLowerCase().endsWith('.3mf')) ?? deEsta[0];
  return elegida?.minutos ? Math.round((elegida.minutos / 60) * piezas * 100) / 100 : null;
}

// ---------------------------------------------------------------------------
// Maintenance plan
// ---------------------------------------------------------------------------

export function planDe(maquinaId: number): Mantenimiento[] {
  return getDb()
    .prepare(`SELECT * FROM micho_mantenimientos WHERE maquina_id = ? ORDER BY orden, id`)
    .all(maquinaId) as Mantenimiento[];
}

export function obtenerMantenimiento(id: number): Mantenimiento | null {
  return (getDb().prepare(`SELECT * FROM micho_mantenimientos WHERE id = ?`).get(id) as Mantenimiento | undefined) ?? null;
}

export type DatosMantenimiento = {
  tarea: string;
  cada_horas?: number | null;
  cada_dias?: number | null;
  material?: string | null;
  fuente?: string | null;
};

function intervalo(n: number | null | undefined): number | null {
  return numeroValido(n) && n > 0 ? n : null;
}

/** Adds a task to the plan, or changes the one with that id. Needs a name and an interval in hours or days. */
export function guardarMantenimiento(maquinaId: number, datos: DatosMantenimiento & { id?: number | null }): Mantenimiento {
  const tarea = datos.tarea?.trim();
  if (!tarea) throw new ErrorMantenimiento('Falta qué se hace');
  const cadaHoras = intervalo(datos.cada_horas);
  const cadaDias = intervalo(datos.cada_dias) === null ? null : Math.round(datos.cada_dias!);
  if (cadaHoras === null && cadaDias === null) throw new ErrorMantenimiento('Falta cada cuántas horas o cada cuántos días');
  const db = getDb();
  if (datos.id) {
    const actual = obtenerMantenimiento(datos.id);
    if (!actual || actual.maquina_id !== maquinaId) throw new ErrorMantenimiento('Ese mantenimiento no es de esta máquina');
    db.prepare(`UPDATE micho_mantenimientos SET tarea = ?, cada_horas = ?, cada_dias = ?, material = ?, fuente = ? WHERE id = ?`).run(
      tarea,
      cadaHoras,
      cadaDias,
      datos.material?.trim() || null,
      datos.fuente?.trim() || null,
      datos.id
    );
    return obtenerMantenimiento(datos.id)!;
  }
  const orden = (
    db.prepare(`SELECT COALESCE(MAX(orden), 0) + 1 AS n FROM micho_mantenimientos WHERE maquina_id = ?`).get(maquinaId) as { n: number }
  ).n;
  const info = db
    .prepare(
      `INSERT INTO micho_mantenimientos (maquina_id, tarea, cada_horas, cada_dias, material, fuente, orden) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(maquinaId, tarea, cadaHoras, cadaDias, datos.material?.trim() || null, datos.fuente?.trim() || null, orden);
  return obtenerMantenimiento(Number(info.lastInsertRowid))!;
}

/** Takes it out of the plan, with the times it was done. */
export function borrarMantenimiento(id: number): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare(`DELETE FROM micho_mantenimiento_hechos WHERE mantenimiento_id = ?`).run(id);
    db.prepare(`DELETE FROM micho_mantenimientos WHERE id = ?`).run(id);
  })();
}

/** "Lubricar ejes", "lubricar los ejes X/Y" and "Lubricar ejes X Y" are the same task. */
function plano(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The task of a machine's plan that a name points to: exact, else the only one that contains it. */
export function buscarMantenimiento(maquinaId: number, texto: string): Mantenimiento | string {
  const plan = planDe(maquinaId);
  if (!plan.length) return 'Esta máquina no tiene plan de mantenimiento';
  const t = plano(texto);
  const exacta = plan.find((m) => plano(m.tarea) === t);
  if (exacta) return exacta;
  const palabras = t.split(' ').filter(Boolean);
  const parecidas = plan.filter((m) => palabras.every((p) => plano(m.tarea).includes(p)));
  if (parecidas.length === 1) return parecidas[0];
  return parecidas.length
    ? `Hay varias que dicen "${texto}": ${parecidas.map((m) => m.tarea).join(' · ')}`
    : `No hay "${texto}" en su plan. Tiene: ${plan.map((m) => m.tarea).join(' · ')}`;
}

/** The machine's print hours at the end of a day. */
export function horasAl(maquinaId: number, fecha: string): number {
  return Math.round(filasHoras(maquinaId).reduce((s, f) => s + horasEnRango(f, '0000-01-01', fecha), 0) * 100) / 100;
}

/** Writes that it was done (today unless said), with the hours the machine had that day. */
export function marcarHecho(
  mantenimientoId: number,
  datos: { fecha?: string | null; nota?: string | null } = {},
  hoy = hoyLocal()
): Hecho {
  const m = obtenerMantenimiento(mantenimientoId);
  if (!m) throw new ErrorMantenimiento('No existe ese mantenimiento');
  const fecha = datos.fecha ?? hoy;
  if (!esFecha(fecha)) throw new ErrorMantenimiento('fecha: AAAA-MM-DD');
  if (fecha > hoy) throw new ErrorMantenimiento('No se puede anotar como hecho en el futuro');
  const info = getDb()
    .prepare(`INSERT INTO micho_mantenimiento_hechos (mantenimiento_id, fecha, horas_maquina, nota) VALUES (?, ?, ?, ?)`)
    .run(mantenimientoId, fecha, horasAl(m.maquina_id, fecha), datos.nota?.trim() || null);
  return getDb().prepare(`SELECT * FROM micho_mantenimiento_hechos WHERE id = ?`).get(Number(info.lastInsertRowid)) as Hecho;
}

export function borrarHecho(id: number): void {
  getDb().prepare(`DELETE FROM micho_mantenimiento_hechos WHERE id = ?`).run(id);
}

export type HechoConTarea = Hecho & { tarea: string; maquina_id: number };

/** What was done on a machine, newest first. */
export function hechosDe(maquinaId: number, limite = 30): HechoConTarea[] {
  return getDb()
    .prepare(
      `SELECT h.*, m.tarea, m.maquina_id FROM micho_mantenimiento_hechos h JOIN micho_mantenimientos m ON m.id = h.mantenimiento_id
        WHERE m.maquina_id = ? ORDER BY h.fecha DESC, h.id DESC LIMIT ?`
    )
    .all(maquinaId, limite) as HechoConTarea[];
}

function ultimoHecho(mantenimientoId: number): Hecho | null {
  return (
    (getDb()
      .prepare(`SELECT * FROM micho_mantenimiento_hechos WHERE mantenimiento_id = ? ORDER BY fecha DESC, id DESC LIMIT 1`)
      .get(mantenimientoId) as Hecho | undefined) ?? null
  );
}

// ---------------------------------------------------------------------------
// When it is due
// ---------------------------------------------------------------------------

export const ESTADOS_MANT = ['toca', 'pronto', 'al día'] as const;
export type EstadoMant = (typeof ESTADOS_MANT)[number];

export type Pronostico = {
  tarea: Mantenimiento;
  ultimo: Hecho | null;
  /** Print hours since it was last done (since the machine's first print when never). */
  horasDesde: number;
  diasDesde: number | null;
  /** Share of the interval used up: 1 = due now, over 1 = overdue. */
  avance: number;
  /** Print hours left (negative = overdue by that much); null without an hour interval. */
  faltanHoras: number | null;
  /** The day it falls due, by hours at the recent pace or by calendar, whichever comes first. */
  fecha: string | null;
  faltanDias: number | null;
  estado: EstadoMant;
};

/**
 * Never done: the calendar counts from the machine's first print written down,
 * or, with no prints at all, from the day the task went into its plan — a
 * machine nobody has logged use of is not overdue on day one.
 */
function pronosticar(m: Mantenimiento, horas: ResumenHoras, hoy: string): Pronostico {
  const ultimo = ultimoHecho(m.id);
  const horasDesde = Math.max(0, horas.total - (ultimo?.horas_maquina ?? 0));
  const base = ultimo?.fecha ?? horas.primerDia ?? m.created_at.slice(0, 10);
  const diasDesde = Math.max(0, diasEntre(base, hoy));
  const avanceH = m.cada_horas ? horasDesde / m.cada_horas : 0;
  const avanceD = m.cada_dias ? diasDesde / m.cada_dias : 0;
  const avance = Math.max(avanceH, avanceD);
  const faltanHoras = m.cada_horas ? Math.round((m.cada_horas - horasDesde) * 10) / 10 : null;

  const fechas: string[] = [];
  if (faltanHoras !== null) {
    if (faltanHoras <= 0) fechas.push(hoy);
    else if (horas.confiable && horas.horasDia && horas.horasDia > 0) {
      fechas.push(sumarDias(hoy, Math.ceil(faltanHoras / horas.horasDia)));
    }
  }
  if (m.cada_dias) {
    const porCalendario = sumarDias(base, m.cada_dias);
    fechas.push(porCalendario < hoy ? hoy : porCalendario);
  }
  const fecha = fechas.length ? fechas.sort()[0] : null;
  const faltanDias = fecha ? diasEntre(hoy, fecha) : null;
  const estado: EstadoMant = avance >= 1 ? 'toca' : avance >= UMBRAL_PRONTO ? 'pronto' : 'al día';
  return { tarea: m, ultimo, horasDesde: Math.round(horasDesde * 10) / 10, diasDesde, avance, faltanHoras, fecha, faltanDias, estado };
}

const PESO_ESTADO: Record<EstadoMant, number> = { toca: 0, pronto: 1, 'al día': 2 };

/** Hours of the machine and its plan, what is due first. */
export function pronostico(maquina: Pick<Maquina, 'id'>, hoy = hoyLocal()): { horas: ResumenHoras; tareas: Pronostico[] } {
  const horas = resumenHoras(maquina.id, hoy);
  const tareas = planDe(maquina.id)
    .map((m) => pronosticar(m, horas, hoy))
    .sort(
      (a, b) =>
        PESO_ESTADO[a.estado] - PESO_ESTADO[b.estado] ||
        (a.estado === 'al día' ? (a.fecha ?? '9999').localeCompare(b.fecha ?? '9999') : 0) ||
        b.avance - a.avance
    );
  return { horas, tareas };
}

/** Everything due now or soon, across the workshop, for the overview. */
export function pendientesTaller(hoy = hoyLocal()): { maquina: Maquina; p: Pronostico }[] {
  return listarMaquinas()
    .filter((m) => m.estado !== 'Fuera de servicio')
    .flatMap((maquina) => pronostico(maquina, hoy).tareas.filter((p) => p.estado !== 'al día').map((p) => ({ maquina, p })))
    .sort((a, b) => PESO_ESTADO[a.p.estado] - PESO_ESTADO[b.p.estado] || b.p.avance - a.p.avance);
}

/** One line: "faltan 23 h · ~9 días (25 dic)", "toca desde hace 19 h", "cada 30 días: 4 dic". */
export function textoPronostico(p: Pronostico, hoy = hoyLocal()): string {
  const partes: string[] = [];
  if (p.faltanHoras !== null) {
    partes.push(p.faltanHoras <= 0 ? `se pasó por ${horasTexto(-p.faltanHoras)}` : `faltan ${horasTexto(p.faltanHoras)}`);
  }
  if (p.fecha && p.estado !== 'toca') {
    const cuando = p.faltanDias === 0 ? 'hoy' : p.faltanDias === 1 ? 'mañana' : `~${p.faltanDias} días`;
    partes.push(`${cuando} (${fechaCorta(p.fecha, hoy)})`);
  } else if (p.estado === 'toca' && p.faltanHoras === null && p.diasDesde !== null && p.tarea.cada_dias) {
    partes.push(`han pasado ${p.diasDesde} días`);
  }
  return partes.join(' · ');
}

// ---------------------------------------------------------------------------
// Suggested plans per model
// ---------------------------------------------------------------------------

/** The suggested plan for a machine: its model's, else the general one for its type. */
export function plantillaPara(m: Pick<Maquina, 'nombre' | 'tipo'>): PlantillaMantenimiento | null {
  const modelo = plano(modeloDeMaquina(m.nombre));
  return (
    PLANTILLAS_MANTENIMIENTO.find((p) => p.modelos.some((x) => plano(x) === modelo)) ??
    PLANTILLAS_MANTENIMIENTO.find((p) => p.general === m.tipo) ??
    null
  );
}

/** Adds the suggested tasks the machine does not have yet (by name). Returns how many it added. */
export function aplicarPlantilla(m: Pick<Maquina, 'id' | 'nombre' | 'tipo'>): number {
  const plantilla = plantillaPara(m);
  if (!plantilla) return 0;
  const tiene = new Set(planDe(m.id).map((x) => plano(x.tarea)));
  const db = getDb();
  let n = 0;
  db.transaction(() => {
    for (const t of plantilla.tareas) {
      if (tiene.has(plano(t.tarea))) continue;
      guardarMantenimiento(m.id, { ...t, fuente: t.fuente ?? plantilla.fuente });
      n++;
    }
  })();
  return n;
}
