import { readFileSync, statSync } from 'node:fs';
import { getDb } from '@/lib/db/client';
import { type Archivo, type Producto, listarProductos, rutaDeProducto } from '@/lib/micho/catalogo';
import { colorEnTexto, CUALQUIERA, esCualquiera, mismoColor, mismoNombre, nombreDeHex } from '@/lib/micho/colores';
import { consumiblesDe, listarMaquinas, type Maquina } from '@/lib/micho/maquinas';
import { claveArchivo, esDeProduccion, type Marca } from '@/lib/micho/modelos';
import { type Filamento, type Info3mf, leer3mf } from '@/lib/micho/tresmf';

/**
 * The filament colours each product prints with, and the search the other way
 * round: given the colours loaded on a machine, what can be printed with them.
 *
 * A product has one or more "formas": the colours one way of printing it needs
 * together (rojo + blanco + amarillo for a snowflake with a name; just negro,
 * or just blanco, for a cat sold in either). A forma may come from one of its
 * 3mf — linked by the file's path inside the product folder, like file marks —
 * or be written by hand. "Cualquiera" stands for a colour that can be any.
 */

export type Forma = {
  id: number;
  slug: string;
  colores: string[];
  /** The 3mf it is printed from, as a path inside the product folder; null = written by hand. */
  archivo: string | null;
  nota: string | null;
  orden: number;
};

type FilaForma = Omit<Forma, 'colores'> & { colores: string };

function deFila(f: FilaForma): Forma {
  let colores: string[] = [];
  try {
    const v = JSON.parse(f.colores) as unknown;
    colores = Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string') : [];
  } catch {
    colores = [];
  }
  return { ...f, colores };
}

/**
 * Trimmed, empties dropped, the same colour written twice kept once ("Blanco",
 * "blanca"), and any way of writing "any colour" spelled "Cualquiera". Two
 * "Cualquiera" stay two: they are two different colours, whichever they are.
 */
export function limpiarColores(lista: (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const crudo of lista) {
    const c = crudo?.trim();
    if (!c) continue;
    if (esCualquiera(c)) {
      out.push(CUALQUIERA);
      continue;
    }
    const bonito = c.charAt(0).toUpperCase() + c.slice(1);
    if (!out.some((o) => !esCualquiera(o) && mismoNombre(o, bonito))) out.push(bonito);
  }
  return out;
}

export function formasDe(slug: string): Forma[] {
  return (
    getDb()
      .prepare(`SELECT id, slug, colores, archivo, nota, orden FROM micho_producto_colores WHERE slug = ? ORDER BY orden, id`)
      .all(slug) as FilaForma[]
  ).map(deFila);
}

export function todasLasFormas(): Map<string, Forma[]> {
  const out = new Map<string, Forma[]>();
  const filas = getDb()
    .prepare(`SELECT id, slug, colores, archivo, nota, orden FROM micho_producto_colores ORDER BY slug, orden, id`)
    .all() as FilaForma[];
  for (const f of filas) out.set(f.slug, [...(out.get(f.slug) ?? []), deFila(f)]);
  return out;
}

export type DatosForma = { colores: (string | null | undefined)[]; archivo?: string | null; nota?: string | null };

/** Adds one way of printing the product; with no colours there is nothing to add. */
export function agregarForma(slug: string, d: DatosForma): Forma | null {
  const colores = limpiarColores(d.colores);
  if (!colores.length) return null;
  const db = getDb();
  const orden = (
    db.prepare(`SELECT COALESCE(MAX(orden), 0) + 1 AS n FROM micho_producto_colores WHERE slug = ?`).get(slug) as { n: number }
  ).n;
  const info = db
    .prepare(`INSERT INTO micho_producto_colores (slug, colores, archivo, nota, orden) VALUES (?, ?, ?, ?, ?)`)
    .run(slug, JSON.stringify(colores), d.archivo?.trim() || null, d.nota?.trim() || null, orden);
  return formasDe(slug).find((f) => f.id === Number(info.lastInsertRowid)) ?? null;
}

/** Changes a forma; emptied of colours, it goes away. */
export function actualizarForma(slug: string, id: number, d: DatosForma): void {
  const colores = limpiarColores(d.colores);
  const db = getDb();
  if (!colores.length) {
    borrarForma(slug, id);
    return;
  }
  db.prepare(
    `UPDATE micho_producto_colores SET colores = ?, archivo = ?, nota = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND slug = ?`
  ).run(JSON.stringify(colores), d.archivo?.trim() || null, d.nota?.trim() || null, id, slug);
}

export function borrarForma(slug: string, id: number): void {
  getDb().prepare(`DELETE FROM micho_producto_colores WHERE id = ? AND slug = ?`).run(id, slug);
}

/** The product's formas become exactly these, in this order. */
export function reemplazarFormas(slug: string, lista: DatosForma[]): Forma[] {
  const db = getDb();
  db.transaction(() => {
    db.prepare(`DELETE FROM micho_producto_colores WHERE slug = ?`).run(slug);
    for (const d of lista) agregarForma(slug, d);
  })();
  return formasDe(slug);
}

// ---------------------------------------------------------------------------
// What a 3mf brings
// ---------------------------------------------------------------------------

const MAX_BYTES = 200 * 1024 * 1024;

/**
 * A 3mf's printer and filaments, read once and kept while the file keeps its
 * size and date — opening a big painted model on every visit would be slow on
 * this disk. Null when it is not a 3mf or cannot be read.
 */
export function filamentosDe3mf(a: Pick<Archivo, 'ruta' | 'ext'>): Info3mf | null {
  if (a.ext.toLowerCase() !== '.3mf') return null;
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
  const fila = db.prepare(`SELECT bytes, mtime_ms, datos FROM micho_3mf_filamentos WHERE ruta = ?`).get(a.ruta) as
    | { bytes: number; mtime_ms: number; datos: string | null }
    | undefined;
  if (fila && fila.bytes === bytes && fila.mtime_ms === mtime) {
    try {
      return fila.datos ? (JSON.parse(fila.datos) as Info3mf) : null;
    } catch {
      return null;
    }
  }

  let info: Info3mf | null = null;
  if (bytes <= MAX_BYTES) {
    try {
      info = leer3mf(readFileSync(abs));
    } catch {
      info = null;
    }
  }
  db.prepare(
    `INSERT INTO micho_3mf_filamentos (ruta, bytes, mtime_ms, datos) VALUES (?, ?, ?, ?)
     ON CONFLICT(ruta) DO UPDATE SET bytes = excluded.bytes, mtime_ms = excluded.mtime_ms, datos = excluded.datos,
       updated_at = CURRENT_TIMESTAMP`
  ).run(a.ruta, bytes, mtime, info ? JSON.stringify(info) : null);
  return info;
}

/** A filament by name: the colour its profile names ("PLA+ Negro GST3d"), else the nearest to its hex. */
export function nombreFilamento(f: Pick<Filamento, 'hex' | 'perfil'>): string | null {
  return colorEnTexto(f.perfil) ?? nombreDeHex(f.hex) ?? f.hex;
}

/** The colours a 3mf prints with, by name, each once, in filament order. */
export function coloresDe3mf(info: Info3mf): string[] {
  return limpiarColores(info.filamentos.filter((f) => f.usado).map(nombreFilamento));
}

/** "Anycubic Kobra X 0.4 nozzle" → "Anycubic Kobra X": the printer, without nozzle or plate. */
export function impresoraCorta(impresora: string | null | undefined): string | null {
  if (!impresora) return null;
  return impresora.replace(/\s*\(.*\)\s*$/, '').replace(/\s+[\d.]+\s*(mm\s*)?nozzle.*$/i, '').trim() || null;
}

function palabras(s: string): string[] {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Whether a 3mf is set up for this machine: the printer profile's words cover
 * the machine's model ("Bambu Lab A1 0.4 nozzle" for "Bambu Lab A1 AMS" too,
 * leaving AMS, numbers and nicknames aside).
 */
export function es3mfDeMaquina(impresora: string | null | undefined, maquina: string): boolean {
  const corta = impresoraCorta(impresora);
  if (!corta) return false;
  const deImpresora = palabras(corta);
  const deMaquina = palabras(maquina).filter((w) => !['ams', 'ace', 'pro', 'combo'].includes(w) && !/^\d+$/.test(w));
  return deImpresora.length > 0 && deImpresora.every((w) => deMaquina.includes(w));
}

export type Sugerencia = {
  colores: string[];
  /** The 3mf that bring these colours, production ones first. */
  archivos: { clave: string; impresora: string | null }[];
  filamentos: Filamento[];
};

/** Most 3mf a product page reads to suggest colours, so a folder full of tests does not stall it. */
const MAX_SUGERENCIAS = 10;

/**
 * What the product's 3mf say it prints with, grouped by the same colours (a
 * folder of copos with a name each is one suggestion), leaving out the ones
 * already linked to a forma, tests, references, files set aside in old files
 * and colours the product already has a forma with. Production ones first, then what gets made, then the rest.
 */
export function sugerenciasDe(archivos: Archivo[], marcas: Map<string, Marca>, formas: Forma[]): Sugerencia[] {
  const ligados = new Set(formas.map((f) => f.archivo).filter(Boolean));
  const candidatos = archivos
    .filter((a) => a.ext.toLowerCase() === '.3mf' && !/(^|\/)old files(\/|$)/i.test(a.subcarpeta))
    .map((a) => ({ a, clave: claveArchivo(a), rol: marcas.get(claveArchivo(a))?.rol ?? null }))
    .filter((c) => !ligados.has(c.clave) && c.rol !== 'Prueba' && c.rol !== 'Referencia')
    .sort(
      (x, y) =>
        Number(esDeProduccion(y.a)) - Number(esDeProduccion(x.a)) ||
        Number(y.rol === 'Se fabrica') - Number(x.rol === 'Se fabrica') ||
        x.clave.localeCompare(y.clave)
    )
    .slice(0, MAX_SUGERENCIAS);

  const grupos: Sugerencia[] = [];
  for (const c of candidatos) {
    const info = filamentosDe3mf(c.a);
    if (!info) continue;
    const colores = coloresDe3mf(info);
    if (!colores.length) continue;
    const igual = grupos.find(
      (g) => g.colores.length === colores.length && g.colores.every((x) => colores.some((y) => mismoNombre(x, y)))
    );
    const archivo = { clave: c.clave, impresora: info.impresora };
    // The slicer project set up for a printer leads its group: it is the one sent to the machine.
    if (igual && archivo.impresora && !igual.archivos[0].impresora) {
      igual.archivos.unshift(archivo);
      igual.filamentos = info.filamentos.filter((f) => f.usado);
    } else if (igual) igual.archivos.push(archivo);
    else grupos.push({ colores, archivos: [archivo], filamentos: info.filamentos.filter((f) => f.usado) });
  }
  // Colours the product already has a forma for add nothing to the search.
  const mismos = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.some((y) => mismoNombre(x, y)));
  return grupos.filter((g) => !formas.some((f) => mismos(f.colores, g.colores)));
}

// ---------------------------------------------------------------------------
// The search: what can be printed with these colours
// ---------------------------------------------------------------------------

export type Evaluacion = {
  forma: Forma;
  /** Needed colours not loaded; "Otro color" for a "Cualquiera" no free colour is left for. */
  faltan: string[];
  /** Each needed colour with the loaded one it is printed with. */
  usa: { requerido: string; cargado: string }[];
  /** Different colours this forma takes at once. */
  necesita: number;
  /** Loaded colours left over, the ones a "Cualquiera" can be. */
  libres: string[];
};

/**
 * How a forma fares with the loaded colours. Needed colours are matched most
 * specific first ("Azul marino" before "Azul"), each loaded colour serving one;
 * then every "Cualquiera" takes one of the loaded colours left.
 */
export function evaluarForma(forma: Forma, cargados: string[]): Evaluacion {
  const disponibles = cargados.map((c) => c.trim()).filter(Boolean);
  const especificos = forma.colores.filter((c) => !esCualquiera(c));
  const comodines = forma.colores.length - especificos.length;
  const ordenados = [...especificos].sort((a, b) => b.split(/\s+/).length - a.split(/\s+/).length);

  const tomados = new Set<number>();
  const usa: Evaluacion['usa'] = [];
  const faltan: string[] = [];
  for (const r of ordenados) {
    let i = disponibles.findIndex((c, k) => !tomados.has(k) && mismoColor(r, c));
    // Two needed colours a single loaded one serves (written differently): it serves both.
    if (i < 0) i = disponibles.findIndex((c) => mismoColor(r, c));
    if (i >= 0) {
      tomados.add(i);
      usa.push({ requerido: r, cargado: disponibles[i] });
    } else faltan.push(r);
  }
  const libres = disponibles.filter((_, k) => !tomados.has(k));
  for (let k = 0; k < comodines; k++) {
    if (libres[k]) usa.push({ requerido: CUALQUIERA, cargado: libres[k] });
    else faltan.push('Otro color');
  }
  // Back in the forma's own order.
  const orden = (c: string) => (forma.colores.includes(c) ? forma.colores.indexOf(c) : forma.colores.length);
  faltan.sort((a, b) => orden(a) - orden(b));
  return { forma, faltan, usa, necesita: forma.colores.length, libres };
}

/**
 * Near misses are shown when 3 or more colours are loaded (an AMS or ACE
 * machine, where one spool can be swapped) and only for formas of 2 or more
 * colours: for a one-colour product, missing its colour is missing everything.
 */
export function esCasi(e: Evaluacion, cargados: number): boolean {
  return e.faltan.length === 1 && e.necesita >= 2 && cargados >= 3;
}

export type Resultado = { producto: Producto; formas: Evaluacion[] };

const ORDEN_ESTADO: Record<string, number> = { Listo: 0, 'Por validar': 1, Prototipo: 2 };

function porRelevancia(a: Resultado, b: Resultado): number {
  return (
    (ORDEN_ESTADO[a.producto.estado] ?? 9) - (ORDEN_ESTADO[b.producto.estado] ?? 9) ||
    Math.max(...b.formas.map((f) => f.necesita)) - Math.max(...a.formas.map((f) => f.necesita)) ||
    a.producto.nombre.localeCompare(b.producto.nombre)
  );
}

/** Laser, fiber and thermoforming products take no filament; anything else may. */
export function llevaFilamento(p: Pick<Producto, 'tecnica'>): boolean {
  const tecnicas = p.tecnica
    .split(',')
    .map((t) => palabras(t.replace(/\(.*?\)/g, ' ')).join(' '))
    .filter(Boolean);
  return !tecnicas.length || !tecnicas.every((t) => /^(laser|fibra|termoformado)\b/.test(t));
}

export type Busqueda = {
  cargados: string[];
  sePuede: Resultado[];
  /** Products one colour short (multicolour, with 3+ colours loaded). */
  faltaUno: Resultado[];
  /** Products that take filament and have no colours yet: the search cannot see them. */
  sinColores: Producto[];
};

/** Every product that prints with these colours, and the ones a single colour short. */
export function buscarPorColores(cargados: string[], productos: Producto[] = listarProductos()): Busqueda {
  const lista = cargados.map((c) => c.trim()).filter(Boolean);
  const formas = todasLasFormas();
  const sePuede: Resultado[] = [];
  const faltaUno: Resultado[] = [];
  const sinColores: Producto[] = [];

  for (const p of productos) {
    const propias = p.slug ? formas.get(p.slug) ?? [] : [];
    if (!propias.length) {
      if (p.slug && llevaFilamento(p)) sinColores.push(p);
      continue;
    }
    if (!lista.length) continue;
    const evaluadas = propias.map((f) => evaluarForma(f, lista));
    const listas = evaluadas.filter((e) => !e.faltan.length);
    if (listas.length) {
      sePuede.push({ producto: p, formas: listas });
      continue;
    }
    const casi = evaluadas.filter((e) => esCasi(e, lista.length));
    if (casi.length) faltaUno.push({ producto: p, formas: casi });
  }

  return {
    cargados: lista,
    sePuede: sePuede.sort(porRelevancia),
    faltaUno: faltaUno.sort(porRelevancia),
    sinColores
  };
}

/** Every colour written in some product's formas, for the colour picker. */
export function coloresEnUso(): string[] {
  const out: string[] = [];
  for (const formas of todasLasFormas().values()) {
    for (const f of formas) for (const c of f.colores) if (!esCualquiera(c) && !out.some((o) => mismoNombre(o, c))) out.push(c);
  }
  return out;
}

/** The colours loaded in a machine's slots right now, empty slots left out. */
export function coloresDeMaquina(m: Pick<Maquina, 'id' | 'ranuras'>): string[] {
  return consumiblesDe(m)
    .map((c) => c.color?.trim() ?? '')
    .filter(Boolean);
}

/** 3D printers, the ones with something loaded first, for picking where to print. */
export function impresoras(): (Maquina & { colores: string[] })[] {
  return listarMaquinas()
    .filter((m) => m.tipo === 'Impresora 3D' && m.estado !== 'Fuera de servicio')
    .map((m) => ({ ...m, colores: coloresDeMaquina(m) }))
    .sort((a, b) => Number(b.colores.length > 0) - Number(a.colores.length > 0) || a.orden - b.orden);
}
