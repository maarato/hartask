import { getDb } from '@/lib/db/client';

/**
 * A product made of other products — a set, a pair — lists its pieces here:
 * which products, how many of each and, optionally, which variant (a colour)
 * always goes in. Its cost adds up its pieces' (costos.ts) and selling it takes
 * each piece off the stock (stock.ts). This module only knows which pieces a
 * product has, so both can depend on it without depending on each other.
 */

export type Pieza = {
  /** The product that is a piece. */
  slug: string;
  cantidad: number;
  /** A variant that always goes in this set; null leaves it to the sale. */
  variante: string | null;
};

export function piezasDe(slug: string): Pieza[] {
  return getDb()
    .prepare(`SELECT pieza_slug AS slug, cantidad, variante FROM micho_producto_piezas WHERE slug = ? ORDER BY rowid`)
    .all(slug) as Pieza[];
}

/** set slug → its pieces, for pages that cost or stock every product. */
export function todasLasPiezas(): Map<string, Pieza[]> {
  const filas = getDb()
    .prepare(`SELECT slug AS set_slug, pieza_slug AS slug, cantidad, variante FROM micho_producto_piezas ORDER BY rowid`)
    .all() as (Pieza & { set_slug: string })[];
  const out = new Map<string, Pieza[]>();
  for (const { set_slug, ...p } of filas) out.set(set_slug, [...(out.get(set_slug) ?? []), p]);
  return out;
}

/** Whether `slug` is `buscado` or has it among its pieces, at any depth. */
function contiene(slug: string, buscado: string, piezas: Map<string, Pieza[]>, vistos = new Set<string>()): boolean {
  if (slug === buscado) return true;
  if (vistos.has(slug)) return false;
  vistos.add(slug);
  return (piezas.get(slug) ?? []).some((p) => contiene(p.slug, buscado, piezas, vistos));
}

/**
 * Adds a piece, or changes how many and which variant if it is already there.
 * Refuses a product as its own piece, directly or through another set, since
 * its cost would have no end.
 */
export function ponerPieza(slug: string, pieza: { slug: string; cantidad?: number | null; variante?: string | null }): void {
  if (contiene(pieza.slug, slug, todasLasPiezas())) throw new Error('Un producto no puede ser pieza de sí mismo');
  const cantidad = pieza.cantidad && Number.isInteger(pieza.cantidad) && pieza.cantidad > 0 ? pieza.cantidad : 1;
  getDb()
    .prepare(
      `INSERT INTO micho_producto_piezas (slug, pieza_slug, cantidad, variante) VALUES (?, ?, ?, ?)
       ON CONFLICT(slug, pieza_slug) DO UPDATE SET cantidad = excluded.cantidad, variante = excluded.variante`
    )
    .run(slug, pieza.slug, cantidad, pieza.variante?.trim() || null);
}

export function quitarPieza(slug: string, piezaSlug: string): void {
  getDb().prepare(`DELETE FROM micho_producto_piezas WHERE slug = ? AND pieza_slug = ?`).run(slug, piezaSlug);
}
