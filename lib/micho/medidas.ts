import { readFileSync, statSync } from 'node:fs';
import { getDb } from '@/lib/db/client';
import { type Archivo, listarProductos, rutaDeProducto } from '@/lib/micho/catalogo';
import { agregarLinea, borrarLinea, costeoDe, listarInsumos, nombreInsumo } from '@/lib/micho/costos';
import { guardarPaquete, paqueteDe } from '@/lib/micho/precios';
import { listarStockMateriales } from '@/lib/micho/stock';

/**
 * Sizes in centimetres, the way a box is measured: a product's from what was
 * written for it or from its models (STL and OBJ come in mm), a box's from its
 * name ("Caja 30×30×15 cm"), which box a product fits in, and what the
 * package weighs with it.
 */

/** Width, depth and height in cm, in no particular order. */
export type Medidas = [number, number, number];

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const TRES = new RegExp(`${NUM}\\s*[x×*]\\s*${NUM}\\s*[x×*]\\s*${NUM}\\s*(mm|cm|m\\b)?`, 'i');

/** "30×30×15 cm", "22 x 16.5 x 5.5", "150x100x50 mm" → cm. No unit means cm. */
export function leerMedidas(texto: string | null | undefined): Medidas | null {
  const m = texto?.match(TRES);
  if (!m) return null;
  const unidad = m[4]?.toLowerCase();
  const factor = unidad === 'mm' ? 0.1 : unidad === 'm' ? 100 : 1;
  const v = [m[1], m[2], m[3]].map((s) => Number(s.replace(',', '.')) * factor);
  return v.every((n) => n > 0) ? (v as Medidas) : null;
}

function uno(n: number): string {
  return String(Math.round(n * 10) / 10);
}

export function formatoMedidas(m: Medidas): string {
  return `${m.map(uno).join(' × ')} cm`;
}

/** Largest first, so two sizes compare side by side whatever way they were written. */
function ordenadas(m: Medidas): Medidas {
  return [...m].sort((a, b) => b - a) as Medidas;
}

function volumen(m: Medidas): number {
  return m[0] * m[1] * m[2];
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

/** The box around a list of points, mm in, cm out. */
function marco(puntos: (cada: (x: number, y: number, z: number) => void) => void): Medidas | null {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  puntos((x, y, z) => {
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  });
  const m = [0, 1, 2].map((i) => (max[i] - min[i]) / 10);
  return m.every((n) => Number.isFinite(n) && n > 0) ? (m as Medidas) : null;
}

/** Binary when the triangle count matches the size; ASCII ("solid … vertex x y z") otherwise. */
export function medidasStl(buf: Buffer): Medidas | null {
  const triangulos = buf.length >= 84 ? buf.readUInt32LE(80) : 0;
  if (triangulos && 84 + triangulos * 50 <= buf.length) {
    return marco((cada) => {
      for (let t = 0; t < triangulos; t++) {
        const base = 84 + t * 50 + 12;
        for (let v = 0; v < 3; v++) {
          const o = base + v * 12;
          cada(buf.readFloatLE(o), buf.readFloatLE(o + 4), buf.readFloatLE(o + 8));
        }
      }
    });
  }
  return medidasDeVertices(buf.toString('latin1'), /^\s*vertex\s+(\S+)\s+(\S+)\s+(\S+)/gm);
}

export function medidasObj(texto: string): Medidas | null {
  return medidasDeVertices(texto, /^v\s+(\S+)\s+(\S+)\s+(\S+)/gm);
}

function medidasDeVertices(texto: string, patron: RegExp): Medidas | null {
  return marco((cada) => {
    for (const m of texto.matchAll(patron)) cada(Number(m[1]), Number(m[2]), Number(m[3]));
  });
}

/** Past this a model is not read: it would cost more memory than the answer is worth. */
const MAX_BYTES = 150 * 1024 * 1024;

/**
 * A model's size, read once and kept in micho_modelo_medidas until the file
 * changes (other size or date). A file that cannot be read is remembered too,
 * as NULL, so it is not read again on every visit.
 */
export function medidasDeModelo(a: Pick<Archivo, 'ruta' | 'ext'>): Medidas | null {
  const ext = a.ext.toLowerCase();
  if (ext !== '.stl' && ext !== '.obj') return null;
  const abs = rutaDeProducto(a.ruta);
  if (!abs) return null;
  let bytes: number;
  let mtime: number;
  try {
    const st = statSync(abs);
    bytes = st.size;
    mtime = st.mtimeMs;
  } catch {
    return null;
  }

  const db = getDb();
  const fila = db
    .prepare(`SELECT bytes, mtime_ms, x, y, z FROM micho_modelo_medidas WHERE ruta = ?`)
    .get(a.ruta) as { bytes: number; mtime_ms: number; x: number | null; y: number | null; z: number | null } | undefined;
  if (fila && fila.bytes === bytes && fila.mtime_ms === mtime) {
    return fila.x === null || fila.y === null || fila.z === null ? null : [fila.x, fila.y, fila.z];
  }

  let m: Medidas | null = null;
  if (bytes <= MAX_BYTES) {
    try {
      const buf = readFileSync(abs);
      m = ext === '.obj' ? medidasObj(buf.toString('utf8')) : medidasStl(buf);
    } catch {
      m = null;
    }
  }
  db.prepare(
    `INSERT INTO micho_modelo_medidas (ruta, bytes, mtime_ms, x, y, z) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(ruta) DO UPDATE SET bytes = excluded.bytes, mtime_ms = excluded.mtime_ms,
       x = excluded.x, y = excluded.y, z = excluded.z, updated_at = CURRENT_TIMESTAMP`
  ).run(a.ruta, bytes, mtime, m?.[0] ?? null, m?.[1] ?? null, m?.[2] ?? null);
  return m;
}

// ---------------------------------------------------------------------------
// A product's size
// ---------------------------------------------------------------------------

/** What was written for the product, unpacked: "8×8×12 cm". */
export function medidasEscritas(slug: string): string | null {
  const fila = getDb().prepare(`SELECT medidas FROM micho_producto_medidas WHERE slug = ?`).get(slug) as
    | { medidas: string }
    | undefined;
  return fila?.medidas ?? null;
}

/** A blank field clears it, and the size comes from the name or the models again. */
export function guardarMedidasEscritas(slug: string, texto: string | null): void {
  const db = getDb();
  const medidas = texto?.trim() || null;
  if (!medidas) {
    db.prepare(`DELETE FROM micho_producto_medidas WHERE slug = ?`).run(slug);
    return;
  }
  db.prepare(
    `INSERT INTO micho_producto_medidas (slug, medidas) VALUES (?, ?)
     ON CONFLICT(slug) DO UPDATE SET medidas = excluded.medidas, updated_at = CURRENT_TIMESTAMP`
  ).run(slug, medidas);
}

export type Pieza = { nombre: string; medidas: Medidas };

export type OrigenMedidas = 'escritas' | 'nombre' | 'modelo' | 'piezas';

export type MedidasProducto = { medidas: Medidas; origen: OrigenMedidas };

/**
 * Several pieces packed lying down, one on top of the other: as long and wide
 * as the largest, as tall as all of them together. It errs on the big side,
 * which is the safe side for a box.
 */
export function apiladas(piezas: Medidas[]): Medidas {
  const o = piezas.map(ordenadas);
  return ordenadas([
    Math.max(...o.map((m) => m[0])),
    Math.max(...o.map((m) => m[1])),
    o.reduce((s, m) => s + m[2], 0)
  ]);
}

/**
 * The size that picks the box, from the most to the least trusted: what was
 * written for the product, the one in its name ("Huacal 12x12x7 cm"), its
 * only model, or its pieces stacked.
 */
export function medidasDelProducto(d: { escritas: string | null; nombre: string; piezas: Pieza[] }): MedidasProducto | null {
  const escritas = leerMedidas(d.escritas);
  if (escritas) return { medidas: escritas, origen: 'escritas' };
  const delNombre = leerMedidas(d.nombre);
  if (delNombre) return { medidas: delNombre, origen: 'nombre' };
  if (d.piezas.length === 1) return { medidas: d.piezas[0].medidas, origen: 'modelo' };
  if (d.piezas.length > 1) return { medidas: apiladas(d.piezas.map((p) => p.medidas)), origen: 'piezas' };
  return null;
}

// ---------------------------------------------------------------------------
// Boxes
// ---------------------------------------------------------------------------

const HOLGURA_POR_DEFECTO = 1;

/** Room left on every side of the product for bubble wrap or paper, in cm. */
export function holguraCaja(): number {
  const fila = getDb().prepare(`SELECT valor FROM micho_config WHERE clave = 'holgura_caja_cm'`).get() as
    | { valor: string }
    | undefined;
  const n = Number(fila?.valor);
  return fila && Number.isFinite(n) && n >= 0 ? n : HOLGURA_POR_DEFECTO;
}

export function fijarHolguraCaja(cm: number): void {
  getDb()
    .prepare(
      `INSERT INTO micho_config (clave, valor) VALUES ('holgura_caja_cm', ?)
       ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`
    )
    .run(String(cm));
}

export type Caja = {
  insumo_id: number;
  nombre: string;
  medidas: Medidas;
  /** Boxes on hand, all colours together; null when it has no stock row. */
  stock: number | null;
};

/** Packaging supplies whose name or notes carry their size. */
export function listarCajas(): Caja[] {
  const stock = new Map<number, number>();
  for (const s of listarStockMateriales()) stock.set(s.insumo_id, (stock.get(s.insumo_id) ?? 0) + s.cantidad);
  return listarInsumos().flatMap((i) => {
    if (i.tipo !== 'Empaque') return [];
    const medidas = leerMedidas(i.nombre) ?? leerMedidas(i.notas);
    return medidas ? [{ insumo_id: i.id, nombre: nombreInsumo(i), medidas, stock: stock.get(i.id) ?? null }] : [];
  });
}

/** The product with its room on every side; what a box has to hold. */
export function conHolgura(producto: Medidas, holgura: number): Medidas {
  return ordenadas(producto).map((n) => n + 2 * holgura) as Medidas;
}

/** Whether the product fits, turned whichever way suits it. */
export function cabe(producto: Medidas, caja: Medidas, holgura: number): boolean {
  const p = conHolgura(producto, holgura);
  const c = ordenadas(caja);
  return c.every((n, i) => n >= p[i] - 1e-9);
}

/** Every box the product fits in, the snuggest first. */
export function cajasQueQuedan(producto: Medidas, cajas: Caja[], holgura: number): Caja[] {
  return cajas.filter((c) => cabe(producto, c.medidas, holgura)).sort((a, b) => volumen(a.medidas) - volumen(b.medidas));
}

/** The snuggest box there is stock of; the snuggest of all when none has stock. */
export function cajaSugerida(quedan: Caja[]): Caja | null {
  return quedan.find((c) => (c.stock ?? 0) > 0) ?? quedan[0] ?? null;
}

/**
 * Puts the box in what the product takes, in place of any other box (tape or
 * bubble wrap stay), and its size as the package's, keeping the weight.
 */
export function usarCaja(slug: string, insumoId: number): boolean {
  const cajas = listarCajas();
  const caja = cajas.find((c) => c.insumo_id === insumoId);
  if (!caja) return false;
  const esCaja = new Set(cajas.map((c) => c.insumo_id));
  const lineas = costeoDe(slug)?.lineas ?? [];
  getDb().transaction(() => {
    for (const l of lineas) if (esCaja.has(l.insumo_id) && l.insumo_id !== insumoId) borrarLinea(l.id);
    if (!lineas.some((l) => l.insumo_id === insumoId)) agregarLinea(slug, { insumoId, cantidad: 1 });
    guardarPaquete(slug, { medidas: formatoMedidas(caja.medidas) });
  })();
  return true;
}

// ---------------------------------------------------------------------------
// Package weight
// ---------------------------------------------------------------------------

export type PesoPaquete = {
  /** Grams: as weighed packed when written, else `suma`. */
  total: number | null;
  /** 'pesado': weighed already packed; 'suma': the product plus its packaging. */
  origen: 'pesado' | 'suma';
  /** The product plus its packaging, in grams; null while a weight is missing. */
  suma: number | null;
  /** The product unpacked: its own weight, or a set's pieces added up. */
  producto: number | null;
  /** Whether `producto` is a set's pieces added up. */
  dePiezas: boolean;
  /** The boxes it takes (and other packaging with a weight), each with one unit's weight. */
  empaque: { nombre: string; cantidad: number; peso_g: number | null }[];
  /** What has no weight yet: "el producto", a piece's or a box's name. */
  faltan: string[];
};

/**
 * What the package weighs: the weight written after weighing it packed, or the
 * product unpacked plus its boxes. Stretch wrap and tape are not counted, so
 * packaging without a weight only counts when it is a box. A set with no weight
 * of its own weighs its pieces: without their boxes when it has one of its own,
 * with them otherwise.
 */
export function pesoPaquete(slug: string, camino: Set<string> = new Set([slug])): PesoPaquete {
  const paquete = paqueteDe(slug);
  const costeo = costeoDe(slug);
  const pesos = new Map(listarInsumos().map((i) => [i.id, i.peso_g]));
  const esCaja = new Set(listarCajas().map((c) => c.insumo_id));
  const faltan: string[] = [];

  let producto = paquete.peso_producto_g;
  const piezas = producto === null ? (costeo?.piezas ?? []) : [];
  if (piezas.length) {
    const nombres = new Map(listarProductos().map((p) => [p.slug, p.nombre]));
    let suma: number | null = 0;
    for (const p of piezas) {
      // sets.ts refuses a cycle; this only keeps a row written by hand from looping.
      const suyo = camino.has(p.slug) ? null : pesoPaquete(p.slug, new Set([...camino, p.slug]));
      const una = suyo ? (p.sinEmpaque ? suyo.producto : suyo.total) : null;
      if (una === null) faltan.push(nombres.get(p.slug) ?? p.slug);
      suma = una === null || suma === null ? null : suma + una * p.cantidad;
    }
    producto = suma;
  } else if (producto === null) faltan.push('el producto');

  const empaque = (costeo?.lineas ?? [])
    .filter((l) => l.tipo === 'Empaque' && !l.variante && (esCaja.has(l.insumo_id) || pesos.get(l.insumo_id) != null))
    .map((l) => ({ nombre: l.insumo, cantidad: l.cantidad, peso_g: pesos.get(l.insumo_id) ?? null }));
  for (const e of empaque) if (e.peso_g === null) faltan.push(e.nombre);

  const suma =
    producto === null || empaque.some((e) => e.peso_g === null)
      ? null
      : empaque.reduce((s, e) => s + e.peso_g! * e.cantidad, producto);
  return {
    total: paquete.peso_g ?? suma,
    origen: paquete.peso_g !== null ? 'pesado' : 'suma',
    suma,
    producto,
    dePiezas: piezas.length > 0,
    empaque,
    faltan
  };
}
