import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { addNote } from '@/lib/hartask/repositories/tasks';
import { listarProductos } from '@/lib/micho/catalogo';
import { asegurarFicha, FICHA_MAQUINA, resumenFichas } from '@/lib/micho/fichas';
import {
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
export async function GET() {
  const fichas = resumenFichas();
  return NextResponse.json({
    items: listarMaquinas().map((m) => ({
      ...m,
      consumibles: consumiblesDe(m),
      cola: colaDe(m.id),
      detalles: detallesDe(m.id).map(({ clave, valor }) => ({ clave, valor })),
      ficha: fichas.get(claveFicha(m.slug)) ?? null
    }))
  });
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
};

const ACCIONES = ['crear', 'estado', 'detalles', 'encolar', 'trabajo', 'nota'];

function maquinaJson(m: Maquina) {
  return { ...m, detalles: detallesDe(m.id).map(({ clave, valor }) => ({ clave, valor })), cola: colaDe(m.id) };
}

/**
 * { accion, ... } (sin accion = crear, como antes):
 * - crear: { nombre, apodo?, tipo?, ranuras? (4 con AMS o 4 cabezales), estado?, detalles?, nota? }
 * - estado: { maquina, estado (Activa, Trabajando, Por calibrar, Falla, Fuera de servicio), nota? } — la nota (y
 *   toda falla) queda en la bitácora
 * - detalles: { maquina, detalles: { "Boquilla": "0.4 mm", ... } } — cambia esas y deja las demás
 * - encolar: { maquina, producto? (slug o nombre), descripcion?, piezas? } — un trabajo "En cola"
 * - trabajo: { maquina, trabajo_id, descripcion?, piezas? } — cambia un trabajo de su cola que no ha terminado
 * - nota: { maquina, texto } — una línea en la bitácora de la máquina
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

  if (accion === 'estado') {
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
