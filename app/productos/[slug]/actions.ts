'use server';

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { addNote, createTask, setTaskStatus, updateTask } from '@/lib/hartask/repositories/tasks';
import { isTaskStatus } from '@/lib/hartask/types';
import { detalleProducto, listarProductos, rutaDeProducto } from '@/lib/micho/catalogo';
import { agregarLinea, borrarLinea } from '@/lib/micho/costos';
import { asegurarFicha, CATEGORIA } from '@/lib/micho/fichas';
import { actualizarForma, agregarForma, borrarForma } from '@/lib/micho/filamentos';
import { fijarHolguraCaja, guardarMedidasEscritas, usarCaja } from '@/lib/micho/medidas';
import { claveArchivo, guardarFichaModelo, marcarArchivo } from '@/lib/micho/modelos';
import {
  borrarImpresion,
  CAMPOS_IMPRESION,
  guardarImpresion,
  leerMinutos,
  parametrosDe3mf,
  type DatosImpresion
} from '@/lib/micho/impresion';
import { fijarEnvio, fijarPrecio, guardarPaquete } from '@/lib/micho/precios';
import { esPublicacion, marcarPublicacion } from '@/lib/micho/publicaciones';
import { ponerPieza, quitarPieza } from '@/lib/micho/sets';

function text(formData: FormData, field: string): string | null {
  const value = formData.get(field);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

/**
 * The slug comes from the form, so it is checked against the catalogue: a
 * ficha can only be created for a product that exists in PRODUCTOS.md.
 */
function ficha(formData: FormData) {
  const slug = text(formData, 'slug');
  const producto = slug ? listarProductos().find((p) => p.slug === slug) : undefined;
  if (!slug || !producto) throw new Error(`Producto desconocido: ${slug}`);
  return asegurarFicha(slug, producto.nombre);
}

function refrescar(): void {
  revalidatePath('/productos');
  revalidatePath('/productos/[slug]', 'page');
  revalidatePath('/micho');
  revalidatePath('/tasks');
}

/** Info in Markdown; an emptied textarea clears it. */
export async function guardarInfoAction(formData: FormData): Promise<void> {
  const tarea = ficha(formData);
  updateTask(tarea.id, { description: text(formData, 'info') });
  refrescar();
}

/** "Cómo va": the ficha's own status and what comes next. */
export async function guardarAvanceAction(formData: FormData): Promise<void> {
  const tarea = ficha(formData);
  const status = text(formData, 'status');
  updateTask(tarea.id, {
    nextAction: text(formData, 'next_action'),
    ...(isTaskStatus(status) ? { status } : {})
  });
  refrescar();
}

export async function agregarTareaAction(formData: FormData): Promise<void> {
  const title = text(formData, 'title');
  if (!title) return;
  const tarea = ficha(formData);
  const prioridad = Number(text(formData, 'priority'));
  createTask({
    title,
    parentId: tarea.id,
    category: CATEGORIA,
    priority: [1, 2, 3].includes(prioridad) ? prioridad : 2
  });
  refrescar();
}

export async function cambiarEstadoTareaAction(formData: FormData): Promise<void> {
  const publicId = text(formData, 'public_id');
  const status = text(formData, 'status');
  if (!publicId || !isTaskStatus(status)) return;
  setTaskStatus(publicId, status);
  refrescar();
}

/** A finding is a dated note on the ficha: appended, never edited. */
export async function agregarHallazgoAction(formData: FormData): Promise<void> {
  const body = text(formData, 'body');
  if (!body) return;
  const tarea = ficha(formData);
  addNote(tarea.id, body, 'human');
  refrescar();
}

function numero(formData: FormData, field: string): number | null {
  const raw = text(formData, field)?.replace(',', '.');
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** A product's supply line. The product must exist; its ficha is not needed for costs. */
export async function agregarInsumoProductoAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  const insumoId = numero(formData, 'insumo_id');
  const cant = numero(formData, 'cantidad');
  if (!slug || !listarProductos().some((p) => p.slug === slug)) return;
  if (!insumoId || !cant || cant <= 0) return;
  agregarLinea(slug, {
    insumoId,
    cantidad: cant,
    color: text(formData, 'color'),
    nota: text(formData, 'nota'),
    variante: text(formData, 'variante')
  });
  refrescar();
}

export async function quitarInsumoProductoAction(formData: FormData): Promise<void> {
  const id = numero(formData, 'id');
  if (!id) return;
  borrarLinea(id);
  refrescar();
}

/** The price a product, or one of its variants, sells for on a channel; a blank field removes it. */
export async function fijarPrecioAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  const canalId = numero(formData, 'canal_id');
  if (!slug || !canalId || !listarProductos().some((p) => p.slug === slug)) return;
  const precio = numero(formData, 'precio');
  fijarPrecio(slug, canalId, precio !== null && precio > 0 ? precio : null, text(formData, 'variante'));
  // Blank: the channel's usual shipping applies. 0 is a real answer (the buyer pays).
  const envio = numero(formData, 'envio');
  fijarEnvio(slug, canalId, envio !== null && envio >= 0 ? envio : null);
  refrescar();
  revalidatePath('/calculadora');
}

/** The packed product's weight and size, to look its shipping up on each channel. */
export async function guardarPaqueteAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  if (!slug || !listarProductos().some((p) => p.slug === slug)) return;
  const peso = numero(formData, 'peso_g');
  guardarPaquete(slug, { peso_g: peso !== null && peso > 0 ? peso : null, medidas: text(formData, 'medidas') });
  refrescar();
}

/**
 * The product's own size and weight, unpacked; a blank size goes back to its
 * name or its models, a blank weight to none (a set: its pieces').
 */
export async function guardarMedidasProductoAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  if (!slug || !listarProductos().some((p) => p.slug === slug)) return;
  guardarMedidasEscritas(slug, text(formData, 'medidas'));
  if (formData.has('peso_producto_g')) {
    const peso = numero(formData, 'peso_producto_g');
    guardarPaquete(slug, { peso_producto_g: peso !== null && peso > 0 ? peso : null });
  }
  refrescar();
}

/** The box goes into what the product takes, and its size becomes the package's. */
export async function usarCajaAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  const insumoId = numero(formData, 'insumo_id');
  if (!slug || !insumoId || !listarProductos().some((p) => p.slug === slug)) return;
  usarCaja(slug, insumoId);
  refrescar();
  revalidatePath('/calculadora');
}

/** Room on every side of a product inside its box, the same for every product. */
export async function fijarHolguraAction(formData: FormData): Promise<void> {
  const cm = numero(formData, 'holgura');
  if (cm === null || cm < 0 || cm > 20) return;
  fijarHolguraCaja(cm);
  refrescar();
}

/** What a file of the product is; only files that are in its folder can be marked. */
export async function marcarArchivoAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  const archivo = text(formData, 'archivo');
  const p = slug ? detalleProducto(slug) : null;
  if (!slug || !archivo || !p?.archivos.some((a) => claveArchivo(a) === archivo)) return;
  marcarArchivo(slug, archivo, { rol: text(formData, 'rol'), nota: text(formData, 'nota') });
  refrescar();
}

/**
 * One way of printing the product: its colours (the `color` fields, in order),
 * the 3mf it comes from and a note. With `id` it changes that one, and with
 * `quitar` it removes it; without, it adds one (also "Usar estos colores" of a
 * 3mf's suggestion).
 */
export async function guardarColoresAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  const p = slug ? detalleProducto(slug) : null;
  if (!slug || !p) return;
  const colores = formData.getAll('color').map((v) => (typeof v === 'string' ? v : ''));
  const pedido = text(formData, 'archivo');
  const archivo = pedido && p.archivos.some((a) => claveArchivo(a) === pedido) ? pedido : null;
  const nota = text(formData, 'nota');
  const id = Number(text(formData, 'id'));
  if (id && text(formData, 'quitar') === '1') borrarForma(slug, id);
  else if (id) actualizarForma(slug, id, { colores, archivo, nota });
  else agregarForma(slug, { colores, archivo, nota });
  refrescar();
  revalidatePath('/colores');
}

/** Checks or unchecks one place the product is published in (ML, Tienda, Cults3D). */
export async function marcarPublicacionAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  const clave = text(formData, 'clave');
  if (!slug || !listarProductos().some((p) => p.slug === slug) || !esPublicacion(clave)) return;
  marcarPublicacion(slug, clave, text(formData, 'publicado') === '1');
  refrescar();
}

/**
 * Opens the product's folder in the Explorer of the PC that runs Hartask (also
 * when the button is pressed from the phone). The path comes from the
 * catalogue, never from the request, so nothing else on the disk can be opened.
 */
export async function abrirCarpetaAction(slug: string): Promise<boolean> {
  const p = detalleProducto(slug);
  const abs = p?.carpeta ? rutaDeProducto(p.carpeta) : null;
  if (process.platform !== 'win32' || !abs || !existsSync(abs)) return false;
  spawn('explorer.exe', [abs], { detached: true, stdio: 'ignore' }).unref();
  return true;
}

/**
 * A product this one is made of (a set, a pair). Both must be in the catalogue;
 * one that would make a product its own piece is refused, with the reason on the page.
 */
export async function ponerPiezaAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  const pieza = text(formData, 'pieza');
  const productos = listarProductos();
  if (!slug || !pieza || !productos.some((p) => p.slug === slug) || !productos.some((p) => p.slug === pieza)) return;
  let aviso: string | null = null;
  try {
    ponerPieza(slug, { slug: pieza, cantidad: numero(formData, 'cantidad'), variante: text(formData, 'variante') });
  } catch (e) {
    aviso = e instanceof Error ? e.message : String(e);
  }
  refrescar();
  revalidatePath('/calculadora');
  if (aviso) redirect(`/productos/${slug}?aviso=${encodeURIComponent(aviso)}#costo`);
}

export async function quitarPiezaAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  const pieza = text(formData, 'pieza');
  if (!slug || !pieza) return;
  quitarPieza(slug, pieza);
  refrescar();
  revalidatePath('/calculadora');
}

/** The model the form names, checked against the product's folder: only its own files get a sheet. */
function modeloDelForm(formData: FormData): { slug: string; archivo: string } | null {
  const slug = text(formData, 'slug');
  const archivo = text(formData, 'archivo');
  const p = slug ? detalleProducto(slug) : null;
  if (!slug || !archivo || !p?.archivos.some((a) => claveArchivo(a) === archivo)) return null;
  return { slug, archivo };
}

/** A model's sheet: which piece it is, how many, what it is, material, colour and notes. */
export async function guardarFichaModeloAction(formData: FormData): Promise<void> {
  const m = modeloDelForm(formData);
  if (!m) return;
  const n = Number(text(formData, 'cantidad'));
  guardarFichaModelo(m.slug, m.archivo, {
    rol: text(formData, 'rol'),
    pieza: text(formData, 'pieza'),
    cantidad: Number.isInteger(n) && n > 0 ? n : null,
    material: text(formData, 'material'),
    color: text(formData, 'color'),
    nota: text(formData, 'nota')
  });
  refrescar();
}

/**
 * How a model prints on a kind of machine. Every field of the form is sent, so
 * a blank one clears it; the time is read as a person writes it ("1:30",
 * "2 h", "45 min").
 */
const NUMEROS: readonly string[] = ['capa', 'paredes', 'relleno', 'boquilla', 'cama', 'metros', 'gramos'];

export async function guardarImpresionAction(formData: FormData): Promise<void> {
  const m = modeloDelForm(formData);
  const maquina = text(formData, 'maquina');
  if (!m || !maquina) return;
  const datos: DatosImpresion & { id?: number | null } = { maquina, id: Number(text(formData, 'impresion_id')) || null };
  for (const c of CAMPOS_IMPRESION) {
    if (c === 'minutos') continue;
    const v = text(formData, c);
    // "0.2 mm", "15 %", "220 °C": numbers may come with their unit; text fields keep every letter (PETG).
    (datos as Record<string, unknown>)[c] = v !== null && NUMEROS.includes(c) ? v.replace(/\s*(mm|%|°c|°|m|g)$/i, '') : v;
  }
  datos.minutos = leerMinutos(text(formData, 'tiempo'));
  try {
    guardarImpresion(m.slug, m.archivo, datos);
  } catch {
    // A number that is not one, or a machine the model already has: left as it was.
  }
  refrescar();
}

export async function borrarImpresionAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'impresion_id'));
  if (id && modeloDelForm(formData)) borrarImpresion(id);
  refrescar();
}

/** Saves what a 3mf project carries as its row for the machine it is set up for, with the 3mf as the file ready. */
export async function usarParametros3mfAction(formData: FormData): Promise<void> {
  const m = modeloDelForm(formData);
  const p = m ? parametrosDe3mf(detalleProducto(m.slug)!.archivos.find((a) => claveArchivo(a) === m.archivo)!.ruta) : null;
  const maquina = p?.maquina ?? p?.impresora;
  if (!m || !p || !maquina) return;
  guardarImpresion(m.slug, m.archivo, {
    maquina,
    perfil: p.perfil,
    material: p.material,
    capa: p.capa,
    paredes: p.paredes,
    relleno: p.relleno,
    patron: p.patron,
    soportes: p.soportes,
    adherencia: p.adherencia,
    boquilla: p.boquilla,
    cama: p.cama,
    placa: p.placa,
    ...(p.minutos != null ? { minutos: p.minutos } : {}),
    ...(p.metros != null ? { metros: p.metros } : {}),
    ...(p.gramos != null ? { gramos: p.gramos } : {}),
    archivo_listo: m.archivo
  });
  refrescar();
}
