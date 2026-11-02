import { getDb } from '@/lib/db/client';
import { costeoDe, costoDeVariante, NOMBRE_INSUMO_SQL, tieneStock } from '@/lib/micho/costos';
import { type Pieza, piezasDe } from '@/lib/micho/sets';

/** Made without saying which of its variants, when they take different things. */
export class VarianteFaltante extends Error {
  constructor(readonly variantes: string[]) {
    super(`Elige la variante: ${variantes.join(', ')}`);
  }
}

/**
 * What is on the shelf: materials by supply and colour, finished products by
 * product and variant. Every change goes through `mover…` so it also lands in
 * micho_movimientos — a stock number nobody can explain is not worth keeping.
 */

export const MOTIVOS = ['entrada', 'fabricación', 'venta', 'salida', 'ajuste'] as const;
export type Motivo = (typeof MOTIVOS)[number];

export type StockMaterial = {
  id: number;
  insumo_id: number;
  insumo: string;
  tipo: string;
  unidad: string;
  color: string;
  cantidad: number;
  minimo: number | null;
  /** At or under its minimum, or already negative. */
  bajo: boolean;
};

export type StockProducto = { slug: string; variante: string; cantidad: number };

export type Movimiento = {
  id: number;
  tipo: 'material' | 'producto';
  insumo_id: number | null;
  slug: string | null;
  detalle: string;
  delta: number;
  motivo: string;
  nota: string | null;
  created_at: string;
  insumo: string | null;
  unidad: string | null;
};

function limpio(s: string | null | undefined): string {
  return (s ?? '').trim();
}

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

export function listarStockMateriales(): StockMaterial[] {
  const filas = getDb()
    .prepare(
      `SELECT s.id, s.insumo_id, ${NOMBRE_INSUMO_SQL} AS insumo, i.tipo, i.unidad, s.color, s.cantidad, s.minimo
         FROM micho_stock_materiales s JOIN micho_insumos i ON i.id = s.insumo_id
        ORDER BY i.nombre COLLATE NOCASE, i.marca COLLATE NOCASE, s.color COLLATE NOCASE`
    )
    .all() as Omit<StockMaterial, 'bajo'>[];
  return filas.map((f) => ({ ...f, bajo: f.cantidad < 0 || (f.minimo !== null && f.cantidad <= f.minimo) }));
}

/** Adds (or with a negative delta, takes) material; creates the row the first time. */
export function moverMaterial(
  insumoId: number,
  color: string | null,
  delta: number,
  motivo: Motivo,
  nota?: string | null,
  slug?: string | null
): void {
  const db = getDb();
  const c = limpio(color);
  db.transaction(() => {
    db.prepare(
      `INSERT INTO micho_stock_materiales (insumo_id, color, cantidad) VALUES (?, ?, ?)
       ON CONFLICT(insumo_id, color) DO UPDATE SET cantidad = cantidad + excluded.cantidad,
                                                   updated_at = CURRENT_TIMESTAMP`
    ).run(insumoId, c, delta);
    db.prepare(
      `INSERT INTO micho_movimientos (tipo, insumo_id, slug, detalle, delta, motivo, nota)
       VALUES ('material', ?, ?, ?, ?, ?, ?)`
    ).run(insumoId, slug ?? null, c, delta, motivo, nota ?? null);
  })();
}

/** Sets the counted amount (and the minimum); the difference is logged as an ajuste. */
export function fijarMaterial(
  insumoId: number,
  color: string | null,
  cantidad: number,
  minimo: number | null,
  nota?: string | null
): void {
  const db = getDb();
  const c = limpio(color);
  db.transaction(() => {
    const actual = db
      .prepare(`SELECT cantidad FROM micho_stock_materiales WHERE insumo_id = ? AND color = ?`)
      .get(insumoId, c) as { cantidad: number } | undefined;
    const delta = cantidad - (actual?.cantidad ?? 0);
    if (delta !== 0) moverMaterial(insumoId, c, delta, 'ajuste', nota);
    db.prepare(
      `INSERT INTO micho_stock_materiales (insumo_id, color, cantidad, minimo) VALUES (?, ?, ?, ?)
       ON CONFLICT(insumo_id, color) DO UPDATE SET minimo = excluded.minimo, updated_at = CURRENT_TIMESTAMP`
    ).run(insumoId, c, cantidad, minimo);
  })();
}

/** Removes an empty material row, e.g. a colour you no longer buy. */
export function quitarStockMaterial(id: number): boolean {
  const info = getDb().prepare(`DELETE FROM micho_stock_materiales WHERE id = ? AND cantidad = 0`).run(id);
  return info.changes > 0;
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

export function listarStockProductos(): StockProducto[] {
  return getDb()
    .prepare(`SELECT slug, variante, cantidad FROM micho_stock_productos ORDER BY slug, variante COLLATE NOCASE`)
    .all() as StockProducto[];
}

/** slug → total units and the per-variant breakdown. */
export function stockPorProducto(): Map<string, { total: number; variantes: StockProducto[] }> {
  const out = new Map<string, { total: number; variantes: StockProducto[] }>();
  for (const s of listarStockProductos()) {
    const e = out.get(s.slug) ?? { total: 0, variantes: [] };
    e.total += s.cantidad;
    e.variantes.push(s);
    out.set(s.slug, e);
  }
  return out;
}

export function moverProducto(
  slug: string,
  variante: string | null,
  delta: number,
  motivo: Motivo,
  nota?: string | null
): void {
  const db = getDb();
  const v = limpio(variante);
  db.transaction(() => {
    db.prepare(
      `INSERT INTO micho_stock_productos (slug, variante, cantidad) VALUES (?, ?, ?)
       ON CONFLICT(slug, variante) DO UPDATE SET cantidad = cantidad + excluded.cantidad,
                                                updated_at = CURRENT_TIMESTAMP`
    ).run(slug, v, delta);
    db.prepare(
      `INSERT INTO micho_movimientos (tipo, slug, detalle, delta, motivo, nota) VALUES ('producto', ?, ?, ?, ?, ?)`
    ).run(slug, v, delta, motivo, nota ?? null);
  })();
}

export function fijarProducto(slug: string, variante: string | null, cantidad: number, nota?: string | null): void {
  const actual = listarStockProductos().find((s) => s.slug === slug && s.variante === limpio(variante));
  const delta = cantidad - (actual?.cantidad ?? 0);
  if (delta !== 0) moverProducto(slug, variante, delta, 'ajuste', nota);
}

/**
 * Registers `piezas` made of a product. With `descontar`, the materials and
 * packaging in its cost sheet are taken from stock: quantity per piece × pieces,
 * matching the line's colour (a line without colour takes the colourless row).
 * Machine time and labour have no stock and are skipped; everything else (material,
 * packaging, consumables, parts) comes off. A product whose variants take
 * different things must be made as one of them, which also gives the stock row
 * the variant's own spelling. Returns the rows left negative, so the page can
 * say what you did not actually have.
 */
export function fabricar(
  slug: string,
  variante: string | null,
  piezas: number,
  descontar: boolean,
  nota?: string | null
): StockMaterial[] {
  const db = getDb();
  const costeo = costeoDe(slug);
  const hecha = costeo ? costoDeVariante(costeo, variante) : null;
  if (costeo && !hecha) throw new VarianteFaltante(costeo.variantes.map((v) => v.nombre));
  let tocados: { insumo_id: number; color: string }[] = [];
  db.transaction(() => {
    moverProducto(slug, hecha?.nombre || variante, piezas, 'fabricación', nota);
    if (!descontar) return;
    const lineas = hecha?.lineas.filter((l) => tieneStock(l.tipo)) ?? [];
    for (const l of lineas) {
      moverMaterial(l.insumo_id, l.color, -l.cantidad * piezas, 'fabricación', `${piezas} pz`, slug);
    }
    tocados = lineas.map((l) => ({ insumo_id: l.insumo_id, color: limpio(l.color) }));
  })();
  return listarStockMateriales().filter(
    (s) => s.cantidad < 0 && tocados.some((t) => t.insumo_id === s.insumo_id && t.color === s.color)
  );
}

// ---------------------------------------------------------------------------
// Sets: no stock of their own, they are put together from their pieces
// ---------------------------------------------------------------------------

export type Disponibles = {
  /** Whole sets the pieces on the shelf add up to. */
  total: number;
  porPieza: { slug: string; hay: number; alcanzan: number }[];
};

/**
 * How many of a set can be put together from the stock of its pieces. A piece
 * with a fixed variant counts only that variant; otherwise every variant
 * counts, since the sale picks one. Null when the product has no pieces.
 */
export function disponiblesSet(
  piezas: Pieza[],
  stock: Map<string, { total: number; variantes: StockProducto[] }> = stockPorProducto()
): Disponibles | null {
  if (!piezas.length) return null;
  const porPieza = piezas.map((p) => {
    const s = stock.get(p.slug);
    const hay =
      p.variante !== null ? (s?.variantes.find((v) => v.variante === limpio(p.variante))?.cantidad ?? 0) : (s?.total ?? 0);
    return { slug: p.slug, hay, alcanzan: Math.max(0, Math.floor(hay / p.cantidad)) };
  });
  return { total: Math.min(...porPieza.map((p) => p.alcanzan)), porPieza };
}

/**
 * Sells `n` of a set: each piece comes off the shelf, its quantity × n, from
 * its fixed variant or the one chosen for this sale, and is recorded as a sale
 * of that piece naming the set; so does what the set takes of its own that has
 * stock, like its box. Returns the pieces left negative, so the page can say
 * what was not actually there.
 */
export function venderSet(
  slug: string,
  nombre: string,
  n: number,
  elegidas: Map<string, string | null>,
  nota?: string | null
): StockProducto[] {
  const piezas = piezasDe(slug);
  if (!piezas.length) throw new Error('Ese producto no se forma de otros');
  const tocados: { slug: string; variante: string }[] = [];
  getDb().transaction(() => {
    for (const p of piezas) {
      const variante = p.variante ?? elegidas.get(p.slug) ?? null;
      moverProducto(p.slug, variante, -p.cantidad * n, 'venta', [`set: ${nombre}`, nota].filter(Boolean).join(' · '));
      tocados.push({ slug: p.slug, variante: limpio(variante) });
    }
    // A set is never made, so what it takes of its own (the box the pieces
    // ship in) comes off the shelf when it is sold.
    for (const l of costeoDe(slug)?.lineas.filter((l) => !l.variante && tieneStock(l.tipo)) ?? []) {
      moverMaterial(l.insumo_id, l.color, -l.cantidad * n, 'venta', `${n} pz`, slug);
    }
  })();
  return listarStockProductos().filter(
    (s) => s.cantidad < 0 && tocados.some((t) => t.slug === s.slug && t.variante === s.variante)
  );
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

export function movimientos(filtro: { slug?: string; limite?: number } = {}): Movimiento[] {
  const where = filtro.slug ? `WHERE m.slug = ?` : '';
  const params: unknown[] = filtro.slug ? [filtro.slug] : [];
  return getDb()
    .prepare(
      `SELECT m.*, ${NOMBRE_INSUMO_SQL} AS insumo, i.unidad FROM micho_movimientos m
         LEFT JOIN micho_insumos i ON i.id = m.insumo_id
       ${where} ORDER BY m.id DESC LIMIT ?`
    )
    .all(...params, filtro.limite ?? 50) as Movimiento[];
}
