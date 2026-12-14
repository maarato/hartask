import { getDb } from '@/lib/db/client';
import { type Pieza, todasLasPiezas } from '@/lib/micho/sets';

/**
 * Production cost, the same shape for every product: a list of supplies
 * (insumos) with quantity and colour. A supply is bought as a purchase ($350
 * for a 1000 g spool) and used per unit (40 g), so the per-unit price is
 * derived once and every product's cost adds up the same way.
 */

export const TIPOS_INSUMO = ['Material', 'Consumible', 'Componente', 'Empaque', 'Máquina', 'Mano de obra', 'Otro'] as const;
export type TipoInsumo = (typeof TIPOS_INSUMO)[number];

/** Time, not things: these cost money but are never in stock nor loaded in a machine. */
export const TIPOS_SIN_STOCK: readonly TipoInsumo[] = ['Máquina', 'Mano de obra'];

export function tieneStock(tipo: TipoInsumo): boolean {
  return !TIPOS_SIN_STOCK.includes(tipo);
}

export type Insumo = {
  id: number;
  nombre: string;
  /** '' when the supply has no brand. */
  marca: string;
  tipo: TipoInsumo;
  unidad: string;
  /** MXN per unit, derived from precio_compra / presentacion; null while unknown. */
  precio: number | null;
  /** What is paid for one purchase, e.g. 350 for a spool. */
  precio_compra: number | null;
  /** Units in one purchase, e.g. 1000 (g) for a 1 kg spool. */
  presentacion: number;
  /** Bed temperature, °C. */
  temp_cama: number | null;
  /** Usage notes: drying, fan, enclosure... */
  uso: string | null;
  /** Grams one unit weighs; a box's goes into its products' package weight. */
  peso_g: number | null;
  /**
   * What one unit really costs, when it is less than `precio`: base filament
   * is costed at $1/m but bought at $0.70. Prices stay on `precio` so they are
   * not set too low; this one is shown beside it. Null: the same as `precio`.
   */
  precio_real: number | null;
  notas: string | null;
  /** Project-relative path of its photo (Taller/Insumos/Fotos/...); null without one. */
  foto: string | null;
  updated_at: string;
};

export type Linea = {
  id: number;
  slug: string;
  insumo_id: number;
  cantidad: number;
  color: string | null;
  nota: string | null;
  /** The only variant that takes this line; null when every variant does. */
  variante: string | null;
  insumo: string;
  tipo: TipoInsumo;
  unidad: string;
  precio: number | null;
  /** cantidad × precio, or null when the supply has no price yet. */
  subtotal: number | null;
  /** The supply's real price: its `precio_real`, or `precio` when it has none. */
  precio_real: number | null;
  /** cantidad × precio_real. */
  subtotal_real: number | null;
};

/**
 * A version of the product that takes something different: the dog-poop bag
 * holder with 3 carabiners instead of 10 velcro strips. It takes the lines
 * every variant takes plus its own.
 */
export type CostoVariante = {
  nombre: string;
  lineas: Linea[];
  /** Its lines and the product's pieces that have a price. */
  total: number;
  /** The same at real prices. */
  total_real: number;
  completo: boolean;
};

/** A product that is a piece of this one, with what it costs. */
export type CostoPieza = Pieza & {
  /** The piece's own costing; null while it has none. */
  costeo: Costeo | null;
  /** True when the set has packaging of its own, so the piece ships in it and not in its own box. */
  sinEmpaque: boolean;
  /** What one piece adds to the set: its total, less its own packaging when `sinEmpaque`. */
  unitario: number | null;
  /** cantidad × unitario; null while the piece has no costing. */
  subtotal: number | null;
  /** `unitario` and `subtotal` at real prices. */
  unitario_real: number | null;
  subtotal_real: number | null;
  /** Every line that counts toward `unitario` has a price. */
  completo: boolean;
};

export type Costeo = {
  /** Every line, the ones all variants take and each variant's own. */
  lineas: Linea[];
  /** Products this one is made of (a set), each with its cost. */
  piezas: CostoPieza[];
  /** Sum of the lines and pieces that have a price; with variants, the cheapest variant's. */
  total: number;
  /** With variants, the dearest variant's total; the same as `total` otherwise. */
  hasta: number;
  /** `total` and `hasta` at real prices (the cheapest and dearest variant's). */
  total_real: number;
  hasta_real: number;
  /** False when some supply or piece has no price: the total is then a floor. */
  completo: boolean;
  /** In the order their first line was added; empty when every unit takes the same. */
  variantes: CostoVariante[];
};

/** What the empty catalogue offers to create, without guessing any price. */
export const INSUMOS_BASICOS: { nombre: string; tipo: TipoInsumo; unidad: string; presentacion: number }[] = [
  { nombre: 'MDF 3 mm', tipo: 'Material', unidad: 'hoja 30×30 cm', presentacion: 1 },
  { nombre: 'PLA', tipo: 'Material', unidad: 'g', presentacion: 1000 },
  { nombre: 'PETG', tipo: 'Material', unidad: 'g', presentacion: 1000 }
];

/** No type given means Material, the common case; an unknown one means Otro. */
function tipoValido(tipo: string | null | undefined): TipoInsumo {
  if (!tipo) return 'Material';
  return (TIPOS_INSUMO as readonly string[]).includes(tipo ?? '') ? (tipo as TipoInsumo) : 'Otro';
}

export function listarInsumos(): Insumo[] {
  return getDb()
    .prepare(
      `SELECT * FROM micho_insumos
        ORDER BY CASE tipo WHEN 'Material' THEN 0 WHEN 'Consumible' THEN 1 WHEN 'Componente' THEN 2 WHEN 'Empaque' THEN 3 WHEN 'Máquina' THEN 4 WHEN 'Mano de obra' THEN 5 ELSE 6 END, nombre, marca`
    )
    .all() as Insumo[];
}

export type DatosInsumo = {
  nombre: string;
  marca?: string | null;
  tipo?: string | null;
  unidad: string;
  /** Price of one purchase ($350 for the spool). */
  precioCompra?: number | null;
  /** Units in one purchase (1000 g); defaults to 1, i.e. the price is per unit. */
  presentacion?: number | null;
  /** Shortcut for a price already per unit: same as precioCompra with presentacion 1. */
  precio?: number | null;
  /** Grams one unit weighs; left out, an update keeps the one it had. */
  pesoG?: number | null;
  /** Real price per unit when it is less than the business one; left out, an update keeps it. */
  precioReal?: number | null;
  notas?: string | null;
};

/** Normalises the purchase and derives the per-unit price everything else uses. */
function precios(d: DatosInsumo): { compra: number | null; presentacion: number; unitario: number | null } {
  const presentacion = d.presentacion && d.presentacion > 0 ? d.presentacion : 1;
  const compra = d.precioCompra ?? d.precio ?? null;
  const usaPrecio = d.precioCompra == null && d.precio != null;
  return {
    compra,
    presentacion: usaPrecio ? 1 : presentacion,
    unitario: compra === null ? null : compra / (usaPrecio ? 1 : presentacion)
  };
}

export function crearInsumo(datos: DatosInsumo): Insumo {
  const db = getDb();
  const p = precios(datos);
  const info = db
    .prepare(
      `INSERT INTO micho_insumos (nombre, marca, tipo, unidad, precio, precio_compra, presentacion, peso_g, precio_real, notas)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      datos.nombre,
      datos.marca?.trim() ?? '',
      tipoValido(datos.tipo),
      datos.unidad,
      p.unitario,
      p.compra,
      p.presentacion,
      datos.pesoG ?? null,
      datos.precioReal ?? null,
      datos.notas ?? null
    );
  return db.prepare(`SELECT * FROM micho_insumos WHERE id = ?`).get(info.lastInsertRowid) as Insumo;
}

export function actualizarInsumo(id: number, datos: DatosInsumo): void {
  const p = precios(datos);
  const conPeso = datos.pesoG !== undefined;
  const conReal = datos.precioReal !== undefined;
  getDb()
    .prepare(
      `UPDATE micho_insumos SET nombre = ?, marca = ?, tipo = ?, unidad = ?, precio = ?, precio_compra = ?,
              presentacion = ?, ${conPeso ? 'peso_g = ?, ' : ''}${conReal ? 'precio_real = ?, ' : ''}notas = ?,
              updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    )
    .run(
      datos.nombre,
      datos.marca?.trim() ?? '',
      tipoValido(datos.tipo),
      datos.unidad,
      p.unitario,
      p.compra,
      p.presentacion,
      ...(conPeso ? [datos.pesoG ?? null] : []),
      ...(conReal ? [datos.precioReal ?? null] : []),
      datos.notas ?? null,
      id
    );
}

/** How many product lines use each supply, so a used one cannot be deleted from under them. */
export function usosPorInsumo(): Map<number, number> {
  const filas = getDb()
    .prepare(`SELECT insumo_id, COUNT(*) AS n FROM micho_producto_insumos GROUP BY insumo_id`)
    .all() as { insumo_id: number; n: number }[];
  return new Map(filas.map((f) => [f.insumo_id, f.n]));
}

/** Supplies with stock rows, stock history or loaded in a machine, which keep pointing at them. */
export function insumosConStock(): Set<number> {
  const filas = getDb()
    .prepare(
      `SELECT insumo_id FROM micho_stock_materiales
       UNION SELECT insumo_id FROM micho_movimientos WHERE insumo_id IS NOT NULL
       UNION SELECT insumo_id FROM micho_maquina_consumibles WHERE insumo_id IS NOT NULL`
    )
    .all() as { insumo_id: number }[];
  return new Set(filas.map((f) => f.insumo_id));
}

/**
 * Deletes a supply only when no product and no stock uses it; returns whether it did.
 * A machine's hour supply can go: the machine loses the link and gets a new one
 * the next time the calculator saves to a product.
 */
export function borrarInsumo(id: number): boolean {
  if (usosPorInsumo().get(id) || insumosConStock().has(id)) return false;
  const db = getDb();
  db.transaction(() => {
    db.prepare(`UPDATE micho_maquinas SET insumo_hora_id = NULL WHERE insumo_hora_id = ?`).run(id);
    db.prepare(`DELETE FROM micho_insumos WHERE id = ?`).run(id);
  })();
  return true;
}

/** Creates the basic supplies that are missing, with no price. */
export function crearInsumosBasicos(): void {
  const db = getDb();
  const insertar = db.prepare(
    `INSERT INTO micho_insumos (nombre, tipo, unidad, presentacion) VALUES (?, ?, ?, ?) ON CONFLICT(nombre, marca) DO NOTHING`
  );
  db.transaction(() => {
    for (const b of INSUMOS_BASICOS) insertar.run(b.nombre, b.tipo, b.unidad, b.presentacion);
  })();
}

export function agregarLinea(
  slug: string,
  datos: { insumoId: number; cantidad: number; color?: string | null; nota?: string | null; variante?: string | null }
): void {
  getDb()
    .prepare(`INSERT INTO micho_producto_insumos (slug, insumo_id, cantidad, color, nota, variante) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(slug, datos.insumoId, datos.cantidad, datos.color ?? null, datos.nota ?? null, datos.variante?.trim() || null);
}

/** "Mosquetón doble" and "mosquetón doble " are the same variant. */
export function mismaVariante(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a?.trim().toLowerCase() || null) === (b?.trim().toLowerCase() || null);
}

/**
 * What one unit takes and costs: the chosen variant, or every line when the
 * product has no variants. Null when it has variants and none of them is
 * `variante`, so nobody costs or takes stock for a version that does not exist.
 */
export function costoDeVariante(costeo: Costeo, variante: string | null | undefined): CostoVariante | null {
  if (!costeo.variantes.length) return todoElProducto(costeo);
  return costeo.variantes.find((v) => mismaVariante(v.nombre, variante)) ?? null;
}

function todoElProducto(costeo: Costeo): CostoVariante {
  return { nombre: '', lineas: costeo.lineas, total: costeo.total, total_real: costeo.total_real, completo: costeo.completo };
}

/** The cheapest variant, or the whole product: what "from $X" means. */
function masBarata(costeo: Costeo): CostoVariante {
  return [...costeo.variantes].sort((a, b) => a.total - b.total)[0] ?? todoElProducto(costeo);
}

export function borrarLinea(id: number): void {
  getDb().prepare(`DELETE FROM micho_producto_insumos WHERE id = ?`).run(id);
}

/** "PETG Jayo": a supply's name with its brand, for any query that aliases micho_insumos as i. */
export const NOMBRE_INSUMO_SQL = `(i.nombre || CASE WHEN i.marca <> '' THEN ' ' || i.marca ELSE '' END)`;

/** Same as NOMBRE_INSUMO_SQL, for a supply already loaded. */
export function nombreInsumo(i: Pick<Insumo, 'nombre' | 'marca'>): string {
  return i.marca ? `${i.nombre} ${i.marca}` : i.nombre;
}

const SELECT_LINEAS = `
  SELECT l.id, l.slug, l.insumo_id, l.cantidad, l.color, l.nota, l.variante,
         ${NOMBRE_INSUMO_SQL} AS insumo, i.tipo, i.unidad, i.precio, COALESCE(i.precio_real, i.precio) AS precio_real
    FROM micho_producto_insumos l JOIN micho_insumos i ON i.id = l.insumo_id`;

type FilaLinea = Omit<Linea, 'subtotal' | 'subtotal_real'>;

function armar(filas: FilaLinea[], piezas: CostoPieza[]): Costeo {
  const lineas = filas.map((f) => ({
    ...f,
    subtotal: f.precio === null ? null : f.cantidad * f.precio,
    subtotal_real: f.precio_real === null ? null : f.cantidad * f.precio_real
  }));
  const sumar = (ls: Linea[]) => ({
    total: ls.reduce((s, l) => s + (l.subtotal ?? 0), 0) + piezas.reduce((s, p) => s + (p.subtotal ?? 0), 0),
    total_real:
      ls.reduce((s, l) => s + (l.subtotal_real ?? 0), 0) + piezas.reduce((s, p) => s + (p.subtotal_real ?? 0), 0),
    completo: ls.every((l) => l.subtotal !== null) && piezas.every((p) => p.completo)
  });
  const nombres: string[] = [];
  for (const l of lineas) if (l.variante && !nombres.some((n) => mismaVariante(n, l.variante))) nombres.push(l.variante);
  const variantes = nombres.map((nombre): CostoVariante => {
    const suyas = lineas.filter((l) => !l.variante || mismaVariante(l.variante, nombre));
    return { nombre, lineas: suyas, ...sumar(suyas) };
  });
  if (!variantes.length) {
    const todo = sumar(lineas);
    return {
      lineas,
      piezas,
      total: todo.total,
      hasta: todo.total,
      total_real: todo.total_real,
      hasta_real: todo.total_real,
      completo: todo.completo,
      variantes
    };
  }
  const totales = variantes.map((v) => v.total);
  const reales = variantes.map((v) => v.total_real);
  return {
    lineas,
    piezas,
    total: Math.min(...totales),
    hasta: Math.max(...totales),
    total_real: Math.min(...reales),
    hasta_real: Math.max(...reales),
    completo: variantes.every((v) => v.completo),
    variantes
  };
}

/**
 * A piece's costing as part of a set: whole, or without its own packaging when
 * the set has its own. A piece with a fixed variant costs that variant; one
 * picked at sale costs its cheapest.
 */
function comoPieza(
  c: Costeo,
  sinEmpaque: boolean,
  variante: string | null
): { unitario: number; unitario_real: number; completo: boolean } {
  const v = costoDeVariante(c, variante) ?? masBarata(c);
  if (!sinEmpaque) return { unitario: v.total, unitario_real: v.total_real, completo: v.completo };
  const fuera = v.lineas.filter((l) => l.tipo === 'Empaque');
  return {
    unitario: v.total - fuera.reduce((s, l) => s + (l.subtotal ?? 0), 0),
    unitario_real: v.total_real - fuera.reduce((s, l) => s + (l.subtotal_real ?? 0), 0),
    completo: v.lineas.every((l) => l.tipo === 'Empaque' || l.subtotal !== null) && c.piezas.every((p) => p.completo)
  };
}

/** Null when the product has no lines nor pieces yet — "not costed" is not the same as costing $0. */
export function costeoDe(slug: string): Costeo | null {
  return todosLosCosteos().get(slug) ?? null;
}

/**
 * Every product's costing: its own supply lines plus, for a set, each piece's
 * costing times how many it takes. Pieces are costed once and reused. A set
 * with packaging of its own (a box for the pair) ships its pieces together, so
 * each piece counts without its own box.
 */
export function todosLosCosteos(): Map<string, Costeo> {
  const filas = getDb().prepare(`${SELECT_LINEAS} ORDER BY l.slug, l.id`).all() as FilaLinea[];
  const porSlug = new Map<string, FilaLinea[]>();
  for (const f of filas) porSlug.set(f.slug, [...(porSlug.get(f.slug) ?? []), f]);
  const piezas = todasLasPiezas();
  const hechos = new Map<string, Costeo | null>();

  const costear = (slug: string, camino: Set<string>): Costeo | null => {
    if (hechos.has(slug)) return hechos.get(slug)!;
    const propias = porSlug.get(slug) ?? [];
    const suyas = piezas.get(slug) ?? [];
    let costeo: Costeo | null = null;
    if (propias.length || suyas.length) {
      const sinEmpaque = propias.some((l) => l.tipo === 'Empaque');
      const conCosto = suyas.map((p): CostoPieza => {
        // sets.ts refuses a cycle; this only keeps a row written by hand from looping.
        const c = camino.has(p.slug) ? null : costear(p.slug, new Set([...camino, p.slug]));
        const parte = c ? comoPieza(c, sinEmpaque, p.variante) : null;
        return {
          ...p,
          costeo: c,
          sinEmpaque,
          unitario: parte?.unitario ?? null,
          subtotal: parte ? parte.unitario * p.cantidad : null,
          unitario_real: parte?.unitario_real ?? null,
          subtotal_real: parte ? parte.unitario_real * p.cantidad : null,
          completo: parte?.completo ?? false
        };
      });
      costeo = armar(propias, conCosto);
    }
    hechos.set(slug, costeo);
    return costeo;
  };

  const out = new Map<string, Costeo>();
  for (const slug of new Set([...porSlug.keys(), ...piezas.keys()])) {
    const c = costear(slug, new Set([slug]));
    if (c) out.set(slug, c);
  }
  return out;
}

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });

export function pesos(n: number): string {
  return MXN.format(n);
}

/** 1 → '1', 0.5 → '0.5', 12.345 → '12.35': quantities read like a person wrote them. */
export function cantidad(n: number): string {
  return Number(n.toFixed(2)).toString();
}

/** 'MDF 3 mm 0.5 hoja · PLA 40 g negro', for cards and list rows. */
export function resumenMateriales(costeo: Costeo): string {
  return costeo.lineas
    .filter((l) => l.tipo === 'Material')
    .map((l) => [l.insumo, `${cantidad(l.cantidad)} ${l.unidad}`, l.color].filter(Boolean).join(' '))
    .join(' · ');
}

// ---------------------------------------------------------------------------
// Usage: bed temperature, notes and nozzle temperature by speed
// ---------------------------------------------------------------------------

export type PuntoTemp = { id: number; insumo_id: number; velocidad: number; boquilla: number };

export function guardarUso(id: number, datos: { tempCama: number | null; uso: string | null }): void {
  getDb()
    .prepare(`UPDATE micho_insumos SET temp_cama = ?, uso = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .run(datos.tempCama, datos.uso, id);
}

export function puntosTemp(insumoId: number): PuntoTemp[] {
  return getDb()
    .prepare(`SELECT * FROM micho_insumo_temperaturas WHERE insumo_id = ? ORDER BY velocidad`)
    .all(insumoId) as PuntoTemp[];
}

/** insumo_id → its points, for pages that list every supply. */
export function todosLosPuntosTemp(): Map<number, PuntoTemp[]> {
  const filas = getDb()
    .prepare(`SELECT * FROM micho_insumo_temperaturas ORDER BY insumo_id, velocidad`)
    .all() as PuntoTemp[];
  const out = new Map<number, PuntoTemp[]>();
  for (const f of filas) out.set(f.insumo_id, [...(out.get(f.insumo_id) ?? []), f]);
  return out;
}

/** Adds a tested speed → nozzle temperature; the same speed again replaces its temperature. */
export function guardarPuntoTemp(insumoId: number, velocidad: number, boquilla: number): void {
  getDb()
    .prepare(
      `INSERT INTO micho_insumo_temperaturas (insumo_id, velocidad, boquilla) VALUES (?, ?, ?)
       ON CONFLICT(insumo_id, velocidad) DO UPDATE SET boquilla = excluded.boquilla`
    )
    .run(insumoId, velocidad, boquilla);
}

export function borrarPuntoTemp(id: number): void {
  getDb().prepare(`DELETE FROM micho_insumo_temperaturas WHERE id = ?`).run(id);
}

/** One line for the collapsed "Uso": "250 °C @ 150 mm/s · cama 80 °C". */
export function resumenUso(i: Pick<Insumo, 'temp_cama'>, puntos: Pick<PuntoTemp, 'velocidad' | 'boquilla'>[]): string {
  const partes: string[] = [];
  if (puntos.length === 1) partes.push(`${cantidad(puntos[0].boquilla)} °C @ ${cantidad(puntos[0].velocidad)} mm/s`);
  if (puntos.length > 1) {
    const min = Math.min(...puntos.map((p) => p.boquilla));
    const max = Math.max(...puntos.map((p) => p.boquilla));
    partes.push(`${cantidad(min)}–${cantidad(max)} °C · ${puntos.length} velocidades`);
  }
  if (i.temp_cama !== null) partes.push(`cama ${cantidad(i.temp_cama)} °C`);
  return partes.join(' · ');
}


// The estimator has no database access, so the browser can use it too.
export { estimarTemp, type Estimacion } from '@/lib/micho/temperatura';
