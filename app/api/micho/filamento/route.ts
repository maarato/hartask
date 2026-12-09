import { NextResponse } from 'next/server';
import { listarProductos } from '@/lib/micho/catalogo';
import {
  anotarQuedan,
  type Carrete,
  cargarCarrete,
  corregirCarrete,
  ErrorCarrete,
  esPoco,
  fijarGramos,
  listarCarretes,
  movimientosCarretes,
  nuevoEnRanura,
  obtenerCarrete,
  porcentaje,
  quitarDeRanura,
  ranuraDe,
  registrarImpresion,
  terminarCarrete
} from '@/lib/micho/carretes';
import { listarInsumos, nombreInsumo } from '@/lib/micho/costos';
import { consumiblesDe, listarMaquinas, type Maquina } from '@/lib/micho/maquinas';
import { VarianteFaltante } from '@/lib/micho/stock';

export const dynamic = 'force-dynamic';

/**
 * Filament spools for agents: what each printer has loaded and how many grams
 * it has left, what is on the shelf, and what was spent. POST does everything
 * the machine page does, in the words the person uses ("la K1 Max tiene un
 * verde de 900 g", "gastó 120 g en el gato", "se lo cambié por un negro").
 */

function sinAcentos(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** By slug, then by name or nickname, then the only one whose name contains it ("K1 Max"). */
function buscarMaquina(texto: string): Maquina | string {
  const todas = listarMaquinas();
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

/** A supply id, or its name as written in /insumos ("PLA", "PETG Jayo"). */
function buscarInsumo(valor: unknown): number | null | string {
  if (valor === undefined || valor === null || valor === '') return null;
  const insumos = listarInsumos();
  if (typeof valor === 'number') return insumos.some((i) => i.id === valor) ? valor : `No hay insumo ${valor}`;
  const t = sinAcentos(String(valor));
  const i =
    insumos.find((x) => sinAcentos(nombreInsumo(x)) === t) ??
    (insumos.filter((x) => sinAcentos(x.nombre) === t).length === 1
      ? insumos.find((x) => sinAcentos(x.nombre) === t)
      : undefined);
  if (i) return i.id;
  const materiales = insumos.filter((x) => x.tipo === 'Material').map(nombreInsumo);
  return `No hay insumo "${valor}". Materiales: ${materiales.join(', ')}`;
}

function buscarProducto(valor: unknown): string | null | { error: string } {
  if (valor === undefined || valor === null || valor === '') return null;
  const t = String(valor).trim();
  const productos = listarProductos().filter((p) => p.slug);
  const p =
    productos.find((x) => x.slug === t) ?? productos.find((x) => sinAcentos(x.nombre) === sinAcentos(t));
  return p ? p.slug! : { error: `No hay producto "${t}": usa su slug de /api/micho/productos o mándalo como descripcion` };
}

function carreteJson(c: Carrete | null) {
  if (!c) return null;
  return {
    id: c.id,
    color: c.color,
    insumo: c.insumo,
    gramos: c.gramos,
    gramos_inicial: c.gramos_inicial,
    porcentaje: porcentaje(c),
    poco: esPoco(c),
    nota: c.nota,
    maquina: c.maquina_slug,
    ranura: c.ranura,
    terminado: c.terminado_at !== null
  };
}

function maquinaJson(m: Maquina) {
  return {
    slug: m.slug,
    nombre: m.apodo ?? m.nombre,
    ranuras: consumiblesDe(m).map((s) => ({
      ranura: s.ranura,
      color: s.color,
      insumo: s.insumo,
      nota: s.nota,
      carrete: s.carrete_id ? carreteJson(obtenerCarrete(s.carrete_id)) : null
    }))
  };
}

/**
 * `?maquina=<slug o nombre>` for one machine. Without it: every 3D printer
 * (and any other machine with a spool loaded), the spools on the shelf and the
 * latest movements.
 */
export async function GET(request: Request) {
  const pedida = new URL(request.url).searchParams.get('maquina');
  if (pedida) {
    const m = buscarMaquina(pedida);
    if (typeof m === 'string') return NextResponse.json({ error: m }, { status: 404 });
    return NextResponse.json({
      ...maquinaJson(m),
      movimientos: movimientosCarretes({ maquinaId: m.id, limite: 20 })
    });
  }
  const cargadas = new Set(listarCarretes('cargados').map((c) => c.maquina_id));
  return NextResponse.json({
    maquinas: listarMaquinas()
      .filter((m) => m.tipo === 'Impresora 3D' || cargadas.has(m.id))
      .map(maquinaJson),
    repisa: listarCarretes('repisa').map(carreteJson),
    movimientos: movimientosCarretes({ limite: 20 })
  });
}

type Cuerpo = {
  accion?: string;
  maquina?: string;
  ranura?: number;
  color?: string;
  gramos?: number;
  gramos_inicial?: number;
  insumo?: string | number;
  nota?: string;
  carrete_id?: number;
  producto?: string;
  piezas?: number;
  descripcion?: string;
  trabajo_id?: number;
  terminar_trabajo?: boolean;
  a_stock?: boolean;
  variante?: string;
  gastos?: { ranura?: number; color?: string; gramos?: number }[];
};

/** JSON may bring the slot as "2"; the colour is how the person names it otherwise. */
function slotPedido(p: { ranura?: number | string | null; color?: string | null }) {
  return { ranura: p.ranura === undefined || p.ranura === null || p.ranura === '' ? null : Number(p.ranura), color: p.color };
}

const ACCIONES = ['cargar', 'gasto', 'quedan', 'quitar', 'se_acabo', 'corregir'];

/**
 * { accion, maquina, ranura?, color?, ... } — the slot is the one given, the
 * only one, or the one loaded with that colour.
 *
 * - cargar: a new spool { gramos, gramos_inicial?, insumo?, color, nota? }, or
 *   one from the shelf { carrete_id }. What the slot had goes to the shelf.
 * - gasto: { gramos, producto?, piezas?, descripcion?, trabajo_id? } or, with
 *   AMS, { gastos: [{ ranura | color, gramos }] }. Finishes the queue job (the
 *   one given, or that product's running one) unless terminar_trabajo: false;
 *   a_stock: true also puts the pieces in stock, like "Fabriqué".
 * - quedan: { gramos } weighed; also works with { carrete_id } for the shelf.
 * - quitar: the slot's spool back on the shelf. se_acabo: it ran out (also
 *   with { carrete_id }).
 * - corregir: { carrete_id, color?, insumo?, nota? } what the spool is.
 */
export async function POST(request: Request) {
  const b = (await request.json().catch(() => null)) as Cuerpo | null;
  if (!b?.accion || !ACCIONES.includes(b.accion)) {
    return NextResponse.json({ error: `accion: ${ACCIONES.join(', ')}` }, { status: 400 });
  }
  try {
    // Spool-only actions, for one on the shelf.
    if (b.carrete_id && !b.maquina && ['quedan', 'se_acabo', 'corregir'].includes(b.accion)) {
      const c = obtenerCarrete(b.carrete_id);
      if (!c) return NextResponse.json({ error: 'no hay carrete con ese id' }, { status: 404 });
      if (b.accion === 'quedan') return NextResponse.json({ carrete: carreteJson(fijarGramos(c.id, Number(b.gramos), b.nota)) });
      if (b.accion === 'se_acabo') return NextResponse.json({ carrete: carreteJson(terminarCarrete(c.id)) });
      const insumo = b.insumo !== undefined ? buscarInsumo(b.insumo) : c.insumo_id;
      if (typeof insumo === 'string') return NextResponse.json({ error: insumo }, { status: 400 });
      corregirCarrete(c.id, {
        insumoId: insumo,
        color: b.color !== undefined ? b.color : c.color,
        nota: b.nota !== undefined ? b.nota : c.nota
      });
      return NextResponse.json({ carrete: carreteJson(obtenerCarrete(c.id)) });
    }

    if (!b.maquina) return NextResponse.json({ error: 'falta maquina (slug o nombre)' }, { status: 400 });
    const m = buscarMaquina(b.maquina);
    if (typeof m === 'string') return NextResponse.json({ error: m }, { status: 404 });

    if (b.accion === 'gasto') {
      const producto = buscarProducto(b.producto);
      if (producto && typeof producto === 'object') return NextResponse.json({ error: producto.error }, { status: 400 });
      const lista = b.gastos?.length ? b.gastos : [{ ranura: b.ranura, color: b.color, gramos: b.gramos }];
      const gastos = lista.map((g) => ({ ranura: ranuraDe(m, slotPedido(g)), gramos: Number(g.gramos ?? 0) }));
      const r = registrarImpresion(m.id, {
        gastos,
        trabajoId: b.trabajo_id,
        productoSlug: producto,
        piezas: b.piezas,
        descripcion: b.descripcion,
        terminarTrabajo: b.terminar_trabajo,
        aStock: b.a_stock,
        variante: b.variante
      });
      return NextResponse.json({
        carretes: r.carretes.map(carreteJson),
        trabajo: r.trabajo,
        sin_material: r.sinMaterial,
        maquina: maquinaJson(m)
      });
    }

    const ranura = ranuraDe(m, slotPedido(b));
    if (b.accion === 'cargar') {
      if (b.carrete_id) {
        const anterior = cargarCarrete(m.id, ranura, b.carrete_id);
        return NextResponse.json({ carrete: carreteJson(obtenerCarrete(b.carrete_id)), anterior: carreteJson(anterior) });
      }
      if (b.gramos === undefined || b.gramos === null) {
        return NextResponse.json({ error: 'falta gramos (lo que tiene el carrete ahora)' }, { status: 400 });
      }
      const insumo = buscarInsumo(b.insumo);
      if (typeof insumo === 'string') return NextResponse.json({ error: insumo }, { status: 400 });
      const r = nuevoEnRanura(m.id, ranura, {
        insumoId: insumo,
        color: b.color,
        gramos: Number(b.gramos),
        gramosInicial: b.gramos_inicial,
        nota: b.nota
      });
      return NextResponse.json({ carrete: carreteJson(r.carrete), anterior: carreteJson(r.anterior) }, { status: 201 });
    }
    if (b.accion === 'quedan') return NextResponse.json({ carrete: carreteJson(anotarQuedan(m.id, ranura, Number(b.gramos))) });
    if (b.accion === 'quitar' || b.accion === 'se_acabo') {
      const c = quitarDeRanura(m.id, ranura, b.accion === 'se_acabo');
      return NextResponse.json({ carrete: carreteJson(c) });
    }
    return NextResponse.json({ error: 'corregir va con carrete_id' }, { status: 400 });
  } catch (e) {
    if (e instanceof ErrorCarrete || e instanceof VarianteFaltante) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    throw e;
  }
}
