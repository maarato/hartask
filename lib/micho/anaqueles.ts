import { getDb } from '@/lib/db/client';
import { colorCss, NOMBRES_COLOR } from '@/lib/micho/colores';
import { listarInsumos, nombreInsumo } from '@/lib/micho/costos';

/**
 * The workshop's filament shelves: the spools already open and in use, kept
 * apart from the stock of new ones. Each one is just a colour, a material and
 * a rough share of what it has left — nobody weighs a spool to put it on a
 * shelf. When one runs out or goes into a machine, it is taken off (its row is
 * deleted).
 */

export type Anaquel = {
  id: number;
  nombre: string;
  nota: string | null;
  orden: number;
};

export type FilamentoAbierto = {
  id: number;
  anaquel_id: number;
  anaquel: string;
  color: string;
  material: string;
  /** Rough share left, 0 to 100. */
  porcentaje: number;
  nota: string | null;
  created_at: string;
  updated_at: string;
};

/** How the shelves can be sorted: by colour (like a palette), by material, or what has least left first. */
export const ORDENES_ANAQUEL = ['color', 'material', 'queda'] as const;
export type OrdenAnaquel = (typeof ORDENES_ANAQUEL)[number];

export const NOMBRE_ORDEN: Record<OrdenAnaquel, string> = {
  color: 'Color',
  material: 'Material',
  queda: 'Lo que queda'
};

/** The shares offered when adding or updating one: it is an estimate by eye. */
export const PORCENTAJES = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10, 5] as const;

/** At or under this, a spool is shown as running low (about 100 g of a 1 kg spool). */
export const POCO_PORCENTAJE = 10;

/** Materials offered in the material input, so they are spelled the same way every time. */
const MATERIALES_BASE = ['PLA', 'PLA+', 'PLA Silk', 'PLA Mate', 'PLA Mármol', 'PETG', 'TPU', 'ABS', 'ASA'];

/** Something that cannot be done as asked; the message says why, in Spanish. */
export class ErrorAnaquel extends Error {}

export function esOrdenAnaquel(valor: unknown): valor is OrdenAnaquel {
  return typeof valor === 'string' && (ORDENES_ANAQUEL as readonly string[]).includes(valor);
}

export function esPocoPorcentaje(p: number): boolean {
  return p <= POCO_PORCENTAJE;
}

function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function limpio(s: string | null | undefined): string | null {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length ? t : null;
}

/** A name written as one of the known ones ("rojo" → "Rojo", "pla" → "PLA"); otherwise as typed, first letter up. */
function comoConocido(texto: string, conocidos: readonly string[]): string {
  const n = normalizar(texto);
  const igual = conocidos.find((c) => normalizar(c) === n);
  if (igual) return igual;
  return texto.charAt(0).toLocaleUpperCase('es-MX') + texto.slice(1);
}

function porcentajeValido(p: unknown): number {
  const n = typeof p === 'string' ? Number(p.replace('%', '').trim()) : Number(p);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new ErrorAnaquel('Lo que queda va de 0 a 100 %');
  }
  return Math.round(n);
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

function hsl(hex: string): { h: number; s: number; l: number } {
  let h6 = hex.replace('#', '');
  if (h6.length === 3) h6 = h6.replace(/./g, (c) => c + c);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h6.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h =
    max === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60 : max === g ? ((b - r) / d + 2) * 60 : ((r - g) / d + 4) * 60;
  return { h, s, l };
}

/**
 * Where a colour goes in a palette: greys from black to white first, then
 * clear, then the rest around the colour wheel starting at red (wine and pink
 * stay next to red), and names with no known shade last.
 */
export function claveColor(nombre: string): [number, number] {
  const css = colorCss(nombre);
  if (!css) return [3, 0];
  if (css === 'transparent') return [1, 0];
  const { h, s, l } = hsl(css);
  if (s < 0.18 || l < 0.1 || l > 0.94) return [0, l];
  return [2, (h + 15) % 360];
}

const comparaTexto = (a: string, b: string) => a.localeCompare(b, 'es', { sensitivity: 'base' });

function comparaColor(a: FilamentoAbierto, b: FilamentoAbierto): number {
  const [ga, va] = claveColor(a.color);
  const [gb, vb] = claveColor(b.color);
  return ga - gb || va - vb || comparaTexto(a.color, b.color);
}

export function ordenarFilamentos(lista: FilamentoAbierto[], orden: OrdenAnaquel): FilamentoAbierto[] {
  const porMaterial = (a: FilamentoAbierto, b: FilamentoAbierto) => comparaTexto(a.material, b.material);
  const masLleno = (a: FilamentoAbierto, b: FilamentoAbierto) => b.porcentaje - a.porcentaje;
  const cmp = {
    color: (a: FilamentoAbierto, b: FilamentoAbierto) => comparaColor(a, b) || porMaterial(a, b) || masLleno(a, b),
    material: (a: FilamentoAbierto, b: FilamentoAbierto) => porMaterial(a, b) || comparaColor(a, b) || masLleno(a, b),
    queda: (a: FilamentoAbierto, b: FilamentoAbierto) => a.porcentaje - b.porcentaje || comparaColor(a, b) || porMaterial(a, b)
  }[orden];
  return [...lista].sort((a, b) => cmp(a, b) || a.id - b.id);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export function listarAnaqueles(): Anaquel[] {
  return getDb().prepare(`SELECT * FROM micho_anaqueles ORDER BY orden, id`).all() as Anaquel[];
}

export function obtenerAnaquel(id: number): Anaquel | null {
  return (getDb().prepare(`SELECT * FROM micho_anaqueles WHERE id = ?`).get(id) as Anaquel | undefined) ?? null;
}

/**
 * The shelf a request means: its id, its name ("Anaquel 2"), or just its
 * number ("2"). Otherwise the error says which shelves there are.
 */
export function buscarAnaquel(valor: unknown): Anaquel {
  const todos = listarAnaqueles();
  const lista = () => todos.map((a) => `"${a.nombre}" (${a.id})`).join(', ');
  if (valor === undefined || valor === null || valor === '') {
    if (todos.length === 1) return todos[0];
    throw new ErrorAnaquel(`¿En qué anaquel? Son: ${lista()}`);
  }
  if (typeof valor === 'number') {
    const a = todos.find((x) => x.id === valor);
    if (a) return a;
    throw new ErrorAnaquel(`No hay anaquel ${valor}. Son: ${lista()}`);
  }
  const t = normalizar(String(valor));
  const a =
    todos.find((x) => normalizar(x.nombre) === t) ??
    todos.find((x) => normalizar(x.nombre) === `anaquel ${t}`) ??
    (/^\d+$/.test(t) ? todos.find((x) => x.id === Number(t)) : undefined);
  if (a) return a;
  throw new ErrorAnaquel(`No hay anaquel "${valor}". Son: ${lista()}`);
}

const SELECT_FILAMENTOS = `
  SELECT f.*, a.nombre AS anaquel
    FROM micho_anaquel_filamentos f
    JOIN micho_anaqueles a ON a.id = f.anaquel_id`;

export function obtenerFilamento(id: number): FilamentoAbierto | null {
  return (getDb().prepare(`${SELECT_FILAMENTOS} WHERE f.id = ?`).get(id) as FilamentoAbierto | undefined) ?? null;
}

/** Every open filament on every shelf, in the order asked. */
export function filamentosAbiertos(orden: OrdenAnaquel = 'color'): FilamentoAbierto[] {
  return ordenarFilamentos(getDb().prepare(SELECT_FILAMENTOS).all() as FilamentoAbierto[], orden);
}

/** Each shelf, in its order, with its filaments sorted as asked; empty shelves included. */
export function anaquelesConFilamentos(orden: OrdenAnaquel = 'color'): (Anaquel & { filamentos: FilamentoAbierto[] })[] {
  const todos = filamentosAbiertos(orden);
  return listarAnaqueles().map((a) => ({ ...a, filamentos: todos.filter((f) => f.anaquel_id === a.id) }));
}

/** Materials to suggest: the common ones, the filaments in /insumos, and whatever is already on a shelf. */
export function materialesSugeridos(): string[] {
  const deInsumos = listarInsumos()
    .filter((i) => i.tipo === 'Material' && i.unidad === 'g')
    .map(nombreInsumo);
  const usados = (getDb().prepare(`SELECT DISTINCT material FROM micho_anaquel_filamentos`).all() as { material: string }[]).map(
    (r) => r.material
  );
  const vistos = new Set<string>();
  return [...MATERIALES_BASE, ...deInsumos, ...usados].filter((m) => {
    const n = normalizar(m);
    if (vistos.has(n)) return false;
    vistos.add(n);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

export type DatosFilamento = {
  anaquelId: number;
  color: string;
  material: string;
  porcentaje: number | string;
  nota?: string | null;
};

function colorValido(color: string | null | undefined): string {
  const c = limpio(color);
  if (!c) throw new ErrorAnaquel('Falta el color');
  return comoConocido(c, NOMBRES_COLOR);
}

function materialValido(material: string | null | undefined): string {
  const m = limpio(material);
  if (!m) throw new ErrorAnaquel('Falta el material (PLA, PETG…)');
  return comoConocido(m, materialesSugeridos());
}

function anaquelExiste(id: number): number {
  if (!obtenerAnaquel(id)) throw new ErrorAnaquel(`No hay anaquel ${id}`);
  return id;
}

export function agregarFilamento(d: DatosFilamento): FilamentoAbierto {
  const info = getDb()
    .prepare(
      `INSERT INTO micho_anaquel_filamentos (anaquel_id, color, material, porcentaje, nota) VALUES (?, ?, ?, ?, ?)`
    )
    .run(anaquelExiste(d.anaquelId), colorValido(d.color), materialValido(d.material), porcentajeValido(d.porcentaje), limpio(d.nota));
  return obtenerFilamento(Number(info.lastInsertRowid))!;
}

/** Changes only what is given: the share left, colour, material, shelf or note (null clears the note). */
export function cambiarFilamento(
  id: number,
  d: Partial<Omit<DatosFilamento, 'porcentaje'>> & { porcentaje?: number | string }
): FilamentoAbierto {
  const actual = obtenerFilamento(id);
  if (!actual) throw new ErrorAnaquel(`No hay filamento ${id} en los anaqueles`);
  getDb()
    .prepare(
      `UPDATE micho_anaquel_filamentos
          SET anaquel_id = ?, color = ?, material = ?, porcentaje = ?, nota = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`
    )
    .run(
      d.anaquelId !== undefined ? anaquelExiste(d.anaquelId) : actual.anaquel_id,
      d.color !== undefined ? colorValido(d.color) : actual.color,
      d.material !== undefined ? materialValido(d.material) : actual.material,
      d.porcentaje !== undefined ? porcentajeValido(d.porcentaje) : actual.porcentaje,
      d.nota !== undefined ? limpio(d.nota) : actual.nota,
      id
    );
  return obtenerFilamento(id)!;
}

/** Off the shelf: it ran out or went into a machine. Returns what it was, for the message. */
export function quitarFilamento(id: number): FilamentoAbierto {
  const actual = obtenerFilamento(id);
  if (!actual) throw new ErrorAnaquel(`No hay filamento ${id} en los anaqueles`);
  getDb().prepare(`DELETE FROM micho_anaquel_filamentos WHERE id = ?`).run(id);
  return actual;
}

export function crearAnaquel(nombre: string, nota?: string | null): Anaquel {
  const n = limpio(nombre);
  if (!n) throw new ErrorAnaquel('Falta el nombre del anaquel');
  if (listarAnaqueles().some((a) => normalizar(a.nombre) === normalizar(n))) {
    throw new ErrorAnaquel(`Ya hay un anaquel "${n}"`);
  }
  const db = getDb();
  const { siguiente } = db.prepare(`SELECT COALESCE(MAX(orden), 0) + 1 AS siguiente FROM micho_anaqueles`).get() as {
    siguiente: number;
  };
  const info = db
    .prepare(`INSERT INTO micho_anaqueles (nombre, nota, orden) VALUES (?, ?, ?)`)
    .run(n, limpio(nota), siguiente);
  return obtenerAnaquel(Number(info.lastInsertRowid))!;
}

/** Renames a shelf or changes its note ("Falta ponerlo"); null clears the note. */
export function actualizarAnaquel(id: number, d: { nombre?: string | null; nota?: string | null }): Anaquel {
  const actual = obtenerAnaquel(id);
  if (!actual) throw new ErrorAnaquel(`No hay anaquel ${id}`);
  let nombre = actual.nombre;
  if (d.nombre !== undefined) {
    const n = limpio(d.nombre);
    if (!n) throw new ErrorAnaquel('Falta el nombre del anaquel');
    if (listarAnaqueles().some((a) => a.id !== id && normalizar(a.nombre) === normalizar(n))) {
      throw new ErrorAnaquel(`Ya hay un anaquel "${n}"`);
    }
    nombre = n;
  }
  getDb()
    .prepare(`UPDATE micho_anaqueles SET nombre = ?, nota = ? WHERE id = ?`)
    .run(nombre, d.nota !== undefined ? limpio(d.nota) : actual.nota, id);
  return obtenerAnaquel(id)!;
}
