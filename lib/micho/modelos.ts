import { getDb } from '@/lib/db/client';
import type { Archivo } from '@/lib/micho/catalogo';

/**
 * A product's design files, grouped by what they are for (models, machine
 * files, vectors) and marked with what each one is: the one that gets made,
 * the original it came from, a test. The mark is keyed by the file's path
 * inside the product folder, so it survives the folder moving between states.
 */

export const GRUPOS_ARCHIVO = ['Modelos 3D', 'Para la máquina', 'Vectores', 'Otros'] as const;
export type GrupoArchivo = (typeof GRUPOS_ARCHIVO)[number];

const GRUPO_POR_EXT: Record<string, GrupoArchivo> = {
  '.stl': 'Modelos 3D',
  '.obj': 'Modelos 3D',
  '.3mf': 'Modelos 3D',
  '.step': 'Modelos 3D',
  '.stp': 'Modelos 3D',
  '.f3d': 'Modelos 3D',
  '.blend': 'Modelos 3D',
  '.gcode': 'Para la máquina',
  '.bgcode': 'Para la máquina',
  '.gc': 'Para la máquina',
  '.nc': 'Para la máquina',
  '.lbrn2': 'Para la máquina',
  '.lbrn': 'Para la máquina',
  '.orzx': 'Para la máquina',
  '.svg': 'Vectores',
  '.dxf': 'Vectores',
  '.ai': 'Vectores',
  '.eps': 'Vectores'
};

export function grupoDe(ext: string): GrupoArchivo {
  return GRUPO_POR_EXT[ext.toLowerCase()] ?? 'Otros';
}

/** What the browser can draw in 3D. */
export function seVeEn3D(ext: string): boolean {
  return ['.stl', '.obj'].includes(ext.toLowerCase());
}

export const ROLES = ['Se fabrica', 'Original', 'Prueba', 'Referencia'] as const;
export type Rol = (typeof ROLES)[number];

export function esRol(r: string | null | undefined): r is Rol {
  return (ROLES as readonly string[]).includes(r ?? '');
}

export type Marca = {
  rol: Rol | null;
  nota: string | null;
  /** Which piece of the product it is ("Cactus", "Tapón"); null: named after the file. */
  pieza: string | null;
  /** How many of it one product takes; null: one. */
  cantidad: number | null;
  material: string | null;
  color: string | null;
};

const SIN_MARCA: Marca = { rol: null, nota: null, pieza: null, cantidad: null, material: null, color: null };

/** "Modelos/Gato.stl": a file's path inside its product folder. */
export function claveArchivo(a: Pick<Archivo, 'subcarpeta' | 'nombre'>): string {
  return a.subcarpeta ? `${a.subcarpeta}/${a.nombre}` : a.nombre;
}

export function marcasDe(slug: string): Map<string, Marca> {
  const filas = getDb()
    .prepare(`SELECT archivo, rol, nota, pieza, cantidad, material, color FROM micho_producto_archivos WHERE slug = ?`)
    .all(slug) as (Omit<Marca, 'rol'> & { archivo: string; rol: string | null })[];
  return new Map(filas.map(({ archivo, ...f }) => [archivo, { ...f, rol: esRol(f.rol) ? f.rol : null }]));
}

/** A row with nothing left in it goes away, so "unmarked" never lingers as an empty mark. */
function limpiarVacia(slug: string, archivo: string): void {
  getDb()
    .prepare(
      `DELETE FROM micho_producto_archivos WHERE slug = ? AND archivo = ? AND rol IS NULL AND nota IS NULL
         AND pieza IS NULL AND cantidad IS NULL AND material IS NULL AND color IS NULL`
    )
    .run(slug, archivo);
}

/** Marks a file with its role and note; the rest of its sheet stays as it was. */
export function marcarArchivo(slug: string, archivo: string, marca: { rol: string | null; nota: string | null }): void {
  const rol = esRol(marca.rol) ? marca.rol : null;
  const nota = marca.nota?.trim() || null;
  getDb()
    .prepare(
      `INSERT INTO micho_producto_archivos (slug, archivo, rol, nota) VALUES (?, ?, ?, ?)
       ON CONFLICT(slug, archivo) DO UPDATE SET rol = excluded.rol, nota = excluded.nota, updated_at = CURRENT_TIMESTAMP`
    )
    .run(slug, archivo, rol, nota);
  limpiarVacia(slug, archivo);
}

/**
 * A model's whole sheet: role, piece, how many, material, colour and note.
 * What is left out of `datos` keeps what it had; null clears it.
 */
export function guardarFichaModelo(
  slug: string,
  archivo: string,
  datos: Partial<Omit<Marca, 'rol'>> & { rol?: string | null }
): Marca {
  const actual = marcasDe(slug).get(archivo) ?? SIN_MARCA;
  const limpio = (v: string | null | undefined, antes: string | null) =>
    v === undefined ? antes : (v?.trim() || null);
  const cantidad =
    datos.cantidad === undefined
      ? actual.cantidad
      : datos.cantidad !== null && Number.isInteger(datos.cantidad) && datos.cantidad > 0
        ? datos.cantidad
        : null;
  const nueva: Marca = {
    rol: datos.rol === undefined ? actual.rol : esRol(datos.rol) ? datos.rol : null,
    nota: limpio(datos.nota, actual.nota),
    pieza: limpio(datos.pieza, actual.pieza),
    cantidad: cantidad === 1 ? null : cantidad,
    material: limpio(datos.material, actual.material),
    color: limpio(datos.color, actual.color)
  };
  getDb()
    .prepare(
      `INSERT INTO micho_producto_archivos (slug, archivo, rol, nota, pieza, cantidad, material, color)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(slug, archivo) DO UPDATE SET rol = excluded.rol, nota = excluded.nota, pieza = excluded.pieza,
         cantidad = excluded.cantidad, material = excluded.material, color = excluded.color,
         updated_at = CURRENT_TIMESTAMP`
    )
    .run(slug, archivo, nueva.rol, nueva.nota, nueva.pieza, nueva.cantidad, nueva.material, nueva.color);
  limpiarVacia(slug, archivo);
  return nueva;
}

/** "Cactus (verde).stl" → "Cactus (verde)": what a model is called before it has a piece name. */
export function nombrePieza(a: Pick<Archivo, 'nombre' | 'ext'>, marca?: Pick<Marca, 'pieza'> | null): string {
  return marca?.pieza || a.nombre.slice(0, a.nombre.length - a.ext.length);
}

/** The 3mf ready for production: the final one, kept in the product's Produccion/ folder. */
export function esDeProduccion(a: Pick<Archivo, 'subcarpeta' | 'ext'>): boolean {
  return a.ext.toLowerCase() === '.3mf' && /^producci[oó]n$/i.test(a.subcarpeta.split('/')[0]);
}

export type ArchivoMarcado = Archivo & { clave: string; grupo: GrupoArchivo; produccion: boolean } & Marca;

/**
 * Files by group in the fixed order; inside each, the 3mf ready for
 * production first, then what gets made, then the rest by folder and name.
 */
export function agrupar(archivos: Archivo[], marcas: Map<string, Marca>): [GrupoArchivo, ArchivoMarcado[]][] {
  const orden = (r: Rol | null) => (r ? ROLES.indexOf(r) : ROLES.length);
  const marcados = archivos.map((a): ArchivoMarcado => {
    const clave = claveArchivo(a);
    return {
      ...a,
      clave,
      grupo: grupoDe(a.ext),
      produccion: esDeProduccion(a),
      ...(marcas.get(clave) ?? SIN_MARCA)
    };
  });
  return GRUPOS_ARCHIVO.map((g) => [
    g,
    marcados
      .filter((a) => a.grupo === g)
      .sort(
        (a, b) =>
          Number(b.produccion) - Number(a.produccion) || orden(a.rol) - orden(b.rol) || a.clave.localeCompare(b.clave)
      )
  ] as [GrupoArchivo, ArchivoMarcado[]]).filter(([, lista]) => lista.length);
}
