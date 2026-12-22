'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { addNote, createTask, setTaskStatus, updateTask } from '@/lib/hartask/repositories/tasks';
import { isTaskStatus } from '@/lib/hartask/types';
import { listarProductos } from '@/lib/micho/catalogo';
import { aNumero, guardarCostoMaquina } from '@/lib/micho/calculadora';
import { asegurarFicha, FICHA_MAQUINA } from '@/lib/micho/fichas';
import {
  actualizarMaquina,
  borrarMaquina,
  borrarTrabajo,
  cambiarEstado,
  cargarConsumible,
  claveFicha,
  crearMaquina,
  encolar,
  esEstadoCola,
  esEstadoMaquina,
  guardarDetalles,
  listarMaquinas,
  moverTrabajo,
  obtenerMaquina,
  obtenerTrabajo,
  reordenar
} from '@/lib/micho/maquinas';
import {
  anotarQuedan,
  cargarCarrete,
  ErrorCarrete,
  fijarGramos,
  nuevoEnRanura,
  quitarDeRanura,
  registrarImpresion,
  terminarCarrete
} from '@/lib/micho/carretes';
import { VarianteFaltante } from '@/lib/micho/stock';
import { leerMinutos } from '@/lib/micho/impresion';
import {
  ajustarContador,
  anotarHoras,
  aplicarPlantilla,
  borrarHecho,
  borrarHoras,
  borrarMantenimiento,
  ErrorMantenimiento,
  guardarMantenimiento,
  horasTexto,
  marcarHecho,
  obtenerHoras,
  obtenerMantenimiento
} from '@/lib/micho/mantenimiento';
import {
  actualizarAnaquel,
  agregarFilamento,
  cambiarFilamento,
  crearAnaquel,
  ErrorAnaquel,
  esOrdenAnaquel,
  quitarFilamento
} from '@/lib/micho/anaqueles';

function text(formData: FormData, field: string): string | null {
  const value = formData.get(field);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

/** An empty field is null, not 0: "Material…" left unpicked must not point at supply 0. */
function entero(formData: FormData, field: string): number | null {
  const t = text(formData, field);
  if (t === null) return null;
  const n = Number(t);
  return Number.isInteger(n) ? n : null;
}

/** The machine named by the form's `slug`; throws on an unknown one rather than writing nowhere. */
function maquina(formData: FormData) {
  const m = obtenerMaquina(text(formData, 'slug') ?? '');
  if (!m) throw new Error('Máquina desconocida');
  return m;
}

function ficha(formData: FormData) {
  const m = maquina(formData);
  return asegurarFicha(claveFicha(m.slug), m.apodo ? `${m.apodo} (${m.nombre})` : m.nombre, null, FICHA_MAQUINA);
}

function refrescar(): void {
  revalidatePath('/maquinas');
  revalidatePath('/maquinas/[slug]', 'page');
  revalidatePath('/tasks');
  revalidatePath('/stock');
}

/** A cost field: blank or negative means not known yet. */
function costo(formData: FormData, field: string): number | null {
  const n = aNumero(text(formData, field));
  return n !== null && n >= 0 ? n : null;
}

/** Watts, purchase price, hours of life and spare parts per hour; the hour supply follows. */
export async function costoMaquinaAction(formData: FormData): Promise<void> {
  const m = maquina(formData);
  guardarCostoMaquina(m.id, {
    potencia_w: costo(formData, 'potencia_w'),
    precio_compra: costo(formData, 'precio_compra'),
    vida_horas: costo(formData, 'vida_horas') || null,
    refacciones_hora: costo(formData, 'refacciones_hora')
  });
  refrescar();
  revalidatePath('/calculadora');
  revalidatePath('/insumos');
}

export async function crearMaquinaAction(formData: FormData): Promise<void> {
  const nombre = text(formData, 'nombre');
  if (!nombre) return;
  const m = crearMaquina({
    nombre,
    apodo: text(formData, 'apodo'),
    tipo: text(formData, 'tipo'),
    ranuras: entero(formData, 'ranuras')
  });
  refrescar();
  redirect(`/maquinas/${m.slug}`);
}

export async function editarMaquinaAction(formData: FormData): Promise<void> {
  const m = maquina(formData);
  const nombre = text(formData, 'nombre');
  if (!nombre) return;
  actualizarMaquina(m.id, {
    nombre,
    apodo: text(formData, 'apodo'),
    tipo: text(formData, 'tipo'),
    ranuras: entero(formData, 'ranuras')
  });
  refrescar();
}

/** Needs the confirmation box ticked: there is no undo. */
export async function borrarMaquinaAction(formData: FormData): Promise<void> {
  const m = maquina(formData);
  if (formData.get('confirmar') !== 'on') return;
  borrarMaquina(m.id);
  refrescar();
  redirect('/maquinas');
}

export async function estadoMaquinaAction(formData: FormData): Promise<void> {
  const m = maquina(formData);
  const estado = text(formData, 'estado');
  if (!esEstadoMaquina(estado)) return;
  cambiarEstado(m.id, estado);
  // A fault is worth a dated line in the log, so it can be traced later.
  const nota = text(formData, 'nota');
  if (nota || estado === 'Falla') addNote(ficha(formData).id, `**${estado}**${nota ? `: ${nota}` : ''}`, 'human');
  refrescar();
}

/** The detail rows arrive as parallel `clave`/`valor` fields, in page order. */
export async function guardarDetallesAction(formData: FormData): Promise<void> {
  const m = maquina(formData);
  const claves = formData.getAll('clave').map(String);
  const valores = formData.getAll('valor').map(String);
  guardarDetalles(
    m.id,
    claves.map((clave, i) => ({ clave, valor: valores[i] ?? null }))
  );
  refrescar();
}

export async function consumibleAction(formData: FormData): Promise<void> {
  const m = maquina(formData);
  const ranura = entero(formData, 'ranura');
  if (!ranura || ranura < 1 || ranura > m.ranuras) return;
  const vaciar = formData.get('vaciar') === '1';
  cargarConsumible(m.id, ranura, {
    insumoId: vaciar ? null : entero(formData, 'insumo_id'),
    color: vaciar ? null : text(formData, 'color'),
    nota: vaciar ? null : text(formData, 'nota')
  });
  refrescar();
}

export async function encolarAction(formData: FormData): Promise<void> {
  const m = maquina(formData);
  const slug = text(formData, 'producto');
  const producto = slug ? listarProductos().find((p) => p.slug === slug) : undefined;
  const descripcion = text(formData, 'descripcion');
  if (!producto && !descripcion) return;
  encolar(m.id, { productoSlug: producto?.slug ?? null, descripcion, piezas: entero(formData, 'piezas') });
  refrescar();
}

/** Grams as typed ("120", "120.5", "120,5"); blank is null. */
function gramos(formData: FormData, field: string): number | null {
  const t = text(formData, field);
  if (t === null) return null;
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

/** Back to the machine's filament section, saying what could not be done. */
function avisoFilamento(slug: string, mensaje: string): never {
  redirect(`/maquinas/${slug}?aviso_filamento=${encodeURIComponent(mensaje)}#filamento`);
}

/**
 * Hours as typed: "7", "7.5" or "7,5" are hours; "7:30", "7 h 30" or "90 min"
 * go through the print-time reader. Blank is null, nonsense is NaN.
 */
function horasEscritas(formData: FormData, field: string): number | null {
  const t = text(formData, field);
  if (t === null) return null;
  if (/^\d+([.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  const min = leerMinutos(t);
  return min === null ? NaN : min / 60;
}

/** Back to the machine's hours and maintenance section, saying what could not be done. */
function avisoHoras(slug: string, mensaje: string): never {
  redirect(`/maquinas/${slug}?aviso_horas=${encodeURIComponent(mensaje)}#horas`);
}

/**
 * Moves a job. Finishing one takes the grams typed for each slot from its
 * spool (`gramos_<ranura>`), and a product job can also register the pieces
 * in stock (and take its materials), which is the point of tying the queue to
 * products.
 */
export async function trabajoAction(formData: FormData): Promise<void> {
  const id = entero(formData, 'id');
  const estado = text(formData, 'estado');
  if (!id) return;
  if (estado === 'borrar') {
    borrarTrabajo(id);
  } else if (estado === 'subir' || estado === 'bajar') {
    reordenar(id, estado === 'subir' ? -1 : 1);
  } else if (estado === 'Hecho') {
    const t = obtenerTrabajo(id);
    if (!t) return;
    const gastos = [...formData.keys()]
      .filter((k) => k.startsWith('gramos_'))
      .map((k) => ({ ranura: Number(k.slice(7)), gramos: gramos(formData, k) ?? 0 }))
      .filter((g) => g.gramos !== 0);
    const conStock = Boolean(t.producto_slug) && formData.get('a_stock') === '1';
    const h = horasEscritas(formData, 'horas');
    const m = listarMaquinas().find((x) => x.id === t.maquina_id);
    if (Number.isNaN(h) && m) avisoHoras(m.slug, 'No entendí las horas: escribe 7, 7.5 o 7:30');
    try {
      registrarImpresion(t.maquina_id, {
        gastos,
        trabajoId: t.id,
        aStock: conStock,
        variante: text(formData, 'variante')
      });
    } catch (e) {
      if (!(e instanceof ErrorCarrete) && !(e instanceof VarianteFaltante)) throw e;
      if (m) avisoFilamento(m.slug, e.message);
      throw e;
    }
    // The hours it took go to the machine's count, which is what maintenance is measured in.
    if (h !== null && h > 0) {
      anotarHoras(t.maquina_id, {
        horas: h,
        piezas: t.piezas,
        productoSlug: t.producto_slug,
        descripcion: t.descripcion,
        trabajoId: t.id
      });
    }
  } else if (esEstadoCola(estado)) {
    moverTrabajo(id, estado);
  }
  refrescar();
  revalidatePath('/productos/[slug]', 'page');
}

/**
 * A slot's spool, from the machine page: what a print spent, what is left,
 * loading a new one or one from the shelf, taking it out, or "se acabó".
 */
export async function filamentoAction(formData: FormData): Promise<void> {
  const m = maquina(formData);
  const ranura = entero(formData, 'ranura');
  if (!ranura || ranura < 1 || ranura > m.ranuras) return;
  const accion = text(formData, 'accion');
  try {
    if (accion === 'gasto') {
      const g = gramos(formData, 'gramos');
      if (g === null) return;
      // "Qué imprimió" is free text with the products as suggestions: one picked
      // from the list is booked as that product, anything else as a note.
      const que = text(formData, 'que');
      const producto = que
        ? listarProductos().find((p) => p.slug && p.nombre.toLowerCase() === que.toLowerCase())
        : undefined;
      registrarImpresion(m.id, {
        gastos: [{ ranura, gramos: g }],
        productoSlug: producto?.slug ?? null,
        descripcion: producto ? null : que,
        terminarTrabajo: false
      });
    } else if (accion === 'quedan') {
      const g = gramos(formData, 'gramos');
      if (g === null) return;
      anotarQuedan(m.id, ranura, g);
    } else if (accion === 'nuevo') {
      const g = gramos(formData, 'gramos');
      const insumoId = entero(formData, 'insumo_id');
      const color = text(formData, 'color');
      if (g === null) {
        // Without grams it is loaded as before, not counted: what was there goes to the shelf.
        if (!insumoId && !color) return;
        quitarDeRanura(m.id, ranura);
        cargarConsumible(m.id, ranura, { insumoId, color, nota: text(formData, 'nota') });
      } else {
        nuevoEnRanura(m.id, ranura, {
          insumoId,
          color,
          gramos: g,
          gramosInicial: gramos(formData, 'gramos_inicial'),
          nota: text(formData, 'nota')
        });
      }
    } else if (accion === 'repisa') {
      const carrete = entero(formData, 'carrete_id');
      if (!carrete) return;
      cargarCarrete(m.id, ranura, carrete);
    } else if (accion === 'quitar' || accion === 'se_acabo') {
      quitarDeRanura(m.id, ranura, accion === 'se_acabo');
    }
  } catch (e) {
    if (e instanceof ErrorCarrete) avisoFilamento(m.slug, e.message);
    throw e;
  }
  refrescar();
}

/** A spool on the shelf: weighed again, or run out. */
export async function carreteRepisaAction(formData: FormData): Promise<void> {
  const id = entero(formData, 'carrete_id');
  if (!id) return;
  const accion = text(formData, 'accion');
  try {
    if (accion === 'se_acabo') terminarCarrete(id);
    else if (accion === 'quedan') {
      const g = gramos(formData, 'gramos');
      if (g === null) return;
      fijarGramos(id, g);
    }
  } catch (e) {
    if (e instanceof ErrorCarrete) redirect(`/maquinas?aviso_filamento=${encodeURIComponent(e.message)}#repisa`);
    throw e;
  }
  refrescar();
}

// ---------------------------------------------------------------------------
// Anaqueles de filamento (los abiertos que se usan ahora)
// ---------------------------------------------------------------------------

/** Back to the shelves panel with the message, keeping the order it was sorted in. */
function avisoAnaquel(formData: FormData, mensaje: string): never {
  const orden = text(formData, 'orden');
  const params = new URLSearchParams({ aviso_anaquel: mensaje });
  if (esOrdenAnaquel(orden)) params.set('orden', orden);
  redirect(`/maquinas?${params}#anaqueles`);
}

async function enAnaquel(formData: FormData, hacer: () => void): Promise<void> {
  try {
    hacer();
  } catch (e) {
    if (e instanceof ErrorAnaquel) avisoAnaquel(formData, e.message);
    throw e;
  }
  revalidatePath('/maquinas');
}

export async function agregarFilamentoAnaquelAction(formData: FormData): Promise<void> {
  await enAnaquel(formData, () =>
    agregarFilamento({
      anaquelId: entero(formData, 'anaquel_id') ?? 0,
      color: text(formData, 'color') ?? '',
      material: text(formData, 'material') ?? '',
      porcentaje: text(formData, 'porcentaje') ?? '',
      nota: text(formData, 'nota')
    })
  );
}

/** The share left from the quick picker, or everything from "Editar". */
export async function cambiarFilamentoAnaquelAction(formData: FormData): Promise<void> {
  const id = entero(formData, 'id');
  if (!id) return;
  await enAnaquel(formData, () => {
    if (text(formData, 'accion') === 'quitar') {
      quitarFilamento(id);
      return;
    }
    const editar = text(formData, 'accion') === 'editar';
    cambiarFilamento(id, {
      porcentaje: text(formData, 'porcentaje') ?? undefined,
      ...(editar
        ? {
            color: text(formData, 'color') ?? '',
            material: text(formData, 'material') ?? '',
            anaquelId: entero(formData, 'anaquel_id') ?? undefined,
            nota: text(formData, 'nota')
          }
        : {})
    });
  });
}

/** A new shelf, or a shelf's name and note ("Falta ponerlo"). */
export async function anaquelAction(formData: FormData): Promise<void> {
  const id = entero(formData, 'id');
  await enAnaquel(formData, () => {
    if (id) actualizarAnaquel(id, { nombre: text(formData, 'nombre') ?? '', nota: text(formData, 'nota') });
    else crearAnaquel(text(formData, 'nombre') ?? '', text(formData, 'nota'));
  });
}

// ---------------------------------------------------------------------------
// Horas de impresión y mantenimiento
// ---------------------------------------------------------------------------

/**
 * A print or batch typed by hand (pieces × hours each, or the hours of all),
 * squaring the total with the machine's counter, or taking a wrong row out.
 */
export async function horasAction(formData: FormData): Promise<void> {
  const m = maquina(formData);
  const accion = text(formData, 'accion');
  try {
    if (accion === 'borrar') {
      const fila = obtenerHoras(entero(formData, 'id') ?? 0);
      if (fila && fila.maquina_id === m.id) borrarHoras(fila.id);
    } else if (accion === 'contador') {
      const total = horasEscritas(formData, 'horas');
      if (total === null) return;
      if (Number.isNaN(total)) avisoHoras(m.slug, 'No entendí las horas del contador');
      ajustarContador(m.id, total);
    } else {
      const piezas = entero(formData, 'piezas');
      const cadaUna = horasEscritas(formData, 'horas_pieza');
      const todas = horasEscritas(formData, 'horas');
      if ((cadaUna !== null && Number.isNaN(cadaUna)) || (todas !== null && Number.isNaN(todas))) {
        avisoHoras(m.slug, 'No entendí las horas: escribe 7, 7.5 o 7:30');
      }
      // "Qué imprimió" is free text with the products as suggestions, like the filament form.
      const que = text(formData, 'que');
      const producto = que
        ? listarProductos().find((p) => p.slug && p.nombre.toLowerCase() === que.toLowerCase())
        : undefined;
      anotarHoras(m.id, {
        horas: todas,
        piezas,
        horasPieza: cadaUna,
        fecha: text(formData, 'fecha'),
        productoSlug: producto?.slug ?? null,
        descripcion: producto ? null : que
      });
    }
  } catch (e) {
    if (e instanceof ErrorMantenimiento) avisoHoras(m.slug, e.message);
    throw e;
  }
  refrescar();
}

/**
 * The maintenance plan: marking a task done (dated, into the log as well),
 * adding or changing one, taking one out, loading the model's suggested plan,
 * or undoing a "hecho" written by mistake.
 */
export async function mantenimientoAction(formData: FormData): Promise<void> {
  const m = maquina(formData);
  const accion = text(formData, 'accion');
  const id = entero(formData, 'id');
  const tarea = id ? obtenerMantenimiento(id) : null;
  if (id && accion !== 'borrar_hecho' && (!tarea || tarea.maquina_id !== m.id)) return;
  try {
    if (accion === 'hecho' && tarea) {
      const hecho = marcarHecho(tarea.id, { fecha: text(formData, 'fecha'), nota: text(formData, 'nota') });
      addNote(
        ficha(formData).id,
        `**Mantenimiento:** ${tarea.tarea} (a las ${horasTexto(hecho.horas_maquina)} de impresión)${hecho.nota ? ` — ${hecho.nota}` : ''}`,
        'human'
      );
    } else if (accion === 'borrar' && tarea) {
      borrarMantenimiento(tarea.id);
    } else if (accion === 'plantilla') {
      aplicarPlantilla(m);
    } else if (accion === 'borrar_hecho' && id) {
      borrarHecho(id);
    } else if (accion === 'guardar') {
      guardarMantenimiento(m.id, {
        id: tarea?.id ?? null,
        tarea: text(formData, 'tarea') ?? '',
        cada_horas: aNumero(text(formData, 'cada_horas')),
        cada_dias: aNumero(text(formData, 'cada_dias')),
        material: text(formData, 'material'),
        fuente: text(formData, 'fuente')
      });
    }
  } catch (e) {
    if (e instanceof ErrorMantenimiento) avisoHoras(m.slug, e.message);
    throw e;
  }
  refrescar();
}

export async function guardarInfoMaquinaAction(formData: FormData): Promise<void> {
  updateTask(ficha(formData).id, { description: text(formData, 'info') });
  refrescar();
}

export async function agregarTareaMaquinaAction(formData: FormData): Promise<void> {
  const title = text(formData, 'title');
  if (!title) return;
  const prioridad = entero(formData, 'priority');
  createTask({
    title,
    parentId: ficha(formData).id,
    category: FICHA_MAQUINA.raiz,
    priority: prioridad && [1, 2, 3].includes(prioridad) ? prioridad : 2
  });
  refrescar();
}

export async function estadoTareaMaquinaAction(formData: FormData): Promise<void> {
  const publicId = text(formData, 'public_id');
  const status = text(formData, 'status');
  if (!publicId || !isTaskStatus(status)) return;
  setTaskStatus(publicId, status);
  refrescar();
}

export async function bitacoraMaquinaAction(formData: FormData): Promise<void> {
  const body = text(formData, 'body');
  if (!body) return;
  addNote(ficha(formData).id, body, 'human');
  refrescar();
}
