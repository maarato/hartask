import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { actualizarInsumo, crearInsumo, listarInsumos, nombreInsumo, type DatosInsumo, type Insumo } from '@/lib/micho/costos';
import {
  aplicarMedidas,
  ErrorInsumo,
  fijarFoto,
  medidasPorInsumo,
  productosPorInsumo,
  stockPorInsumo,
  urlFotoInsumo,
  type EntradaMedida
} from '@/lib/micho/insumos';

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
  /**
   * Measures by name, each with the clearance the printed part needs:
   * {nombre: "Diámetro", valor: 12, holgura: -0.1, fuente: "Probado", nota}. Only
   * what is sent changes; {nombre, borrar: true} removes one.
   */
  medidas?: EntradaMedida[];
  /** A project-relative image already on disk to link as its photo; null unlinks it. */
  foto?: string | null;
};

function sinAcentos(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/** A supply with everything a design or a costing needs: measures, photo, stock and the products that use it. */
function completos(insumos: Insumo[]) {
  const medidas = medidasPorInsumo();
  const stock = stockPorInsumo();
  const productos = productosPorInsumo();
  return insumos.map((i) => ({
    ...i,
    foto_url: urlFotoInsumo(i, 'grande'),
    foto_chica_url: urlFotoInsumo(i, 'chica'),
    medidas: medidas.get(i.id) ?? [],
    stock: stock.get(i.id) ?? null,
    productos: productos.get(i.id) ?? []
  }));
}

/**
 * Every supply with its per-unit price, measures (with the clearance to design
 * with), photo, stock and products. ?q=imán filters by name or brand (accents
 * do not matter), ?tipo=Componente by type.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = sinAcentos(params.get('q')?.trim() ?? '');
  const tipo = sinAcentos(params.get('tipo')?.trim() ?? '');
  const items = listarInsumos().filter(
    (i) => (!q || sinAcentos(nombreInsumo(i)).includes(q)) && (!tipo || sinAcentos(i.tipo) === tipo)
  );
  return NextResponse.json({ items: completos(items) });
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
    let id = actual?.id;
    try {
      if (actual) actualizarInsumo(actual.id, datos);
      else id = crearInsumo(datos).id;
    } catch (err) {
      return NextResponse.json({ error: `${nombre}: ${(err as Error).message}`, cambios }, { status: 409 });
    }
    cambios.push(`${actual ? 'actualizado' : 'creado'}: ${nombreInsumo({ nombre: datos.nombre, marca: datos.marca ?? '' })}`);
    try {
      if (e.foto !== undefined) {
        fijarFoto(id!, e.foto);
        cambios.push(e.foto ? `foto: ${e.foto}` : 'sin foto');
      }
      if (Array.isArray(e.medidas)) cambios.push(...aplicarMedidas(id!, e.medidas));
    } catch (err) {
      const status = err instanceof ErrorInsumo ? 400 : 500;
      return NextResponse.json({ error: `${nombre}: ${(err as Error).message}`, cambios }, { status });
    }
  }

  revalidatePath('/insumos');
  revalidatePath('/productos/[slug]', 'page');
  revalidatePath('/calculadora');
  revalidatePath('/stock');
  return NextResponse.json({ cambios, items: completos(listarInsumos()) });
}
