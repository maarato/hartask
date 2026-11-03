import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { actualizarInsumo, crearInsumo, listarInsumos, nombreInsumo, type DatosInsumo } from '@/lib/micho/costos';

export const dynamic = 'force-dynamic';

type Entrada = {
  nombre?: string;
  marca?: string | null;
  tipo?: string | null;
  unidad?: string;
  /** Price per unit: the same as precio_compra with presentacion 1. */
  precio?: number | null;
  precio_compra?: number | null;
  presentacion?: number | null;
  /** Grams one unit weighs (a box: what it adds to the package). */
  peso_g?: number | null;
  /** What one unit really costs when it is less than `precio` (shown beside it); null: the same. */
  precio_real?: number | null;
  notas?: string | null;
};

/** Every supply with its per-unit price, for an agent to cost a product with. */
export async function GET() {
  return NextResponse.json({ items: listarInsumos() });
}

/**
 * Creates or updates supplies by name — "Caja 20×20×15 cm", or "PETG Jayo" as
 * the page shows it. Only what is sent changes: a price left out keeps the one
 * the supply had. Body: one supply, or { items: [...] }.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as (Entrada & { items?: Entrada[] }) | null;
  const entradas = Array.isArray(body?.items) ? body.items : body ? [body] : [];
  if (!entradas.length) return NextResponse.json({ error: 'sin insumos' }, { status: 400 });

  const cambios: string[] = [];
  for (const e of entradas) {
    const nombre = e.nombre?.trim();
    if (!nombre) return NextResponse.json({ error: '`nombre` es obligatorio', cambios }, { status: 400 });
    if (e.peso_g != null && !(typeof e.peso_g === 'number' && e.peso_g > 0)) {
      return NextResponse.json({ error: `${nombre}: \`peso_g\` no válido`, cambios }, { status: 400 });
    }
    if (e.precio_real != null && !(typeof e.precio_real === 'number' && e.precio_real >= 0)) {
      return NextResponse.json({ error: `${nombre}: \`precio_real\` no válido`, cambios }, { status: 400 });
    }
    const marca = e.marca?.trim();
    const actual = listarInsumos().find((i) =>
      marca === undefined ? nombreInsumo(i) === nombre || i.nombre === nombre : i.nombre === nombre && i.marca === marca
    );
    const precio: Pick<DatosInsumo, 'precio' | 'precioCompra' | 'presentacion'> =
      e.precio_compra != null
        ? { precioCompra: e.precio_compra, presentacion: e.presentacion ?? 1 }
        : e.precio != null
          ? { precio: e.precio }
          : { precioCompra: actual?.precio_compra ?? null, presentacion: actual?.presentacion ?? 1 };
    const datos: DatosInsumo = {
      nombre: actual?.nombre ?? nombre,
      marca: marca ?? actual?.marca ?? '',
      tipo: e.tipo ?? actual?.tipo,
      unidad: e.unidad?.trim() || actual?.unidad || '',
      notas: e.notas !== undefined ? e.notas : (actual?.notas ?? null),
      pesoG: e.peso_g !== undefined ? e.peso_g : (actual?.peso_g ?? null),
      precioReal: e.precio_real !== undefined ? e.precio_real : (actual?.precio_real ?? null),
      ...precio
    };
    if (!datos.unidad) return NextResponse.json({ error: `${nombre}: falta \`unidad\``, cambios }, { status: 400 });
    try {
      if (actual) actualizarInsumo(actual.id, datos);
      else crearInsumo(datos);
    } catch (err) {
      return NextResponse.json({ error: `${nombre}: ${(err as Error).message}`, cambios }, { status: 409 });
    }
    cambios.push(`${actual ? 'actualizado' : 'creado'}: ${nombreInsumo({ nombre: datos.nombre, marca: datos.marca ?? '' })}`);
  }

  revalidatePath('/insumos');
  revalidatePath('/productos/[slug]', 'page');
  revalidatePath('/calculadora');
  revalidatePath('/stock');
  return NextResponse.json({ cambios, items: listarInsumos() });
}
