import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { getDb } from '@/lib/db/client';
import { projectRootPath } from '@/lib/hartask/config';

/**
 * What a supply is like beyond its price: its measures with the clearance the
 * printed part that takes it needs (a 12 mm magnet goes in an 11.9 mm hole),
 * its photo, what is on the shelf and which products use it. Measures are what
 * an agent reads before designing a part around a magnet, a socket or a pole,
 * so a tolerance found with a test print is written once and never guessed again.
 */

/** How sure a measure is: what the seller says, what a caliper says, or what a test print proved. */
export const FUENTES_MEDIDA = ['Nominal', 'Medido', 'Probado'] as const;
export type FuenteMedida = (typeof FUENTES_MEDIDA)[number];

export type MedidaInsumo = {
  id: number;
  insumo_id: number;
  /** "Diámetro", "Alto", "Agujero (largo)"... */
  nombre: string;
  /** The measure; with `valor_max`, the smallest one. */
  valor: number;
  /** The largest, when it varies from piece to piece (poles of 20.8 to 21.5 mm). */
  valor_max: number | null;
  unidad: string;
  /** Added to the measure to draw the printed part that takes it; null while unknown. */
  holgura: number | null;
  fuente: FuenteMedida;
  nota: string | null;
  orden: number;
  /** The measure to draw: see `paraDisenar`. */
  para_disenar: number | null;
};

export class ErrorInsumo extends Error {}

/** 12.000000001 → 12, so a sum of decimals reads like a person wrote it. */
function redondo(n: number): number {
  return Number(n.toFixed(3));
}

/**
 * The measure to draw the printed part with: the measure plus its clearance.
 * A positive clearance (it has to pass or sit loose) counts from the largest
 * piece; a negative one (press fit) from the smallest, so it grips them all.
 */
export function paraDisenar(m: Pick<MedidaInsumo, 'valor' | 'valor_max' | 'holgura'>): number | null {
  if (m.holgura === null) return null;
  const base = m.holgura >= 0 ? (m.valor_max ?? m.valor) : m.valor;
  return redondo(base + m.holgura);
}

/** "−0.1", "+0.3", "0": a clearance always shows its sign. */
export function holguraTexto(h: number): string {
  if (h === 0) return '0';
  return `${h > 0 ? '+' : '−'}${redondo(Math.abs(h))}`;
}

/** "12 mm", "20.8–21.5 mm". */
export function medidaTexto(m: Pick<MedidaInsumo, 'valor' | 'valor_max' | 'unidad'>): string {
  const v = m.valor_max !== null ? `${redondo(m.valor)}–${redondo(m.valor_max)}` : `${redondo(m.valor)}`;
  return m.unidad ? `${v} ${m.unidad}` : v;
}

function aNumero(s: string): number {
  return Number(s.replace(/[−–]/g, '-').replace(',', '.'));
}

/**
 * Reads a measure as a person types it: "12", "12 mm", "20,8" or a range
 * "20.8-21.5" / "20.8 a 21.5". Null when it is not a measure.
 */
export function leerMide(texto: string | null | undefined): { valor: number; valorMax: number | null } | null {
  const t = (texto ?? '').trim().replace(/\s*(mm|cm|m)$/i, '');
  if (!t) return null;
  const num = String.raw`(\d+(?:[.,]\d+)?)`;
  const rango = new RegExp(String.raw`^${num}\s*(?:-|–|—|a|al)\s*${num}$`, 'i').exec(t);
  if (rango) {
    const a = aNumero(rango[1]);
    const b = aNumero(rango[2]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    const [min, max] = a <= b ? [a, b] : [b, a];
    return { valor: min, valorMax: max === min ? null : max };
  }
  if (!new RegExp(String.raw`^${num}$`).test(t)) return null;
  const n = aNumero(t);
  return Number.isFinite(n) ? { valor: n, valorMax: null } : null;
}

/** "-0.1", "−0.1", "+0.3", "0,2". Undefined when blank (not known), null when it is not a number. */
export function leerHolgura(texto: string | null | undefined): number | null | undefined {
  const t = (texto ?? '').trim().replace(/\s*mm$/i, '').replace(/\s+/g, '');
  if (!t) return undefined;
  if (!/^[+\-−–]?\d*(?:[.,]\d+)?$/.test(t) || !/\d/.test(t)) return null;
  const n = aNumero(t);
  return Number.isFinite(n) ? n : null;
}

export function fuenteValida(f: string | null | undefined): FuenteMedida {
  const t = (f ?? '').trim().toLowerCase();
  return FUENTES_MEDIDA.find((x) => x.toLowerCase() === t) ?? 'Nominal';
}

type FilaMedida = Omit<MedidaInsumo, 'para_disenar'>;

function conDiseno(f: FilaMedida): MedidaInsumo {
  return { ...f, fuente: fuenteValida(f.fuente), para_disenar: paraDisenar(f) };
}

export function medidasDe(insumoId: number): MedidaInsumo[] {
  return (
    getDb()
      .prepare(`SELECT * FROM micho_insumo_medidas WHERE insumo_id = ? ORDER BY orden, id`)
      .all(insumoId) as FilaMedida[]
  ).map(conDiseno);
}

/** insumo_id → its measures, for pages and the API that list every supply. */
export function medidasPorInsumo(): Map<number, MedidaInsumo[]> {
  const filas = getDb()
    .prepare(`SELECT * FROM micho_insumo_medidas ORDER BY insumo_id, orden, id`)
    .all() as FilaMedida[];
  const out = new Map<number, MedidaInsumo[]>();
  for (const f of filas) out.set(f.insumo_id, [...(out.get(f.insumo_id) ?? []), conDiseno(f)]);
  return out;
}

export type DatosMedida = {
  /** Given: that measure is changed (and can be renamed); otherwise it goes by name. */
  id?: number | null;
  nombre: string;
  valor: number;
  valorMax?: number | null;
  unidad?: string | null;
  holgura?: number | null;
  fuente?: string | null;
  nota?: string | null;
};

/**
 * Writes a measure of a supply: by id, or by name ("Diámetro" again replaces
 * the one it had). New ones go last.
 */
export function guardarMedida(insumoId: number, d: DatosMedida): MedidaInsumo {
  const nombre = d.nombre?.trim();
  if (!nombre) throw new ErrorInsumo('Falta qué se mide ("Diámetro", "Alto"…)');
  if (!Number.isFinite(d.valor) || d.valor < 0) throw new ErrorInsumo(`${nombre}: la medida no es un número`);
  const max = d.valorMax ?? null;
  if (max !== null && (!Number.isFinite(max) || max < d.valor)) {
    throw new ErrorInsumo(`${nombre}: lo más (${max}) es menor que lo menos (${d.valor})`);
  }
  const holgura = d.holgura ?? null;
  if (holgura !== null && !Number.isFinite(holgura)) throw new ErrorInsumo(`${nombre}: la holgura no es un número`);
  const valores = [
    nombre,
    d.valor,
    max === d.valor ? null : max,
    d.unidad?.trim() || 'mm',
    holgura,
    fuenteValida(d.fuente),
    d.nota?.trim() || null
  ];
  const db = getDb();
  if (!db.prepare(`SELECT 1 FROM micho_insumos WHERE id = ?`).get(insumoId)) throw new ErrorInsumo('Ese insumo no existe');
  try {
    if (d.id) {
      const info = db
        .prepare(
          `UPDATE micho_insumo_medidas SET nombre = ?, valor = ?, valor_max = ?, unidad = ?, holgura = ?, fuente = ?,
                  nota = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND insumo_id = ?`
        )
        .run(...valores, d.id, insumoId);
      if (!info.changes) throw new ErrorInsumo('Esa medida no es de este insumo');
      return conDiseno(db.prepare(`SELECT * FROM micho_insumo_medidas WHERE id = ?`).get(d.id) as FilaMedida);
    }
    db.prepare(
      `INSERT INTO micho_insumo_medidas (nombre, valor, valor_max, unidad, holgura, fuente, nota, insumo_id, orden)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(orden), 0) + 1 FROM micho_insumo_medidas WHERE insumo_id = ?))
       ON CONFLICT(insumo_id, nombre) DO UPDATE SET valor = excluded.valor, valor_max = excluded.valor_max,
         unidad = excluded.unidad, holgura = excluded.holgura, fuente = excluded.fuente, nota = excluded.nota,
         updated_at = CURRENT_TIMESTAMP`
    ).run(...valores, insumoId, insumoId);
  } catch (err) {
    if (err instanceof ErrorInsumo) throw err;
    if (/UNIQUE/i.test((err as Error).message)) throw new ErrorInsumo(`Ya hay una medida "${nombre}" en este insumo`);
    throw err;
  }
  return conDiseno(
    db.prepare(`SELECT * FROM micho_insumo_medidas WHERE insumo_id = ? AND nombre = ?`).get(insumoId, nombre) as FilaMedida
  );
}

export function borrarMedida(id: number): void {
  getDb().prepare(`DELETE FROM micho_insumo_medidas WHERE id = ?`).run(id);
}

/** A measure as the API takes it: like the page, a range may come as text ("20.8-21.5"). */
export type EntradaMedida = {
  id?: number;
  nombre?: string;
  valor?: number | string | null;
  valor_max?: number | null;
  unidad?: string | null;
  holgura?: number | string | null;
  /** Instead of `holgura`: the measure to draw, from which the clearance is worked out. */
  para_disenar?: number | null;
  fuente?: string | null;
  nota?: string | null;
  /** true: removes the measure with that name (or id). */
  borrar?: boolean;
};

/**
 * Applies measures sent to the API. Each one goes by name (or id); only what
 * is sent changes, so `{nombre: "Diámetro", holgura: -0.2, fuente: "Probado"}`
 * keeps the measure it had. Returns what changed, for the reply.
 */
export function aplicarMedidas(insumoId: number, entradas: EntradaMedida[]): string[] {
  const cambios: string[] = [];
  for (const e of entradas) {
    const actuales = medidasDe(insumoId);
    const nombre = e.nombre?.trim();
    const actual = actuales.find((m) => (e.id ? m.id === e.id : m.nombre.toLowerCase() === nombre?.toLowerCase()));
    if (e.borrar) {
      if (actual) {
        borrarMedida(actual.id);
        cambios.push(`medida borrada: ${actual.nombre}`);
      }
      continue;
    }
    let valor = actual?.valor;
    let valorMax = actual?.valor_max ?? null;
    if (typeof e.valor === 'string') {
      const leida = leerMide(e.valor);
      if (!leida) throw new ErrorInsumo(`${nombre ?? actual?.nombre}: "${e.valor}" no es una medida`);
      valor = leida.valor;
      valorMax = e.valor_max !== undefined ? e.valor_max : leida.valorMax;
    } else if (typeof e.valor === 'number') {
      valor = e.valor;
      valorMax = e.valor_max !== undefined ? e.valor_max : null;
    } else if (e.valor_max !== undefined) {
      valorMax = e.valor_max;
    }
    if (valor === undefined) throw new ErrorInsumo(`${nombre ?? '?'}: falta \`valor\``);
    let holgura: number | null = actual?.holgura ?? null;
    if (typeof e.holgura === 'string') {
      const h = leerHolgura(e.holgura);
      if (h === null) throw new ErrorInsumo(`${nombre ?? actual?.nombre}: "${e.holgura}" no es una holgura`);
      holgura = h ?? null;
    } else if (e.holgura !== undefined) {
      holgura = e.holgura;
    }
    if (e.para_disenar != null) {
      // The clearance that gives this measure, from the same base paraDisenar uses.
      const pd = e.para_disenar;
      if (valorMax !== null && pd > valor && pd < valorMax) {
        throw new ErrorInsumo(`${nombre ?? actual?.nombre}: ${pd} queda entre lo menos y lo más; manda la holgura`);
      }
      holgura = redondo(pd >= (valorMax ?? valor) ? pd - (valorMax ?? valor) : pd - valor);
    }
    const m = guardarMedida(insumoId, {
      id: actual?.id,
      nombre: nombre || actual?.nombre || '',
      valor,
      valorMax,
      unidad: e.unidad !== undefined ? e.unidad : actual?.unidad,
      holgura,
      fuente: e.fuente !== undefined ? e.fuente : actual?.fuente,
      nota: e.nota !== undefined ? e.nota : actual?.nota
    });
    cambios.push(
      `medida ${actual ? 'actualizada' : 'agregada'}: ${m.nombre} ${medidaTexto(m)}` +
        (m.para_disenar !== null ? ` → ${m.para_disenar} (${holguraTexto(m.holgura!)})` : '')
    );
  }
  return cambios;
}

// ---------------------------------------------------------------------------
// Stock and use, as the supplies page shows them
// ---------------------------------------------------------------------------

export type StockInsumo = {
  total: number;
  /** Some colour is at or under its minimum, or negative. */
  bajo: boolean;
  colores: { color: string; cantidad: number; minimo: number | null }[];
};

/** What is on the shelf of each supply, every colour added up. */
export function stockPorInsumo(): Map<number, StockInsumo> {
  const filas = getDb()
    .prepare(
      `SELECT insumo_id, color, cantidad, minimo FROM micho_stock_materiales
        ORDER BY insumo_id, cantidad DESC, color COLLATE NOCASE`
    )
    .all() as { insumo_id: number; color: string; cantidad: number; minimo: number | null }[];
  const out = new Map<number, StockInsumo>();
  for (const f of filas) {
    const s = out.get(f.insumo_id) ?? { total: 0, bajo: false, colores: [] };
    s.total += f.cantidad;
    s.bajo ||= f.cantidad < 0 || (f.minimo !== null && f.cantidad <= f.minimo);
    s.colores.push({ color: f.color, cantidad: f.cantidad, minimo: f.minimo });
    out.set(f.insumo_id, s);
  }
  return out;
}

/** Products (slugs) whose costing takes each supply. */
export function productosPorInsumo(): Map<number, string[]> {
  const filas = getDb()
    .prepare(`SELECT DISTINCT insumo_id, slug FROM micho_producto_insumos ORDER BY insumo_id, slug`)
    .all() as { insumo_id: number; slug: string }[];
  const out = new Map<number, string[]>();
  for (const f of filas) out.set(f.insumo_id, [...(out.get(f.insumo_id) ?? []), f.slug]);
  return out;
}

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

/** Where uploaded photos go, inside the project. */
export const CARPETA_FOTOS = 'Taller/Insumos/Fotos';

export const TIPOS_FOTO: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
};

/** A project-relative image path, as an absolute one; null when it leaves the project or is not an image. */
export function rutaFoto(rel: string | null | undefined): string | null {
  if (!rel) return null;
  const root = projectRootPath();
  const abs = resolve(root, rel);
  const r = relative(root, abs);
  if (!r || r.startsWith('..') || isAbsolute(r)) return null;
  return TIPOS_FOTO[extname(abs).toLowerCase()] ? abs : null;
}

/** "Imán ferrita 12×3 mm" → "iman-ferrita-12x3-mm". */
export function nombreArchivo(nombre: string): string {
  return (
    nombre
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .replace(/×/g, 'x')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'insumo'
  );
}

/**
 * Links an image already in the project as the supply's photo (null unlinks
 * it; the file itself is never deleted).
 */
export function fijarFoto(insumoId: number, rel: string | null): void {
  if (rel !== null) {
    const abs = rutaFoto(rel);
    if (!abs || !existsSync(abs) || !statSync(abs).isFile()) {
      throw new ErrorInsumo(`La foto tiene que ser una imagen (jpg, png, webp) dentro del proyecto: ${rel}`);
    }
    rel = relative(projectRootPath(), abs).split(sep).join('/');
  }
  getDb().prepare(`UPDATE micho_insumos SET foto = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(rel, insumoId);
}

/**
 * Saves an uploaded photo under Taller/Insumos/Fotos, named after the supply,
 * as it came (full size: it is the one opened big), with its thumbnail in
 * chicas/ for the cards. Never writes over a photo: a second one of the same
 * supply gets "-2", so the one before stays on disk.
 */
export function guardarFotoSubida(insumoId: number, bytes: Buffer, ext: string, chica?: Buffer | null): string {
  const fila = getDb().prepare(`SELECT nombre, marca FROM micho_insumos WHERE id = ?`).get(insumoId) as
    | { nombre: string; marca: string }
    | undefined;
  if (!fila) throw new ErrorInsumo('Ese insumo no existe');
  const base = nombreArchivo(fila.marca ? `${fila.nombre} ${fila.marca}` : fila.nombre);
  const dir = join(projectRootPath(), ...CARPETA_FOTOS.split('/'));
  mkdirSync(dir, { recursive: true });
  // Taken by name whatever its extension: foto.jpg and foto.png would share chicas/foto.jpg.
  const usados = new Set(readdirSync(dir).map((f) => f.slice(0, f.length - extname(f).length).toLowerCase()));
  let tallo = base;
  for (let n = 2; usados.has(tallo); n++) tallo = `${base}-${n}`;
  const nombre = `${tallo}${ext}`;
  writeFileSync(join(dir, nombre), bytes);
  const rel = `${CARPETA_FOTOS}/${nombre}`;
  if (chica) escribirMiniatura(rel, chica);
  fijarFoto(insumoId, rel);
  return rel;
}

/** Thumbnails for the cards: small enough to load at once, big enough for the open card's 132 px at 2× and more. */
export const CARPETA_CHICAS = `${CARPETA_FOTOS}/chicas`;
export const MINIATURA_PX = 512;

/**
 * Where a photo's thumbnail goes: chicas/ with the same name for an uploaded
 * one; for one linked from elsewhere in the project, a name made from its
 * whole path, so two photos never share a thumbnail.
 */
export function rutaMiniatura(rel: string): string {
  const sinExt = rel.slice(0, rel.length - extname(rel).length);
  const subida = rel.startsWith(`${CARPETA_FOTOS}/`) && !rel.slice(CARPETA_FOTOS.length + 1).includes('/');
  return `${CARPETA_CHICAS}/${subida ? basename(sinExt) : nombreArchivo(sinExt)}.jpg`;
}

function escribirMiniatura(rel: string, chica: Buffer): string {
  const abs = join(projectRootPath(), ...rutaMiniatura(rel).split('/'));
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, chica);
  return abs;
}

/** JPEG, PNG, WebP or GIF by their first bytes: what a browser shows as it is. */
export function formatoImagen(b: Buffer): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return '.webp';
  if (b.subarray(0, 4).toString('latin1') === 'GIF8') return '.gif';
  return null;
}

async function sharpDe() {
  return (await import('sharp')).default;
}

/**
 * The photo to keep big: as it came when a browser can show it (resolution and
 * quality untouched); anything else sharp reads (TIFF, AVIF…) becomes a JPEG
 * of the same size.
 */
export async function fotoGrande(b: Buffer): Promise<{ bytes: Buffer; ext: string }> {
  const ext = formatoImagen(b);
  if (ext) return { bytes: b, ext };
  try {
    const sharp = await sharpDe();
    return { bytes: await sharp(b).rotate().jpeg({ quality: 92 }).toBuffer(), ext: '.jpg' };
  } catch {
    throw new ErrorInsumo('No pude leer esa imagen: usa una foto JPG, PNG o WebP');
  }
}

/** Upright and at most MINIATURA_PX on its long side; null when sharp is not there (the card then loads the big one). */
export async function hacerMiniatura(b: Buffer): Promise<Buffer | null> {
  try {
    const sharp = await sharpDe();
    return await sharp(b)
      .rotate()
      .resize(MINIATURA_PX, MINIATURA_PX, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 80 })
      .toBuffer();
  } catch {
    return null;
  }
}

/**
 * A photo's thumbnail on disk, made the first time it is asked for (photos
 * linked by path, or saved before thumbnails existed) and again when the photo
 * is newer than it. Null when it cannot be made: serve the big one.
 */
export async function miniaturaDe(rel: string): Promise<string | null> {
  const grande = rutaFoto(rel);
  const chica = rutaFoto(rutaMiniatura(rel));
  if (!grande || !chica || !existsSync(grande)) return null;
  if (existsSync(chica) && statSync(chica).mtimeMs >= statSync(grande).mtimeMs) return chica;
  const bytes = await hacerMiniatura(readFileSync(grande));
  return bytes ? escribirMiniatura(rel, bytes) : null;
}

/**
 * The photo's URL for <img>: the thumbnail for cards, the big one to open. It
 * changes whenever the photo does, so no browser shows the old one.
 */
export function urlFotoInsumo(i: { id: number; foto: string | null }, tam: 'chica' | 'grande' = 'chica'): string | null {
  if (!i.foto) return null;
  let h = 0;
  for (const c of i.foto) h = (h * 31 + c.charCodeAt(0)) | 0;
  return `/api/micho/insumos/foto?id=${i.id}&v=${(h >>> 0).toString(36)}${tam === 'chica' ? '&tam=chica' : ''}`;
}
