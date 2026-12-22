import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { addNote } from '@/lib/hartask/repositories/tasks';
import { listarProductos } from '@/lib/micho/catalogo';
import { asegurarFicha, FICHA_MAQUINA, resumenFichas } from '@/lib/micho/fichas';
import {
  ajustarContador,
  anotarHoras,
  aplicarPlantilla,
  borrarMantenimiento,
  buscarMantenimiento,
  ErrorMantenimiento,
  guardarMantenimiento,
  historialHoras,
  horasTexto,
  hoyLocal,
  marcarHecho,
  planDe,
  pronostico,
  textoPronostico,
  TIPOS_HORAS,
  type TipoHoras
} from '@/lib/micho/mantenimiento';
import {
  actualizarMaquina,
  cambiarEstado,
  claveFicha,
  colaDe,
  consumiblesDe,
  crearMaquina,
  detallesDe,
  encolar,
  editarTrabajo,
  ESTADOS_MAQUINA,
  esEstadoMaquina,
  guardarDetalles,
  listarMaquinas,
  type Maquina
} from '@/lib/micho/maquinas';

export const dynamic = 'force-dynamic';

/**
 * Machines for agents: state, loaded consumables, open queue, details and the
 * ficha task (PATCH it, add notes and subtasks through /api/tasks). POST does
 * what the machine page does, in the words the person uses ("llegaron las
 * Creator 5", "ponle en cola a la K1C el gato", "la Ender está fallando").
 */
export async function GET(request: Request) {
  const fichas = resumenFichas();
  const hoy = hoyLocal();
  // ?historial=1 adds each machine's last print-hour rows.
  const conHistorial = new URL(request.url).searchParams.get('historial') === '1';
  return NextResponse.json({
    items: listarMaquinas().map((m) => ({
      ...m,
      consumibles: consumiblesDe(m),
      cola: colaDe(m.id),
      detalles: detallesDe(m.id).map(({ clave, valor }) => ({ clave, valor })),
      ficha: fichas.get(claveFicha(m.slug)) ?? null,
      ...horasJson(m, hoy),
      ...(conHistorial ? { historial_horas: historialHoras(m.id, 50) } : {})
    }))
  });
}

/** Print hours, pace and each maintenance task with when it is due, for agents. */
function horasJson(m: Maquina, hoy = hoyLocal()) {
  const { horas, tareas } = pronostico(m, hoy);
  return {
    horas: {
      total: horas.total,
      piezas: horas.piezas,
      desde: horas.primerDia,
      horas_dia: horas.horasDia === null ? null : Math.round(horas.horasDia * 100) / 100,
      dias_muestra: horas.diasMuestra,
      confiable: horas.confiable
    },
    mantenimiento: tareas.map((p) => ({
      id: p.tarea.id,
      tarea: p.tarea.tarea,
      cada_horas: p.tarea.cada_horas,
      cada_dias: p.tarea.cada_dias,
      material: p.tarea.material,
      fuente: p.tarea.fuente,
      estado: p.estado,
      horas_desde: p.horasDesde,
      faltan_horas: p.faltanHoras,
      fecha_estimada: p.fecha,
      ultima_vez: p.ultimo ? { fecha: p.ultimo.fecha, horas_maquina: p.ultimo.horas_maquina } : null,
      texto: textoPronostico(p, hoy)
    }))
  };
}

function sinAcentos(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** By slug, then by name or nickname, then the only one whose name contains it ("K1 Max", "Creator 5 - 2"). */
function buscarMaquina(texto: unknown): Maquina | string {
  const todas = listarMaquinas();
  if (typeof texto !== 'string' || !texto.trim()) return 'falta maquina (slug o nombre)';
  const t = sinAcentos(texto);
  const exacta =
    todas.find((m) => m.slug === texto.trim()) ??
    todas.find((m) => sinAcentos(m.nombre) === t || (m.apodo && sinAcentos(m.apodo) === t));
  if (exacta) return exacta;
  const parecidas = todas.filter((m) => sinAcentos(`${m.nombre} ${m.apodo ?? ''}`).includes(t));
  if (parecidas.length === 1) return parecidas[0];
  return parecidas.length
    ? `Hay varias máquinas que dicen "${texto}": ${parecidas.map((m) => m.slug).join(', ')}`
    : `No hay máquina "${texto}". Son: ${todas.map((m) => m.slug).join(', ')}`;
}

/**
 * Details as { clave: valor }: changes the value of the ones that exist (same
 * name, accents and case aside), adds the new ones at the end, keeps the rest;
 * a null or empty value leaves the row with no value.
 */
function mezclarDetalles(m: Maquina, nuevos: Record<string, unknown>): void {
  const filas = detallesDe(m.id).map(({ clave, valor }) => ({ clave, valor }));
  for (const [clave, v] of Object.entries(nuevos)) {
    const valor = v === null || v === undefined ? null : String(v);
    const fila = filas.find((f) => sinAcentos(f.clave) === sinAcentos(clave));
    if (fila) fila.valor = valor;
    else filas.push({ clave, valor });
  }
  guardarDetalles(m.id, filas);
}

function bitacora(m: Maquina, texto: string): void {
  const ficha = asegurarFicha(claveFicha(m.slug), m.apodo ? `${m.apodo} (${m.nombre})` : m.nombre, null, FICHA_MAQUINA);
  addNote(ficha.id, texto, 'agent');
}

function refrescar(): void {
  revalidatePath('/maquinas');
  revalidatePath('/maquinas/[slug]', 'page');
  revalidatePath('/tasks');
}

type Cuerpo = {
  accion?: string;
  maquina?: string;
  nombre?: string;
  apodo?: string;
  tipo?: string;
  ranuras?: number;
  estado?: string;
  nota?: string;
  detalles?: Record<string, unknown>;
  producto?: string;
  descripcion?: string;
  piezas?: number;
  texto?: string;
  trabajo_id?: number;
  horas?: number;
  horas_pieza?: number;
  fecha?: string;
  desde?: string;
  horas_totales?: number;
  tarea?: string;
  tareas?: {
    id?: number;
    tarea?: string;
    cada_horas?: number | null;
    cada_dias?: number | null;
    material?: string | null;
    fuente?: string | null;
    borrar?: boolean;
  }[];
  plantilla?: boolean;
};

const ACCIONES = ['crear', 'editar', 'estado', 'detalles', 'encolar', 'trabajo', 'nota', 'horas', 'contador', 'mantenimiento', 'plan'];

function maquinaJson(m: Maquina) {
  return {
    ...m,
    detalles: detallesDe(m.id).map(({ clave, valor }) => ({ clave, valor })),
    cola: colaDe(m.id),
    ...horasJson(m)
  };
}

function productoPedido(pedido: string | undefined) {
  const p = pedido?.trim();
  if (!p) return { producto: undefined, error: null };
  const producto = listarProductos().find((x) => x.slug === p || sinAcentos(x.nombre) === sinAcentos(p));
  return { producto, error: producto ? null : `No hay producto "${p}": usa su slug de /api/micho/productos` };
}

/**
 * { accion, ... } (sin accion = crear, como antes):
 * - crear: { nombre, apodo?, tipo?, ranuras? (4 con AMS o 4 cabezales), estado?, detalles?, nota? }
 * - editar: { maquina, nombre?, apodo? ("" lo quita) } — el slug no cambia
 * - estado: { maquina, estado (Activa, Trabajando, Por calibrar, Falla, Fuera de servicio), nota? } — la nota (y
 *   toda falla) queda en la bitácora
 * - detalles: { maquina, detalles: { "Boquilla": "0.4 mm", ... } } — cambia esas y deja las demás
 * - encolar: { maquina, producto? (slug o nombre), descripcion?, piezas? } — un trabajo "En cola"
 * - trabajo: { maquina, trabajo_id, descripcion?, piezas? } — cambia un trabajo de su cola que no ha terminado
 * - nota: { maquina, texto } — una línea en la bitácora de la máquina
 * - horas: { maquina, horas? (de toda la fila) o piezas + horas_pieza, producto? (slug o nombre), descripcion?,
 *   fecha? (AAAA-MM-DD, hoy), desde? (para lo que se imprimió en varios días), tipo? ("impresión" o "carga
 *   inicial" = lo que ya llevaba) } — horas de impresión que cuentan para el mantenimiento
 * - contador: { maquina, horas_totales } — cuadra el total con el contador de la máquina (fila de ajuste)
 * - mantenimiento: { maquina, tarea (nombre o parte), fecha?, nota? } — se hizo; queda con las horas que llevaba
 *   y en la bitácora
 * - plan: { maquina, plantilla: true } carga el plan sugerido de su modelo (solo agrega lo que falta);
 *   { maquina, tareas: [{ tarea, cada_horas?, cada_dias?, material?, fuente? } | { id, ...cambios } | { id, borrar: true }] }
 */
export async function POST(request: Request) {
  const b = (await request.json().catch(() => null)) as Cuerpo | null;
  if (!b) return NextResponse.json({ error: 'cuerpo JSON' }, { status: 400 });
  const accion = b.accion ?? 'crear';
  if (!ACCIONES.includes(accion)) return NextResponse.json({ error: `accion: ${ACCIONES.join(', ')}` }, { status: 400 });
  if (b.estado !== undefined && !esEstadoMaquina(b.estado)) {
    return NextResponse.json({ error: `estado: ${ESTADOS_MAQUINA.join(', ')}` }, { status: 400 });
  }

  if (accion === 'crear') {
    if (!b.nombre?.trim()) return NextResponse.json({ error: 'falta nombre' }, { status: 400 });
    const m = crearMaquina({ nombre: b.nombre.trim(), apodo: b.apodo, tipo: b.tipo, ranuras: b.ranuras });
    if (b.estado && esEstadoMaquina(b.estado)) cambiarEstado(m.id, b.estado);
    if (b.detalles) mezclarDetalles(m, b.detalles);
    if (b.nota?.trim()) bitacora(m, b.nota.trim());
    refrescar();
    return NextResponse.json(maquinaJson(listarMaquinas().find((x) => x.id === m.id)!), { status: 201 });
  }

  const m = buscarMaquina(b.maquina);
  if (typeof m === 'string') return NextResponse.json({ error: m }, { status: 404 });

  if (accion === 'editar') {
    if (b.nombre === undefined && b.apodo === undefined) return NextResponse.json({ error: 'falta nombre o apodo' }, { status: 400 });
    if (b.nombre !== undefined && !b.nombre.trim()) return NextResponse.json({ error: 'el nombre no puede quedar vacío' }, { status: 400 });
    actualizarMaquina(m.id, {
      nombre: b.nombre?.trim() ?? m.nombre,
      apodo: b.apodo === undefined ? m.apodo : b.apodo.trim() || null,
      tipo: m.tipo,
      ranuras: m.ranuras
    });
  } else if (accion === 'estado') {
    if (!b.estado || !esEstadoMaquina(b.estado)) {
      return NextResponse.json({ error: `estado: ${ESTADOS_MAQUINA.join(', ')}` }, { status: 400 });
    }
    cambiarEstado(m.id, b.estado);
    if (b.nota?.trim() || b.estado === 'Falla') bitacora(m, `**${b.estado}**${b.nota?.trim() ? `: ${b.nota.trim()}` : ''}`);
  } else if (accion === 'detalles') {
    if (!b.detalles || typeof b.detalles !== 'object') {
      return NextResponse.json({ error: 'detalles: { "clave": "valor" }' }, { status: 400 });
    }
    mezclarDetalles(m, b.detalles);
  } else if (accion === 'encolar') {
    const pedido = b.producto?.trim();
    const producto = pedido
      ? listarProductos().find((p) => p.slug === pedido || sinAcentos(p.nombre) === sinAcentos(pedido))
      : undefined;
    if (pedido && !producto) {
      return NextResponse.json({ error: `No hay producto "${pedido}": usa su slug de /api/micho/productos` }, { status: 400 });
    }
    if (!producto && !b.descripcion?.trim()) return NextResponse.json({ error: 'falta producto o descripcion' }, { status: 400 });
    encolar(m.id, { productoSlug: producto?.slug ?? null, descripcion: b.descripcion?.trim() || null, piezas: b.piezas });
  } else if (accion === 'horas' || accion === 'contador' || accion === 'mantenimiento' || accion === 'plan') {
    try {
      if (accion === 'horas') {
        const { producto, error } = productoPedido(b.producto);
        if (error) return NextResponse.json({ error }, { status: 400 });
        if (b.tipo !== undefined && !(TIPOS_HORAS as readonly string[]).includes(b.tipo)) {
          return NextResponse.json({ error: 'tipo: "impresión" o "carga inicial"' }, { status: 400 });
        }
        if (b.tipo === 'ajuste') return NextResponse.json({ error: 'para cuadrar el total usa accion "contador"' }, { status: 400 });
        const fila = anotarHoras(m.id, {
          horas: b.horas ?? null,
          piezas: b.piezas ?? null,
          horasPieza: b.horas_pieza ?? null,
          fecha: b.fecha ?? null,
          desde: b.desde ?? null,
          productoSlug: producto?.slug ?? null,
          descripcion: b.descripcion ?? null,
          tipo: (b.tipo as TipoHoras | undefined) ?? null
        });
        refrescar();
        return NextResponse.json({ anotado: fila, ...maquinaJson(listarMaquinas().find((x) => x.id === m.id)!) });
      }
      if (accion === 'contador') {
        if (typeof b.horas_totales !== 'number') return NextResponse.json({ error: 'falta horas_totales' }, { status: 400 });
        ajustarContador(m.id, b.horas_totales);
      } else if (accion === 'mantenimiento') {
        if (!b.tarea?.trim()) return NextResponse.json({ error: 'falta tarea' }, { status: 400 });
        const t = buscarMantenimiento(m.id, b.tarea);
        if (typeof t === 'string') return NextResponse.json({ error: t }, { status: 404 });
        const hecho = marcarHecho(t.id, { fecha: b.fecha ?? null, nota: b.nota ?? null });
        bitacora(
          m,
          `**Mantenimiento:** ${t.tarea} (a las ${horasTexto(hecho.horas_maquina)} de impresión)${hecho.nota ? ` — ${hecho.nota}` : ''}`
        );
      } else {
        if (!b.plantilla && !Array.isArray(b.tareas)) {
          return NextResponse.json({ error: 'plantilla: true o tareas: [...]' }, { status: 400 });
        }
        if (b.plantilla) aplicarPlantilla(m);
        const plan = planDe(m.id);
        for (const t of b.tareas ?? []) {
          const actual = t.id ? plan.find((x) => x.id === t.id) : undefined;
          if (t.id && !actual) return NextResponse.json({ error: `tareas: el id ${t.id} no es de ${m.nombre}` }, { status: 404 });
          if (t.borrar && actual) {
            borrarMantenimiento(actual.id);
            continue;
          }
          guardarMantenimiento(m.id, {
            id: actual?.id ?? null,
            tarea: t.tarea ?? actual?.tarea ?? '',
            cada_horas: t.cada_horas !== undefined ? t.cada_horas : actual?.cada_horas,
            cada_dias: t.cada_dias !== undefined ? t.cada_dias : actual?.cada_dias,
            material: t.material !== undefined ? t.material : actual?.material,
            fuente: t.fuente !== undefined ? t.fuente : actual?.fuente
          });
        }
      }
    } catch (e) {
      if (e instanceof ErrorMantenimiento) return NextResponse.json({ error: e.message }, { status: 400 });
      throw e;
    }
  } else if (accion === 'trabajo') {
    const t = colaDe(m.id).find((x) => x.id === Number(b.trabajo_id));
    if (!t) {
      const ids = colaDe(m.id).map((x) => `${x.id} (${x.descripcion ?? x.producto_slug ?? 'sin nombre'})`);
      return NextResponse.json(
        { error: `trabajo_id: no está en la cola de ${m.nombre}${ids.length ? `; hay ${ids.join(', ')}` : ''}` },
        { status: 404 }
      );
    }
    if (b.descripcion === undefined && b.piezas === undefined) {
      return NextResponse.json({ error: 'falta descripcion o piezas' }, { status: 400 });
    }
    editarTrabajo(t.id, { descripcion: b.descripcion, piezas: b.piezas });
  } else {
    if (!b.texto?.trim()) return NextResponse.json({ error: 'falta texto' }, { status: 400 });
    bitacora(m, b.texto.trim());
  }
  refrescar();
  return NextResponse.json(maquinaJson(listarMaquinas().find((x) => x.id === m.id)!));
}
