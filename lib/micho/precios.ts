import { getDb } from '@/lib/db/client';

/**
 * Selling price per channel. A channel takes a percentage of the price, may
 * charge a fixed fee per sale, may withhold taxes, and the seller may absorb
 * shipping. Given a product's production cost, that is enough to say what a
 * price leaves and what price leaves the target profit. Each channel is its own
 * calculation, side by side: Mercado Libre Clásica and Premium are two of them.
 *
 * Nothing here guesses a channel's rates: unknown values stay null and count
 * as zero in the maths, which the page says out loud.
 */

export type Canal = {
  id: number;
  nombre: string;
  /** Percentage of the sale price the channel keeps (commission, payment fee). */
  comision_pct: number | null;
  /** Fixed amount per sale, in MXN. */
  cargo_fijo: number | null;
  /** Shipping the seller pays per sale, in MXN. */
  envio: number | null;
  /** ISR withheld, as a percentage of the price before IVA (Mercado Libre: 2.5). */
  retencion_isr_pct: number | null;
  /** IVA withheld, as a percentage of the price before IVA (Mercado Libre: 8). */
  retencion_iva_pct: number | null;
  /** The channel's own fee simulator, to check its rates against. */
  simulador_url: string | null;
  notas: string | null;
  orden: number;
  updated_at: string;
};

/** The channels the business sells on, created empty: their rates are the owner's to fill in. */
export const CANALES_BASICOS = ['Mercado Libre', 'Instagram', 'Tiendanube'];

/**
 * What each sale should leave once the production cost and the channel are
 * paid: a fixed amount plus a share of the cost.
 */
export type GananciaObjetivo = {
  /** MXN per sale, whatever the product. */
  fija: number;
  /** Percentage of the production cost on top. */
  pctCosto: number;
};

/**
 * $45 + 20% of the cost is what the prices set by hand come to: seven products
 * on Mercado Libre, all within ±$25 of it (2026-11-02). A fixed margin on the
 * price missed them by more, since big pieces sell for less than their cost
 * would ask.
 */
export const GANANCIA_POR_DEFECTO: GananciaObjetivo = { fija: 45, pctCosto: 20 };

/**
 * Prices include IVA; withholdings are taken from the price before it, as
 * Mercado Libre does: $289 → $249.14 → ISR 2.5% $6.23, IVA 8% $19.93.
 */
export const IVA = 0.16;

export type DatosCanal = {
  nombre: string;
  comision_pct?: number | null;
  cargo_fijo?: number | null;
  envio?: number | null;
  retencion_isr_pct?: number | null;
  retencion_iva_pct?: number | null;
  simulador_url?: string | null;
  notas?: string | null;
};

const COLUMNAS = ['comision_pct', 'cargo_fijo', 'envio', 'retencion_isr_pct', 'retencion_iva_pct', 'simulador_url', 'notas'] as const;

function valores(d: DatosCanal): (number | string | null)[] {
  return COLUMNAS.map((c) => d[c] ?? null);
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

export function listarCanales(): Canal[] {
  return getDb().prepare(`SELECT * FROM micho_canales ORDER BY orden, id`).all() as Canal[];
}

export function crearCanal(d: DatosCanal): Canal {
  const db = getDb();
  const orden = (db.prepare(`SELECT COALESCE(MAX(orden), 0) + 1 AS n FROM micho_canales`).get() as { n: number }).n;
  const info = db
    .prepare(
      `INSERT INTO micho_canales (nombre, ${COLUMNAS.join(', ')}, orden) VALUES (?, ${COLUMNAS.map(() => '?').join(', ')}, ?)`
    )
    .run(d.nombre, ...valores(d), orden);
  return db.prepare(`SELECT * FROM micho_canales WHERE id = ?`).get(info.lastInsertRowid) as Canal;
}

export function actualizarCanal(id: number, d: DatosCanal): void {
  getDb()
    .prepare(
      `UPDATE micho_canales SET nombre = ?, ${COLUMNAS.map((c) => `${c} = ?`).join(', ')},
              updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    )
    .run(d.nombre, ...valores(d), id);
}

/** Moves a channel one place up or down, so the variants of one channel can sit together. */
export function moverCanal(id: number, direccion: -1 | 1): void {
  const db = getDb();
  db.transaction(() => {
    const canales = listarCanales();
    const i = canales.findIndex((c) => c.id === id);
    const j = i + direccion;
    if (i < 0 || j < 0 || j >= canales.length) return;
    [canales[i], canales[j]] = [canales[j], canales[i]];
    // Renumbered from scratch: rows created together may share an orden.
    const fijar = db.prepare(`UPDATE micho_canales SET orden = ? WHERE id = ?`);
    canales.forEach((c, k) => fijar.run(k + 1, c.id));
  })();
}

/** Deletes a channel together with the prices and shipping set for it; returns how many prices went with it. */
export function borrarCanal(id: number): number {
  const db = getDb();
  return db.transaction(() => {
    const n =
      db.prepare(`DELETE FROM micho_precios WHERE canal_id = ?`).run(id).changes +
      db.prepare(`DELETE FROM micho_precios_variantes WHERE canal_id = ?`).run(id).changes;
    db.prepare(`DELETE FROM micho_producto_envios WHERE canal_id = ?`).run(id);
    db.prepare(`DELETE FROM micho_canales WHERE id = ?`).run(id);
    return n;
  })();
}

export function crearCanalesBasicos(): void {
  const existentes = new Set(listarCanales().map((c) => c.nombre.toLowerCase()));
  for (const nombre of CANALES_BASICOS) if (!existentes.has(nombre.toLowerCase())) crearCanal({ nombre });
}

// ---------------------------------------------------------------------------
// Target profit
// ---------------------------------------------------------------------------

const CLAVES_GANANCIA = { fija: 'ganancia_fija', pctCosto: 'ganancia_pct_costo' } as const;

export function gananciaObjetivo(): GananciaObjetivo {
  const leer = (clave: string, porDefecto: number) => {
    const fila = getDb().prepare(`SELECT valor FROM micho_config WHERE clave = ?`).get(clave) as
      | { valor: string }
      | undefined;
    const n = Number(fila?.valor);
    return fila && Number.isFinite(n) ? n : porDefecto;
  };
  return {
    fija: leer(CLAVES_GANANCIA.fija, GANANCIA_POR_DEFECTO.fija),
    pctCosto: leer(CLAVES_GANANCIA.pctCosto, GANANCIA_POR_DEFECTO.pctCosto)
  };
}

export function fijarGananciaObjetivo(g: GananciaObjetivo): void {
  const db = getDb();
  const fijar = db.prepare(
    `INSERT INTO micho_config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`
  );
  db.transaction(() => {
    fijar.run(CLAVES_GANANCIA.fija, String(g.fija));
    fijar.run(CLAVES_GANANCIA.pctCosto, String(g.pctCosto));
  })();
}

/** What a product of this production cost should leave per sale. */
export function gananciaPara(costo: number, g: GananciaObjetivo): number {
  return g.fija + (costo * g.pctCosto) / 100;
}

/** "$45 + 20% del costo", for the pages. */
export function textoGanancia(g: GananciaObjetivo): string {
  return `$${g.fija} + ${g.pctCosto}% del costo`;
}

/** Whether a sale's profit is a loss, short of the target, or at it. */
export function claseGanancia(ganancia: number, costo: number, g: GananciaObjetivo): string {
  return ganancia < 0 ? 'blocked' : ganancia < gananciaPara(costo, g) ? 'margen-bajo' : 'margen-ok';
}

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

/** slug → canal_id → price, for every product with a price somewhere. */
export function todosLosPrecios(): Map<string, Map<number, number>> {
  const filas = getDb().prepare(`SELECT slug, canal_id, precio FROM micho_precios`).all() as {
    slug: string;
    canal_id: number;
    precio: number;
  }[];
  const out = new Map<string, Map<number, number>>();
  for (const f of filas) {
    if (!out.has(f.slug)) out.set(f.slug, new Map());
    out.get(f.slug)!.set(f.canal_id, f.precio);
  }
  return out;
}

type PrecioVariante = { slug: string; variante: string; canal_id: number; precio: number };

function preciosDeVariantes(slug?: string): PrecioVariante[] {
  const db = getDb();
  return (
    slug
      ? db.prepare(`SELECT slug, variante, canal_id, precio FROM micho_precios_variantes WHERE slug = ?`).all(slug)
      : db.prepare(`SELECT slug, variante, canal_id, precio FROM micho_precios_variantes`).all()
  ) as PrecioVariante[];
}

/**
 * canal_id → price. With `variante`, that variant's own prices: a product whose
 * variants take different things is priced per variant.
 */
export function preciosDe(slug: string, variante?: string | null): Map<number, number> {
  const v = variante?.trim().toLowerCase();
  if (!v) return todosLosPrecios().get(slug) ?? new Map();
  return new Map(
    preciosDeVariantes(slug)
      .filter((p) => p.variante.toLowerCase() === v)
      .map((p) => [p.canal_id, p.precio])
  );
}

/**
 * Every price each product sells for, on any channel and, for the variants it
 * still has (`variantes`: slug → names), in any of them; for the price range on
 * cards.
 */
export function listasDePrecios(variantes: (slug: string) => string[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const poner = (slug: string, precio: number) => out.set(slug, [...(out.get(slug) ?? []), precio]);
  for (const [slug, porCanal] of todosLosPrecios()) for (const precio of porCanal.values()) poner(slug, precio);
  for (const p of preciosDeVariantes()) {
    if (variantes(p.slug).some((n) => n.toLowerCase() === p.variante.toLowerCase())) poner(p.slug, p.precio);
  }
  return out;
}

/** How many prices each channel has, products and variants together. */
export function preciosPorCanal(): Map<number, number> {
  const out = new Map<number, number>();
  for (const porCanal of todosLosPrecios().values()) for (const id of porCanal.keys()) out.set(id, (out.get(id) ?? 0) + 1);
  for (const p of preciosDeVariantes()) out.set(p.canal_id, (out.get(p.canal_id) ?? 0) + 1);
  return out;
}

/** Sets the price a product, or one of its variants, sells for on a channel; null removes it. */
export function fijarPrecio(slug: string, canalId: number, precio: number | null, variante?: string | null): void {
  const db = getDb();
  const v = variante?.trim();
  if (v) {
    if (precio === null) {
      db.prepare(`DELETE FROM micho_precios_variantes WHERE slug = ? AND variante = ? AND canal_id = ?`).run(slug, v, canalId);
      return;
    }
    db.prepare(
      `INSERT INTO micho_precios_variantes (slug, variante, canal_id, precio) VALUES (?, ?, ?, ?)
       ON CONFLICT(slug, variante, canal_id) DO UPDATE SET precio = excluded.precio, updated_at = CURRENT_TIMESTAMP`
    ).run(slug, v, canalId, precio);
    return;
  }
  if (precio === null) {
    db.prepare(`DELETE FROM micho_precios WHERE slug = ? AND canal_id = ?`).run(slug, canalId);
    return;
  }
  db.prepare(
    `INSERT INTO micho_precios (slug, canal_id, precio) VALUES (?, ?, ?)
     ON CONFLICT(slug, canal_id) DO UPDATE SET precio = excluded.precio, updated_at = CURRENT_TIMESTAMP`
  ).run(slug, canalId, precio);
}

// ---------------------------------------------------------------------------
// Shipping and parcel per product
// ---------------------------------------------------------------------------

/** slug → canal_id → what shipping that product costs there, where it is known. */
export function todosLosEnvios(): Map<string, Map<number, number>> {
  const filas = getDb().prepare(`SELECT slug, canal_id, envio FROM micho_producto_envios`).all() as {
    slug: string;
    canal_id: number;
    envio: number;
  }[];
  const out = new Map<string, Map<number, number>>();
  for (const f of filas) {
    if (!out.has(f.slug)) out.set(f.slug, new Map());
    out.get(f.slug)!.set(f.canal_id, f.envio);
  }
  return out;
}

export function enviosDe(slug: string): Map<number, number> {
  return todosLosEnvios().get(slug) ?? new Map();
}

/** A product's shipping on a channel; null removes it and the channel's usual one applies again. */
export function fijarEnvio(slug: string, canalId: number, envio: number | null): void {
  const db = getDb();
  if (envio === null) {
    db.prepare(`DELETE FROM micho_producto_envios WHERE slug = ? AND canal_id = ?`).run(slug, canalId);
    return;
  }
  db.prepare(
    `INSERT INTO micho_producto_envios (slug, canal_id, envio) VALUES (?, ?, ?)
     ON CONFLICT(slug, canal_id) DO UPDATE SET envio = excluded.envio, updated_at = CURRENT_TIMESTAMP`
  ).run(slug, canalId, envio);
}

/** The shipping a product pays on a channel: its own when known, the channel's usual one otherwise. */
export function envioDe(canal: Canal, envios: Map<number, number>): number {
  return envios.get(canal.id) ?? canal.envio ?? 0;
}

export type Paquete = {
  /** The product packed, box included, in grams, as weighed; null: the product plus its box. */
  peso_g: number | null;
  /** "15×15×10 cm". */
  medidas: string | null;
  /** The product unpacked, in grams. */
  peso_producto_g: number | null;
};

export function paqueteDe(slug: string): Paquete {
  const fila = getDb()
    .prepare(`SELECT peso_g, medidas, peso_producto_g FROM micho_producto_paquetes WHERE slug = ?`)
    .get(slug) as Paquete | undefined;
  return fila ?? { peso_g: null, medidas: null, peso_producto_g: null };
}

/** Only what is sent changes; with nothing left, the row goes. */
export function guardarPaquete(slug: string, cambios: Partial<Paquete>): void {
  const db = getDb();
  const p = { ...paqueteDe(slug), ...cambios };
  const medidas = p.medidas?.trim() || null;
  if (p.peso_g === null && !medidas && p.peso_producto_g === null) {
    db.prepare(`DELETE FROM micho_producto_paquetes WHERE slug = ?`).run(slug);
    return;
  }
  db.prepare(
    `INSERT INTO micho_producto_paquetes (slug, peso_g, medidas, peso_producto_g) VALUES (?, ?, ?, ?)
     ON CONFLICT(slug) DO UPDATE SET peso_g = excluded.peso_g, medidas = excluded.medidas,
       peso_producto_g = excluded.peso_producto_g, updated_at = CURRENT_TIMESTAMP`
  ).run(slug, p.peso_g, medidas, p.peso_producto_g);
}

// ---------------------------------------------------------------------------
// The maths
// ---------------------------------------------------------------------------

export type Cuenta = {
  precio: number;
  comision: number;
  fijo: number;
  /** What the channel keeps of this price: percentage + fixed fee. */
  canal: number;
  envio: number;
  isr: number;
  iva: number;
  /** ISR + IVA withheld. */
  impuestos: number;
  /** What the channel pays out: the price less its fees, shipping and withholdings. */
  recibes: number;
  costo: number;
  /** What is left after all that and the production cost. */
  ganancia: number;
  /** ganancia / precio, as a percentage. */
  margen: number;
};

/**
 * What a given price leaves on a channel, for a production cost. Shipping
 * depends on the parcel, so a calculation may pass its own instead of the
 * channel's usual one.
 */
export function cuenta(precio: number, costo: number, canal: Canal, envio: number = canal.envio ?? 0): Cuenta {
  const comision = (precio * (canal.comision_pct ?? 0)) / 100;
  const fijo = canal.cargo_fijo ?? 0;
  const base = precio / (1 + IVA);
  const isr = (base * (canal.retencion_isr_pct ?? 0)) / 100;
  const iva = (base * (canal.retencion_iva_pct ?? 0)) / 100;
  const recibes = precio - comision - fijo - envio - isr - iva;
  const ganancia = recibes - costo;
  return {
    precio,
    comision,
    fijo,
    canal: comision + fijo,
    envio,
    isr,
    iva,
    impuestos: isr + iva,
    recibes,
    costo,
    ganancia,
    margen: precio > 0 ? (ganancia / precio) * 100 : 0
  };
}

/**
 * The price that leaves the target profit on a channel, rounded up to a whole
 * peso. Null when the channel's percentages reach 100%, where no price can
 * work.
 *
 *   precio = (costo + ganancia + cargo fijo + envío) / (1 − comisión% − retenciones% ÷ 1.16)
 *   ganancia = fija + % del costo
 */
export function precioSugerido(
  costo: number,
  canal: Canal,
  objetivo: GananciaObjetivo,
  envio: number = canal.envio ?? 0
): number | null {
  const retenciones = ((canal.retencion_isr_pct ?? 0) + (canal.retencion_iva_pct ?? 0)) / 100 / (1 + IVA);
  const resto = 1 - (canal.comision_pct ?? 0) / 100 - retenciones;
  if (resto <= 0) return null;
  return Math.ceil((costo + gananciaPara(costo, objetivo) + (canal.cargo_fijo ?? 0) + envio) / resto);
}

/** Whether the channel's rates are all written down; the maths treats a missing one as 0. */
export function canalCompleto(canal: Canal): boolean {
  return (
    canal.comision_pct !== null &&
    canal.cargo_fijo !== null &&
    canal.envio !== null &&
    canal.retencion_isr_pct !== null &&
    canal.retencion_iva_pct !== null
  );
}
