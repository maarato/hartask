import { getDb } from '@/lib/db/client';
import { mismoColor } from '@/lib/micho/colores';
import { NOMBRE_INSUMO_SQL } from '@/lib/micho/costos';
import { colaDe, consumiblesDe, type Maquina, moverTrabajo, obtenerTrabajo, type Trabajo } from '@/lib/micho/maquinas';
import { fabricar, type StockMaterial } from '@/lib/micho/stock';

/**
 * Filament spools and the grams they have left. A spool is loaded when a
 * machine slot points at it (micho_maquina_consumibles.carrete_id); a live one
 * no slot points at is on the shelf; `terminado_at` means it ran out. Every
 * change lands in micho_carrete_movs, so "where did those 300 g go" has an
 * answer: which machine printed what, and when.
 */

/** Under this, a spool is shown as running low. */
export const POCO_FILAMENTO_G = 100;

export const MOTIVOS_CARRETE = ['alta', 'carga', 'descarga', 'impresión', 'ajuste', 'se acabó'] as const;
export type MotivoCarrete = (typeof MOTIVOS_CARRETE)[number];

export type Carrete = {
  id: number;
  insumo_id: number | null;
  insumo: string | null;
  color: string | null;
  /** Grams left, net of the empty spool. */
  gramos: number;
  /** What it had when it was registered: the bar is measured against this. */
  gramos_inicial: number;
  nota: string | null;
  terminado_at: string | null;
  created_at: string;
  updated_at: string;
  /** Where it is loaded; all null when it is on the shelf (or ran out). */
  maquina_id: number | null;
  maquina: string | null;
  maquina_slug: string | null;
  ranura: number | null;
};

export type MovCarrete = {
  id: number;
  carrete_id: number;
  maquina_id: number | null;
  ranura: number | null;
  delta: number;
  motivo: MotivoCarrete;
  trabajo_id: number | null;
  producto_slug: string | null;
  piezas: number | null;
  descripcion: string | null;
  created_at: string;
  color: string | null;
  insumo: string | null;
  maquina: string | null;
  maquina_slug: string | null;
};

export type DatosCarrete = {
  insumoId?: number | null;
  color?: string | null;
  /** Grams it has now. */
  gramos: number;
  /** Grams it had new (1000 for a 1 kg spool); defaults to `gramos`. */
  gramosInicial?: number | null;
  nota?: string | null;
};

export type Gasto = {
  gramos: number;
  trabajoId?: number | null;
  productoSlug?: string | null;
  piezas?: number | null;
  descripcion?: string | null;
};

/** Something the person asked that cannot be done as asked; the message says why, in Spanish. */
export class ErrorCarrete extends Error {}

const SELECT_CARRETES = `
  SELECT c.*, ${NOMBRE_INSUMO_SQL} AS insumo, r.maquina_id, r.ranura,
         COALESCE(m.apodo, m.nombre) AS maquina, m.slug AS maquina_slug
    FROM micho_carretes c
    LEFT JOIN micho_insumos i ON i.id = c.insumo_id
    LEFT JOIN micho_maquina_consumibles r ON r.carrete_id = c.id
    LEFT JOIN micho_maquinas m ON m.id = r.maquina_id`;

function limpio(s: string | null | undefined): string | null {
  const t = (s ?? '').trim();
  return t.length ? t : null;
}

function gramosValidos(g: number, campo = 'Los gramos'): number {
  if (!Number.isFinite(g) || g < 0) throw new ErrorCarrete(`${campo} deben ser un número de 0 para arriba`);
  return Math.round(g * 10) / 10;
}

/** "Verde PLA · 780 g": how a spool is named in lists and messages. */
export function nombreCarrete(c: Pick<Carrete, 'color' | 'insumo' | 'gramos'>): string {
  const que = [c.color, c.insumo].filter(Boolean).join(' ') || 'Filamento';
  return `${que} · ${Math.round(c.gramos)} g`;
}

/** Share of the spool left, 0 to 100, for the bar. */
export function porcentaje(c: Pick<Carrete, 'gramos' | 'gramos_inicial'>): number {
  if (!(c.gramos_inicial > 0)) return c.gramos > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, Math.round((c.gramos / c.gramos_inicial) * 100)));
}

export function esPoco(c: Pick<Carrete, 'gramos'>): boolean {
  return c.gramos < POCO_FILAMENTO_G;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export function obtenerCarrete(id: number): Carrete | null {
  return (getDb().prepare(`${SELECT_CARRETES} WHERE c.id = ?`).get(id) as Carrete | undefined) ?? null;
}

export function carreteEn(maquinaId: number, ranura: number): Carrete | null {
  return (
    (getDb().prepare(`${SELECT_CARRETES} WHERE r.maquina_id = ? AND r.ranura = ?`).get(maquinaId, ranura) as
      | Carrete
      | undefined) ?? null
  );
}

/**
 * Spools by where they are: `cargados` (in a machine), `repisa` (live, not
 * loaded), `vivos` (both) or `terminados`. Loaded ones in machine and slot
 * order; the rest by colour.
 */
export function listarCarretes(estado: 'vivos' | 'cargados' | 'repisa' | 'terminados' = 'vivos'): Carrete[] {
  const where = {
    vivos: `c.terminado_at IS NULL`,
    cargados: `c.terminado_at IS NULL AND r.maquina_id IS NOT NULL`,
    repisa: `c.terminado_at IS NULL AND r.maquina_id IS NULL`,
    terminados: `c.terminado_at IS NOT NULL`
  }[estado];
  return getDb()
    .prepare(
      `${SELECT_CARRETES} WHERE ${where}
       ORDER BY r.maquina_id IS NULL, m.orden, r.ranura, ${estado === 'terminados' ? 'c.terminado_at DESC,' : ''}
                c.color COLLATE NOCASE, c.id`
    )
    .all() as Carrete[];
}

/** Newest first; by machine, by spool, or all. */
export function movimientosCarretes(filtro: { maquinaId?: number; carreteId?: number; limite?: number } = {}): MovCarrete[] {
  const conds: string[] = [];
  const params: unknown[] = [];
  if (filtro.maquinaId) {
    conds.push(`v.maquina_id = ?`);
    params.push(filtro.maquinaId);
  }
  if (filtro.carreteId) {
    conds.push(`v.carrete_id = ?`);
    params.push(filtro.carreteId);
  }
  return getDb()
    .prepare(
      `SELECT v.*, c.color, ${NOMBRE_INSUMO_SQL} AS insumo, COALESCE(m.apodo, m.nombre) AS maquina, m.slug AS maquina_slug
         FROM micho_carrete_movs v
         JOIN micho_carretes c ON c.id = v.carrete_id
         LEFT JOIN micho_insumos i ON i.id = c.insumo_id
         LEFT JOIN micho_maquinas m ON m.id = v.maquina_id
       ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}
       ORDER BY v.id DESC LIMIT ?`
    )
    .all(...params, filtro.limite ?? 30) as MovCarrete[];
}

/** Grams each finished job used, for the queue's history. */
export function gastoPorTrabajo(ids: number[]): Map<number, number> {
  if (!ids.length) return new Map();
  const filas = getDb()
    .prepare(
      `SELECT trabajo_id, -SUM(delta) AS gramos FROM micho_carrete_movs
        WHERE motivo = 'impresión' AND trabajo_id IN (${ids.map(() => '?').join(',')}) GROUP BY trabajo_id`
    )
    .all(...ids) as { trabajo_id: number; gramos: number }[];
  return new Map(filas.map((f) => [f.trabajo_id, f.gramos]));
}

// ---------------------------------------------------------------------------
// Which slot
// ---------------------------------------------------------------------------

/**
 * The slot a request means: the one given, the only one a single-slot machine
 * has, or the one whose loaded colour matches. Otherwise it says which slots
 * there are, so the question can be asked back.
 */
export function ranuraDe(m: Pick<Maquina, 'id' | 'ranuras' | 'nombre' | 'apodo'>, pedido: { ranura?: number | null; color?: string | null }): number {
  const nombre = m.apodo ?? m.nombre;
  if (pedido.ranura !== undefined && pedido.ranura !== null) {
    if (!Number.isInteger(pedido.ranura) || pedido.ranura < 1 || pedido.ranura > m.ranuras) {
      throw new ErrorCarrete(`La ${nombre} tiene ${m.ranuras === 1 ? '1 ranura' : `ranuras 1 a ${m.ranuras}`}`);
    }
    return pedido.ranura;
  }
  if (m.ranuras === 1) return 1;
  const slots = consumiblesDe(m);
  const color = limpio(pedido.color);
  if (color) {
    const con = slots.filter((s) => s.color && mismoColor(color, s.color));
    if (con.length === 1) return con[0].ranura;
  }
  const lista = slots.map((s) => `${s.ranura}: ${s.color ?? 'vacía'}`).join(', ');
  throw new ErrorCarrete(`¿Qué ranura de la ${nombre}? (${lista})`);
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

function registrar(mov: {
  carreteId: number;
  motivo: MotivoCarrete;
  delta?: number;
  maquinaId?: number | null;
  ranura?: number | null;
  trabajoId?: number | null;
  productoSlug?: string | null;
  piezas?: number | null;
  descripcion?: string | null;
}): void {
  getDb()
    .prepare(
      `INSERT INTO micho_carrete_movs (carrete_id, maquina_id, ranura, delta, motivo, trabajo_id, producto_slug, piezas, descripcion)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      mov.carreteId,
      mov.maquinaId ?? null,
      mov.ranura ?? null,
      mov.delta ?? 0,
      mov.motivo,
      mov.trabajoId ?? null,
      mov.productoSlug ?? null,
      mov.piezas ?? null,
      limpio(mov.descripcion)
    );
}

/** A new spool, on the shelf until it is loaded. */
export function crearCarrete(d: DatosCarrete): Carrete {
  const db = getDb();
  const gramos = gramosValidos(d.gramos);
  const inicial = Math.max(gramosValidos(d.gramosInicial ?? gramos, 'Los gramos de inicio'), gramos);
  return db.transaction((): Carrete => {
    const info = db
      .prepare(`INSERT INTO micho_carretes (insumo_id, color, gramos, gramos_inicial, nota) VALUES (?, ?, ?, ?, ?)`)
      .run(d.insumoId ?? null, limpio(d.color), gramos, inicial, limpio(d.nota));
    const id = Number(info.lastInsertRowid);
    registrar({ carreteId: id, motivo: 'alta', delta: gramos });
    return obtenerCarrete(id)!;
  })();
}

/**
 * Takes a spool out of wherever it is accounted: run out (asked, or nothing
 * left) or back on the shelf. The slot row is the caller's to change.
 */
function soltar(c: Carrete, seAcabo: boolean): void {
  const db = getDb();
  if (seAcabo || c.gramos <= 0) {
    db.prepare(
      `UPDATE micho_carretes SET gramos = 0, terminado_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(c.id);
    registrar({ carreteId: c.id, motivo: 'se acabó', delta: c.gramos > 0 ? -c.gramos : 0, maquinaId: c.maquina_id, ranura: c.ranura });
  } else {
    registrar({ carreteId: c.id, motivo: 'descarga', maquinaId: c.maquina_id, ranura: c.ranura });
  }
}

/**
 * Loads a live spool into a slot. What the slot had goes to the shelf (or is
 * marked as run out, if nothing was left); a spool loaded somewhere else is
 * taken from there, leaving that slot empty. Returns the spool taken out.
 */
export function cargarCarrete(maquinaId: number, ranura: number, carreteId: number): Carrete | null {
  const db = getDb();
  return db.transaction((): Carrete | null => {
    const c = obtenerCarrete(carreteId);
    if (!c) throw new ErrorCarrete('Ese carrete no existe');
    if (c.terminado_at) throw new ErrorCarrete('Ese carrete ya se acabó');
    if (c.maquina_id === maquinaId && c.ranura === ranura) return null;

    if (c.maquina_id !== null) {
      db.prepare(`DELETE FROM micho_maquina_consumibles WHERE maquina_id = ? AND ranura = ?`).run(c.maquina_id, c.ranura);
      registrar({ carreteId: c.id, motivo: 'descarga', maquinaId: c.maquina_id, ranura: c.ranura });
    }
    const anterior = carreteEn(maquinaId, ranura);
    if (anterior) soltar(anterior, false);

    db.prepare(
      `INSERT INTO micho_maquina_consumibles (maquina_id, ranura, insumo_id, color, nota, carrete_id) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(maquina_id, ranura) DO UPDATE SET insumo_id = excluded.insumo_id, color = excluded.color,
         nota = excluded.nota, carrete_id = excluded.carrete_id, updated_at = CURRENT_TIMESTAMP`
    ).run(maquinaId, ranura, c.insumo_id, c.color, c.nota, c.id);
    registrar({ carreteId: c.id, motivo: 'carga', maquinaId, ranura });
    return anterior ? obtenerCarrete(anterior.id) : null;
  })();
}

/** "Le puse un verde de 900 g": a new spool, loaded. Returns it and the one taken out. */
export function nuevoEnRanura(
  maquinaId: number,
  ranura: number,
  d: DatosCarrete
): { carrete: Carrete; anterior: Carrete | null } {
  return getDb().transaction(() => {
    const nuevo = crearCarrete(d);
    const anterior = cargarCarrete(maquinaId, ranura, nuevo.id);
    return { carrete: obtenerCarrete(nuevo.id)!, anterior };
  })();
}

/**
 * Empties a slot: its spool goes to the shelf, or is marked as run out with
 * `seAcabo` (or when it has nothing left). Returns that spool, if it had one.
 */
export function quitarDeRanura(maquinaId: number, ranura: number, seAcabo = false): Carrete | null {
  const db = getDb();
  return db.transaction((): Carrete | null => {
    const c = carreteEn(maquinaId, ranura);
    db.prepare(`DELETE FROM micho_maquina_consumibles WHERE maquina_id = ? AND ranura = ?`).run(maquinaId, ranura);
    if (!c) return null;
    soltar(c, seAcabo);
    return obtenerCarrete(c.id);
  })();
}

/** "Se acabó" for any spool, loaded or on the shelf. */
export function terminarCarrete(id: number): Carrete | null {
  const c = obtenerCarrete(id);
  if (!c || c.terminado_at) return c;
  if (c.maquina_id !== null) return quitarDeRanura(c.maquina_id, c.ranura!, true);
  getDb().transaction(() => soltar(c, true))();
  return obtenerCarrete(id);
}

/** What a print used, taken from the spool in that slot. Returns the spool after. */
export function gastar(maquinaId: number, ranura: number, g: Gasto): Carrete {
  const db = getDb();
  const gramos = gramosValidos(g.gramos);
  if (!(gramos > 0)) throw new ErrorCarrete('¿Cuántos gramos gastó?');
  return db.transaction((): Carrete => {
    const c = carreteEn(maquinaId, ranura);
    if (!c) throw new ErrorCarrete('Esa ranura no tiene un carrete con gramos: anota primero cuánto le queda');
    db.prepare(`UPDATE micho_carretes SET gramos = gramos - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(
      gramos,
      c.id
    );
    registrar({
      carreteId: c.id,
      motivo: 'impresión',
      delta: -gramos,
      maquinaId,
      ranura,
      trabajoId: g.trabajoId,
      productoSlug: g.productoSlug,
      piezas: g.piezas,
      descripcion: g.descripcion
    });
    return obtenerCarrete(c.id)!;
  })();
}

/** "Lo pesé y le quedan 350 g": sets what is left, logging the difference. */
export function fijarGramos(carreteId: number, gramos: number, nota?: string | null): Carrete {
  const db = getDb();
  const g = gramosValidos(gramos);
  return db.transaction((): Carrete => {
    const c = obtenerCarrete(carreteId);
    if (!c) throw new ErrorCarrete('Ese carrete no existe');
    if (c.terminado_at) throw new ErrorCarrete('Ese carrete ya se acabó');
    db.prepare(
      `UPDATE micho_carretes SET gramos = ?, gramos_inicial = MAX(gramos_inicial, ?), updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(g, g, c.id);
    if (g !== c.gramos) {
      registrar({ carreteId: c.id, motivo: 'ajuste', delta: g - c.gramos, maquinaId: c.maquina_id, ranura: c.ranura, descripcion: nota });
    }
    return obtenerCarrete(c.id)!;
  })();
}

/**
 * Grams left in a slot. With a spool, it is adjusted; a slot loaded with only
 * a material and colour gets its spool now, so from here on it is counted.
 */
export function anotarQuedan(maquinaId: number, ranura: number, gramos: number): Carrete {
  const db = getDb();
  return db.transaction((): Carrete => {
    const c = carreteEn(maquinaId, ranura);
    if (c) return fijarGramos(c.id, gramos);
    const slot = db
      .prepare(`SELECT insumo_id, color, nota FROM micho_maquina_consumibles WHERE maquina_id = ? AND ranura = ?`)
      .get(maquinaId, ranura) as { insumo_id: number | null; color: string | null; nota: string | null } | undefined;
    if (!slot || (!slot.insumo_id && !slot.color)) {
      throw new ErrorCarrete('Esa ranura está vacía: carga primero el filamento con su color');
    }
    const nuevo = crearCarrete({ insumoId: slot.insumo_id, color: slot.color, gramos, nota: slot.nota });
    db.prepare(`UPDATE micho_maquina_consumibles SET carrete_id = ?, updated_at = CURRENT_TIMESTAMP WHERE maquina_id = ? AND ranura = ?`).run(
      nuevo.id,
      maquinaId,
      ranura
    );
    registrar({ carreteId: nuevo.id, motivo: 'carga', maquinaId, ranura });
    return obtenerCarrete(nuevo.id)!;
  })();
}

/** Corrects what a spool is (a misspelt colour, the wrong material) or its note. */
export function corregirCarrete(id: number, d: { insumoId?: number | null; color?: string | null; nota?: string | null }): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      `UPDATE micho_carretes SET insumo_id = ?, color = ?, nota = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(d.insumoId ?? null, limpio(d.color), limpio(d.nota), id);
    db.prepare(
      `UPDATE micho_maquina_consumibles SET insumo_id = ?, color = ?, nota = ?, updated_at = CURRENT_TIMESTAMP WHERE carrete_id = ?`
    ).run(d.insumoId ?? null, limpio(d.color), limpio(d.nota), id);
  })();
}

// ---------------------------------------------------------------------------
// A print, start to end
// ---------------------------------------------------------------------------

export type Impresion = {
  /** Grams per slot; a slot at 0 is skipped. */
  gastos: { ranura: number; gramos: number }[];
  /**
   * The queue job it was; without one, the product's running job on this
   * machine, if there is one and the job is to be finished.
   */
  trabajoId?: number | null;
  productoSlug?: string | null;
  piezas?: number | null;
  descripcion?: string | null;
  /** Finish that job (default). */
  terminarTrabajo?: boolean;
  /** Also put the pieces in stock and take their materials, like "Fabriqué". */
  aStock?: boolean;
  variante?: string | null;
};

export type ResultadoImpresion = {
  carretes: Carrete[];
  /** The queue job it was booked against, after finishing it. */
  trabajo: Trabajo | null;
  /** With aStock: material rows left negative. */
  sinMaterial: StockMaterial[];
};

/**
 * "La K1 Max imprimió el gato y gastó 120 g": takes the grams from the spools,
 * finishes the queue job it was (the one given, or that product's job running
 * on this machine) and, when asked, puts the pieces in stock. All or nothing.
 */
export function registrarImpresion(maquinaId: number, imp: Impresion): ResultadoImpresion {
  const gastos = imp.gastos.filter((g) => g.gramos !== 0);
  return getDb().transaction((): ResultadoImpresion => {
    let trabajo = imp.trabajoId ? obtenerTrabajo(imp.trabajoId) : null;
    if (imp.trabajoId && (!trabajo || trabajo.maquina_id !== maquinaId)) {
      throw new ErrorCarrete('Ese trabajo no es de esta máquina');
    }
    if (!trabajo && imp.productoSlug && imp.terminarTrabajo !== false) {
      trabajo = colaDe(maquinaId).find((t) => t.estado === 'En curso' && t.producto_slug === imp.productoSlug) ?? null;
    }
    if (!gastos.length && !trabajo) throw new ErrorCarrete('¿Cuántos gramos gastó?');
    const slug = imp.productoSlug ?? trabajo?.producto_slug ?? null;
    const piezas = imp.piezas ?? trabajo?.piezas ?? null;
    const descripcion = imp.descripcion ?? trabajo?.descripcion ?? null;
    const carretes = gastos.map((g) =>
      gastar(maquinaId, g.ranura, { gramos: g.gramos, trabajoId: trabajo?.id, productoSlug: slug, piezas, descripcion })
    );
    if (trabajo && imp.terminarTrabajo !== false && (trabajo.estado === 'En cola' || trabajo.estado === 'En curso')) {
      trabajo = moverTrabajo(trabajo.id, 'Hecho');
    }
    const sinMaterial =
      imp.aStock && slug ? fabricar(slug, imp.variante ?? null, piezas ?? 1, true, trabajo ? 'desde la cola' : 'impresión') : [];
    return { carretes, trabajo, sinMaterial };
  })();
}
