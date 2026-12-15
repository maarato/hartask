import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { getDb } from '@/lib/db/client';
import { databasePath } from '@/lib/hartask/config';
import { rutaDeProducto } from '@/lib/micho/catalogo';
import { listarMaquinas } from '@/lib/micho/maquinas';
import { entradasZip, leer3mf } from '@/lib/micho/tresmf';

/**
 * How each model of a product is printed on each kind of machine: the slicer
 * settings worth writing down (layer, walls, infill, supports, temperatures…),
 * time and filament. A kind of machine, not a machine: "Creality K1C" holds
 * for both K1C. A 3mf project already carries its settings; they are read from
 * it (once, while the file stays the same) and can be saved as the row for its
 * machine. Also the pictures a model card shows: a 3mf's plate thumbnail, or
 * the snapshot the 3D viewer took of an STL.
 */

export type Impresion = {
  id: number;
  slug: string;
  /** The model, by its path inside the product folder. */
  archivo: string;
  /** Kind of machine: "Bambu Lab A1", "Creality K1C". */
  maquina: string;
  perfil: string | null;
  material: string | null;
  /** Layer height, mm. */
  capa: number | null;
  paredes: number | null;
  /** Infill, %. */
  relleno: number | null;
  patron: string | null;
  soportes: string | null;
  adherencia: string | null;
  /** Nozzle and bed, °C. */
  boquilla: number | null;
  cama: number | null;
  placa: string | null;
  minutos: number | null;
  metros: number | null;
  gramos: number | null;
  /** The 3mf or gcode in the product folder ready for this machine. */
  archivo_listo: string | null;
  nota: string | null;
  updated_at: string;
};

export const CAMPOS_IMPRESION = [
  'perfil',
  'material',
  'capa',
  'paredes',
  'relleno',
  'patron',
  'soportes',
  'adherencia',
  'boquilla',
  'cama',
  'placa',
  'minutos',
  'metros',
  'gramos',
  'archivo_listo',
  'nota'
] as const;
type Campo = (typeof CAMPOS_IMPRESION)[number];
const NUMERICOS: readonly Campo[] = ['capa', 'paredes', 'relleno', 'boquilla', 'cama', 'minutos', 'metros', 'gramos'];

export type DatosImpresion = { maquina: string } & Partial<Pick<Impresion, Campo>>;

export class ErrorImpresion extends Error {}

/** Values offered while typing (anything else can be written). */
export const SOPORTES = ['Sin soportes', 'Árbol', 'Árbol (solo desde la cama)', 'Normal', 'Normal (solo desde la cama)', 'Pintados'];
export const ADHERENCIAS = ['Nada', 'Brim automático', 'Brim', 'Orejas de brim', 'Raft', 'Pegamento'];
export const PLACAS = ['PEI texturizada', 'PEI lisa', 'Cool Plate', 'Engineering Plate', 'Vidrio'];
export const PATRONES = ['Giroide', 'Rejilla', 'Cúbico', 'Panal', 'Rayo', 'Líneas', 'Triángulos', 'Concéntrico'];

// ---------------------------------------------------------------------------
// Kinds of machine
// ---------------------------------------------------------------------------

/** "Creality K1C - 2" → "Creality K1C", "Bambu Lab A1 AMS" → "Bambu Lab A1". */
export function modeloDeMaquina(nombre: string): string {
  return nombre
    .replace(/\s*-\s*\d+\s*$/, '')
    .replace(/\s+AMS$/i, '')
    .trim();
}

/** The kinds of 3D printer in /maquinas that still work, in their order there. */
export function modelosDeMaquina(): string[] {
  const vistos: string[] = [];
  for (const m of listarMaquinas()) {
    if (m.tipo !== 'Impresora 3D' || m.estado === 'Fuera de servicio') continue;
    const modelo = modeloDeMaquina(m.nombre);
    if (!vistos.some((v) => v.toLowerCase() === modelo.toLowerCase())) vistos.push(modelo);
  }
  return vistos;
}

/**
 * The kind of machine a slicer printer profile is for: "Bambu Lab A1 0.4
 * nozzle" → "Bambu Lab A1", named as /maquinas names it when it is there.
 */
export function maquinaDeImpresora(perfil: string | null | undefined): string | null {
  const limpio = (perfil ?? '')
    .replace(/\s*\(?\d+(\.\d+)?\s*mm?\s*nozzle\)?/i, '')
    .replace(/\s*\d+(\.\d+)?\s*nozzle/i, '')
    .trim();
  if (!limpio) return null;
  const plano = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return modelosDeMaquina().find((m) => plano(m) === plano(limpio)) ?? limpio;
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/** archivo → how it is printed on each kind of machine, for one product. */
export function impresionesDe(slug: string): Map<string, Impresion[]> {
  const filas = getDb()
    .prepare(`SELECT * FROM micho_modelo_impresion WHERE slug = ? ORDER BY archivo, maquina COLLATE NOCASE`)
    .all(slug) as Impresion[];
  const out = new Map<string, Impresion[]>();
  for (const f of filas) out.set(f.archivo, [...(out.get(f.archivo) ?? []), f]);
  return out;
}

function valorLimpio(campo: Campo, v: unknown): string | number | null {
  if (v === null || v === undefined || v === '') return null;
  if (NUMERICOS.includes(campo)) {
    const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) throw new ErrorImpresion(`${campo}: "${v}" no es un número`);
    return campo === 'paredes' ? Math.round(n) : n;
  }
  return String(v).trim() || null;
}

/**
 * Writes how a model prints on a kind of machine: by `id`, or by machine (the
 * same machine again changes its row). Only what `datos` carries changes;
 * null clears a field.
 */
export function guardarImpresion(slug: string, archivo: string, datos: DatosImpresion & { id?: number | null }): Impresion {
  const maquina = datos.maquina?.trim();
  if (!maquina) throw new ErrorImpresion('Falta la máquina');
  const db = getDb();
  const actual = (
    datos.id
      ? db.prepare(`SELECT * FROM micho_modelo_impresion WHERE id = ? AND slug = ? AND archivo = ?`).get(datos.id, slug, archivo)
      : db.prepare(`SELECT * FROM micho_modelo_impresion WHERE slug = ? AND archivo = ? AND maquina = ?`).get(slug, archivo, maquina)
  ) as Impresion | undefined;
  if (datos.id && !actual) throw new ErrorImpresion('Esos parámetros no son de este modelo');
  // Found by machine ("bambu lab a1"), it keeps the name it was written with; by id, it can be renamed.
  const valores = CAMPOS_IMPRESION.map((c) => (datos[c] === undefined ? (actual?.[c] ?? null) : valorLimpio(c, datos[c])));
  try {
    if (actual) {
      db.prepare(
        `UPDATE micho_modelo_impresion SET maquina = ?, ${CAMPOS_IMPRESION.map((c) => `${c} = ?`).join(', ')},
                updated_at = CURRENT_TIMESTAMP WHERE id = ?`
      ).run(datos.id ? maquina : actual.maquina, ...valores, actual.id);
      return db.prepare(`SELECT * FROM micho_modelo_impresion WHERE id = ?`).get(actual.id) as Impresion;
    }
    const info = db
      .prepare(
        `INSERT INTO micho_modelo_impresion (slug, archivo, maquina, ${CAMPOS_IMPRESION.join(', ')})
         VALUES (?, ?, ?, ${CAMPOS_IMPRESION.map(() => '?').join(', ')})`
      )
      .run(slug, archivo, maquina, ...valores);
    return db.prepare(`SELECT * FROM micho_modelo_impresion WHERE id = ?`).get(info.lastInsertRowid) as Impresion;
  } catch (err) {
    if (/UNIQUE/i.test((err as Error).message)) throw new ErrorImpresion(`Este modelo ya tiene parámetros para ${maquina}`);
    throw err;
  }
}

export function borrarImpresion(id: number): void {
  getDb().prepare(`DELETE FROM micho_modelo_impresion WHERE id = ?`).run(id);
}

/** "1:30", "1 h 30", "1h30m", "90", "90 min", "2.5 h" → minutes. Null when it is none of those. */
export function leerMinutos(texto: string | null | undefined): number | null {
  const t = (texto ?? '').trim().toLowerCase().replace(',', '.');
  if (!t) return null;
  let m = /^(\d+):(\d{1,2})$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(\d+(?:\.\d+)?)\s*h(?:oras?|rs?)?\s*(?:(\d+)\s*(?:m|min|minutos?)?)?$/.exec(t);
  if (m) return Math.round(Number(m[1]) * 60 + Number(m[2] ?? 0));
  m = /^(\d+(?:\.\d+)?)\s*(?:m|min|minutos?)?$/.exec(t);
  return m ? Number(m[1]) : null;
}

/** 90 → "1 h 30 min", 45 → "45 min". */
export function minutosTexto(min: number): string {
  const total = Math.round(min);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}

/** "0.2 mm · 3 paredes · 15 % giroide · sin soportes · 220/65 °C": a row in one line. */
export function resumenImpresion(i: Partial<Omit<Impresion, 'maquina'>>): string {
  const n = (v: number) => Number(v.toFixed(2)).toString();
  const partes: string[] = [];
  if (i.capa != null) partes.push(`${n(i.capa)} mm`);
  if (i.paredes != null) partes.push(`${i.paredes} ${i.paredes === 1 ? 'pared' : 'paredes'}`);
  if (i.relleno != null) partes.push(`${n(i.relleno)} %${i.patron ? ` ${i.patron.toLowerCase()}` : ''}`);
  if (i.soportes) partes.push(i.soportes.toLowerCase());
  if (i.adherencia && i.adherencia !== 'Nada') partes.push(i.adherencia.toLowerCase());
  if (i.boquilla != null || i.cama != null) partes.push(`${i.boquilla != null ? n(i.boquilla) : '?'}/${i.cama != null ? n(i.cama) : '?'} °C`);
  if (i.minutos != null) partes.push(minutosTexto(i.minutos));
  if (i.gramos != null) partes.push(`${n(i.gramos)} g`);
  else if (i.metros != null) partes.push(`${n(i.metros)} m`);
  return partes.join(' · ');
}

// ---------------------------------------------------------------------------
// What a 3mf project carries
// ---------------------------------------------------------------------------

export type Parametros3mf = Omit<DatosImpresion, 'maquina' | 'archivo_listo' | 'nota'> & {
  /** Printer profile as the slicer names it ("Bambu Lab A1 0.4 nozzle"). */
  impresora: string | null;
  /** Kind of machine it maps to, null without a printer profile. */
  maquina: string | null;
  placas: number;
  /** Some object inside has settings of its own that differ from these. */
  ajustesPorPieza: boolean;
  /** It has a plate thumbnail to show on its card. */
  miniatura: boolean;
};

const PATRON: Record<string, string> = {
  gyroid: 'Giroide',
  grid: 'Rejilla',
  cubic: 'Cúbico',
  adaptivecubic: 'Cúbico adaptable',
  supportcubic: 'Cúbico de soporte',
  honeycomb: 'Panal',
  '3dhoneycomb': 'Panal 3D',
  lightning: 'Rayo',
  line: 'Líneas',
  rectilinear: 'Rectilíneo',
  alignedrectilinear: 'Rectilíneo alineado',
  zigzag: 'Zigzag',
  crosshatch: 'Entrecruzado',
  triangles: 'Triángulos',
  tribrid: 'Tribrid',
  stars: 'Estrellas',
  concentric: 'Concéntrico',
  hilbertcurve: 'Curva de Hilbert',
  archimedeanchords: 'Cuerdas de Arquímedes',
  octagramspiral: 'Espiral octagrama'
};

const BRIM: Record<string, string> = {
  auto_brim: 'Brim automático',
  outer_only: 'Brim',
  inner_only: 'Brim por dentro',
  outer_and_inner: 'Brim (por dentro y fuera)',
  brim_ears: 'Orejas de brim',
  painted: 'Brim pintado',
  no_brim: 'Nada'
};

function uno(v: unknown, i = 0): string | null {
  const x = Array.isArray(v) ? (v[i] ?? v[0]) : v;
  return typeof x === 'string' ? x.trim() || null : typeof x === 'number' ? String(x) : null;
}

function numero(v: unknown, i = 0): number | null {
  const t = uno(v, i);
  const n = t === null ? NaN : Number(t.replace('%', ''));
  return Number.isFinite(n) ? n : null;
}

/** The bed temperature key that goes with the plate the project is set for. */
function placaYCama(ajustes: Record<string, unknown>, i: number): { placa: string | null; cama: number | null } {
  const tipo = uno(ajustes.curr_bed_type);
  if (!tipo) return { placa: null, cama: null };
  const t = tipo.toLowerCase();
  const [placa, clave] = t.includes('textured') && t.includes('cool')
    ? ['Cool Plate texturizada', 'textured_cool_plate_temp']
    : t.includes('textured')
      ? ['PEI texturizada', 'textured_plate_temp']
      : t.includes('supertack')
        ? ['Cool Plate SuperTack', 'supertack_plate_temp']
        : t.includes('cool')
          ? ['Cool Plate', 'cool_plate_temp']
          : t.includes('eng')
            ? ['Engineering Plate', 'eng_plate_temp']
            : ['PEI lisa', 'hot_plate_temp'];
  const cama = numero(ajustes[clave], i);
  return { placa, cama: cama ? cama : null };
}

/**
 * The print settings of a slicer project (Bambu Studio, Orca, Creality Print,
 * Anycubic Slicer): its printer, process profile, the main settings for the
 * first filament the model uses, and — when the plate was sliced — time and
 * filament. Null when the 3mf carries no slicer settings (a plain 3MF).
 */
export function parametros3mf(buf: Buffer): Parametros3mf | null {
  let zip: Map<string, () => Buffer>;
  try {
    zip = entradasZip(buf);
  } catch {
    return null;
  }
  const leer = (nombre: string): string | null => {
    const clave = [...zip.keys()].find((k) => k.toLowerCase() === nombre.toLowerCase());
    try {
      return clave ? zip.get(clave)!().toString('utf8') : null;
    } catch {
      return null;
    }
  };
  let ajustes: Record<string, unknown>;
  try {
    const crudo = leer('Metadata/project_settings.config');
    if (!crudo) return null;
    ajustes = JSON.parse(crudo) as Record<string, unknown>;
  } catch {
    return null;
  }

  const filamentos = leer3mf(buf)?.filamentos.filter((f) => f.usado && !f.manual) ?? [];
  const i = Math.max(0, (filamentos[0]?.n ?? 1) - 1);
  const perfiles = Array.isArray(ajustes.filament_settings_id) ? ajustes.filament_settings_id : [];
  const tipos = Array.isArray(ajustes.filament_type) ? ajustes.filament_type : [];
  const materiales = [
    ...new Set(
      (filamentos.length ? filamentos.map((f) => f.n - 1) : [i]).map(
        (k) => (uno(perfiles, k) ?? '').replace(/\s*@.*$/, '').trim() || uno(tipos, k) || ''
      )
    )
  ].filter(Boolean);

  const conSoporte = uno(ajustes.enable_support) === '1' || uno(ajustes.enable_support) === 'true';
  const tipoSoporte = (uno(ajustes.support_type) ?? '').toLowerCase();
  const soloCama = uno(ajustes.support_on_build_plate_only) === '1';
  const soportes = conSoporte
    ? `${tipoSoporte.startsWith('tree') ? 'Árbol' : 'Normal'}${soloCama ? ' (solo desde la cama)' : ''}`
    : 'Sin soportes';
  const raft = numero(ajustes.raft_layers) ?? 0;
  const brim = uno(ajustes.brim_type);
  const patron = uno(ajustes.sparse_infill_pattern);
  const { placa, cama } = placaYCama(ajustes, i);

  // Time and filament, only in a project saved after slicing.
  let minutos: number | null = null;
  let gramos: number | null = null;
  let metros: number | null = null;
  const corte = leer('Metadata/slice_info.config');
  if (corte) {
    const suma = (re: RegExp) => [...corte.matchAll(re)].reduce((s, m) => s + Number(m[1]), 0);
    const seg = suma(/key="prediction"\s+value="([\d.]+)"/g);
    const g = suma(/key="weight"\s+value="([\d.]+)"/g);
    const m = suma(/\bused_m="([\d.]+)"/g);
    minutos = seg ? Math.round(seg / 60) : null;
    gramos = g ? Number(g.toFixed(1)) : null;
    metros = m ? Number(m.toFixed(2)) : null;
  }

  const objetos = leer('Metadata/model_settings.config') ?? '';
  const ajustesPorPieza = /<object\b[\s\S]*?key="(layer_height|wall_loops|sparse_infill_density|enable_support)"/.test(objetos);
  const placas = [...zip.keys()].filter((k) => /^metadata\/plate_\d+\.png$/i.test(k)).length;
  const impresora = uno(ajustes.printer_settings_id) ?? uno(ajustes.printer_model);

  return {
    impresora,
    maquina: maquinaDeImpresora(impresora),
    perfil: uno(ajustes.print_settings_id),
    material: materiales.join(' + ') || null,
    capa: numero(ajustes.layer_height),
    paredes: numero(ajustes.wall_loops),
    relleno: numero(ajustes.sparse_infill_density),
    patron: patron ? (PATRON[patron.toLowerCase()] ?? patron) : null,
    soportes,
    adherencia: raft > 0 ? 'Raft' : brim ? (BRIM[brim] ?? brim) : null,
    boquilla: numero(ajustes.nozzle_temperature, i),
    cama,
    placa,
    minutos,
    gramos,
    metros,
    placas: Math.max(placas, 1),
    ajustesPorPieza,
    miniatura: miniatura3mf(zip) !== null
  };
}

/** The first plate's picture a slicer saves in the project (or a plain 3MF's thumbnail). */
function miniatura3mf(zip: Map<string, () => Buffer>): Buffer | null {
  const nombres = [...zip.keys()];
  const clave =
    ['Metadata/plate_1.png', 'Metadata/thumbnail.png', 'Thumbnails/thumbnail.png', 'Metadata/plate_1_small.png']
      .map((n) => nombres.find((k) => k.toLowerCase() === n.toLowerCase()))
      .find(Boolean) ?? nombres.find((k) => /^metadata\/plate_\d+\.png$/i.test(k));
  if (!clave) return null;
  try {
    return zip.get(clave)!();
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cache: read each 3mf once while it keeps its size and date
// ---------------------------------------------------------------------------

const MAX_BYTES = 200 * 1024 * 1024;

/** Where card pictures are kept: next to the database, never in the product folders. */
function carpetaMiniaturas(): string {
  return join(dirname(databasePath()), 'miniaturas');
}

function huella(ruta: string, st: { size: number; mtimeMs: number }): string {
  return createHash('sha1').update(`${ruta}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex');
}

function rutaMiniatura(ruta: string, st: { size: number; mtimeMs: number }): string {
  return join(carpetaMiniaturas(), `${huella(ruta, st)}.png`);
}

/**
 * A 3mf's settings, read once and kept while the file stays the same; its
 * plate picture is saved as the card's picture in the same read. Null when it
 * is not a 3mf, cannot be read or carries no slicer settings.
 */
export function parametrosDe3mf(ruta: string): Parametros3mf | null {
  if (extname(ruta).toLowerCase() !== '.3mf') return null;
  const abs = rutaDeProducto(ruta);
  if (!abs) return null;
  let st: { size: number; mtimeMs: number };
  try {
    st = statSync(abs);
  } catch {
    return null;
  }
  const db = getDb();
  const fila = db.prepare(`SELECT bytes, mtime_ms, datos FROM micho_3mf_parametros WHERE ruta = ?`).get(ruta) as
    | { bytes: number; mtime_ms: number; datos: string | null }
    | undefined;
  if (fila && fila.bytes === st.size && fila.mtime_ms === st.mtimeMs) {
    try {
      return fila.datos ? (JSON.parse(fila.datos) as Parametros3mf) : null;
    } catch {
      return null;
    }
  }
  let datos: Parametros3mf | null = null;
  if (st.size <= MAX_BYTES) {
    try {
      const buf = readFileSync(abs);
      datos = parametros3mf(buf);
      const png = miniatura3mf(entradasZip(buf));
      if (png) guardarPng(rutaMiniatura(ruta, st), png);
      if (datos) datos.miniatura = png !== null;
    } catch {
      datos = null;
    }
  }
  db.prepare(
    `INSERT INTO micho_3mf_parametros (ruta, bytes, mtime_ms, datos) VALUES (?, ?, ?, ?)
     ON CONFLICT(ruta) DO UPDATE SET bytes = excluded.bytes, mtime_ms = excluded.mtime_ms, datos = excluded.datos,
       updated_at = CURRENT_TIMESTAMP`
  ).run(ruta, st.size, st.mtimeMs, datos ? JSON.stringify(datos) : null);
  return datos;
}

function guardarPng(abs: string, png: Buffer): void {
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, png);
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * The picture of a model for its card, if there is one: a 3mf's plate (read
 * now if it was not yet), or the snapshot the 3D viewer took of an STL or OBJ.
 * Kept by the file's path, size and date, so a changed model shows no old picture.
 */
export function miniaturaModelo(ruta: string): Buffer | null {
  const abs = rutaDeProducto(ruta);
  if (!abs) return null;
  let st: { size: number; mtimeMs: number };
  try {
    st = statSync(abs);
  } catch {
    return null;
  }
  const png = rutaMiniatura(ruta, st);
  if (!existsSync(png) && extname(ruta).toLowerCase() === '.3mf') parametrosDe3mf(ruta);
  return existsSync(png) ? readFileSync(png) : null;
}

/** Whether a model already has its card picture, without reading anything big. */
export function tieneMiniatura(ruta: string): boolean {
  const abs = rutaDeProducto(ruta);
  if (!abs) return false;
  try {
    return existsSync(rutaMiniatura(ruta, statSync(abs)));
  } catch {
    return false;
  }
}

/** Keeps the snapshot the 3D viewer took of an STL or OBJ as its card picture. */
export function guardarMiniaturaModelo(ruta: string, png: Buffer): void {
  if (!['.stl', '.obj'].includes(extname(ruta).toLowerCase())) throw new ErrorImpresion('Solo los STL y OBJ guardan su foto del visor');
  if (!png.subarray(0, 8).equals(PNG) || png.length > 3 * 1024 * 1024) throw new ErrorImpresion('No es una imagen PNG');
  const abs = rutaDeProducto(ruta);
  if (!abs || !existsSync(abs)) throw new ErrorImpresion('Ese modelo no está en la carpeta del producto');
  guardarPng(rutaMiniatura(ruta, statSync(abs)), png);
}
