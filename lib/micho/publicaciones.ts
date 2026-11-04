import { getDb } from '@/lib/db/client';

/**
 * Where a validated product is already for sale, checked by hand on its page.
 * A fixed list for now: Mercado Libre, the own Tiendanube store and Cults3D
 * (where the STL file is sold, not the piece).
 */
export const PUBLICACIONES = [
  { clave: 'ml', nombre: 'Publicado en ML', detalle: 'Mercado Libre' },
  { clave: 'tienda', nombre: 'Publicado en Tienda', detalle: 'Tiendanube, la tienda propia' },
  { clave: 'cults', nombre: 'Publicado en Cults3D', detalle: 'el archivo STL' }
] as const;

export type ClavePublicacion = (typeof PUBLICACIONES)[number]['clave'];

export function esPublicacion(c: string | null | undefined): c is ClavePublicacion {
  return PUBLICACIONES.some((p) => p.clave === c);
}

/** Each place the product is checked as published in, with the day it was checked. */
export function publicacionesDe(slug: string): Map<ClavePublicacion, string> {
  const filas = getDb()
    .prepare(`SELECT canal, created_at FROM micho_producto_publicaciones WHERE slug = ?`)
    .all(slug) as { canal: string; created_at: string }[];
  return new Map(filas.filter((f) => esPublicacion(f.canal)).map((f) => [f.canal as ClavePublicacion, f.created_at.slice(0, 10)]));
}

/** Today on the PC's clock: SQLite's CURRENT_TIMESTAMP is UTC, already tomorrow on a Mexican evening. */
function hoyLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Checking it again keeps the first day; unchecking forgets it. */
export function marcarPublicacion(slug: string, clave: ClavePublicacion, publicado: boolean): void {
  const db = getDb();
  if (publicado) {
    db.prepare(`INSERT OR IGNORE INTO micho_producto_publicaciones (slug, canal, created_at) VALUES (?, ?, ?)`).run(
      slug,
      clave,
      hoyLocal()
    );
  } else {
    db.prepare(`DELETE FROM micho_producto_publicaciones WHERE slug = ? AND canal = ?`).run(slug, clave);
  }
}
