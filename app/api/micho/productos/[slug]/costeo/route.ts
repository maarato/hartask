import { existsSync } from 'node:fs';
import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { listarProductos, rutaDeProducto } from '@/lib/micho/catalogo';
import { agregarLinea, borrarLinea, costeoDe, listarInsumos, nombreInsumo } from '@/lib/micho/costos';
import { marcarArchivo } from '@/lib/micho/modelos';
import { enviosDe, fijarEnvio, fijarPrecio, listarCanales, preciosDe } from '@/lib/micho/precios';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ slug: string }> };

type Body = {
  lineas?: { insumo?: string; insumo_id?: number; cantidad?: number; color?: string | null; nota?: string | null }[];
  precios?: { canal?: string; canal_id?: number; precio?: number | null; envio?: number | null }[];
  archivos?: { archivo?: string; rol?: string | null; nota?: string | null }[];
};

/** The product's costing and, per channel, its rates with this product's price and shipping. */
function estado(slug: string) {
  const precios = preciosDe(slug);
  const envios = enviosDe(slug);
  return {
    slug,
    costeo: costeoDe(slug),
    canales: listarCanales().map((c) => ({
      ...c,
      precio: precios.get(c.id) ?? null,
      envio_producto: envios.get(c.id) ?? null
    }))
  };
}

export async function GET(_req: Request, { params }: Ctx) {
  const { slug } = await params;
  if (!listarProductos().some((p) => p.slug === slug)) {
    return NextResponse.json({ error: 'producto desconocido' }, { status: 404 });
  }
  return NextResponse.json(estado(slug));
}

/**
 * Writes what an agent worked out about a product, as the forms on its page do.
 * A line replaces the product's line for that same supply, so sending it again
 * does not count it twice (cantidad 0 removes it). A price sets that channel's
 * price, and its shipping when `envio` is sent (null: the channel's usual one).
 * A file gets its mark ("Se fabrica"...). Everything is checked before anything
 * is written.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { slug } = await params;
  const producto = listarProductos().find((p) => p.slug === slug);
  if (!producto) return NextResponse.json({ error: 'producto desconocido' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as Body | null;
  if (!body) return NextResponse.json({ error: 'JSON no válido' }, { status: 400 });

  const errores: string[] = [];
  const insumos = listarInsumos();
  const lineas = (body.lineas ?? []).map((l) => {
    const nombre = l.insumo?.trim();
    const insumo = insumos.find((i) => i.id === l.insumo_id || nombreInsumo(i) === nombre || i.nombre === nombre);
    if (!insumo) errores.push(`insumo desconocido: ${nombre ?? l.insumo_id}`);
    if (typeof l.cantidad !== 'number' || !(l.cantidad >= 0)) errores.push(`cantidad no válida para ${nombre ?? l.insumo_id}`);
    return { insumoId: insumo?.id ?? 0, cantidad: l.cantidad ?? 0, color: l.color ?? null, nota: l.nota ?? null };
  });
  const canales = listarCanales();
  const precios = (body.precios ?? []).map((p) => {
    const canal = canales.find((c) => c.id === p.canal_id || c.nombre === p.canal?.trim());
    if (!canal) errores.push(`canal desconocido: ${p.canal ?? p.canal_id}`);
    return { canalId: canal?.id ?? 0, precio: p.precio ?? null, envio: p.envio };
  });
  const archivos = (body.archivos ?? []).map((a) => {
    const archivo = a.archivo?.trim().replace(/\\/g, '/') ?? '';
    const abs = archivo && producto.carpeta ? rutaDeProducto(`${producto.carpeta}/${archivo}`) : null;
    if (!abs || !existsSync(abs)) errores.push(`no existe en ${producto.carpeta}: ${archivo}`);
    return { archivo, rol: a.rol ?? null, nota: a.nota ?? null };
  });
  if (errores.length) return NextResponse.json({ error: errores.join('; ') }, { status: 400 });

  const actuales = costeoDe(slug)?.lineas ?? [];
  for (const l of lineas) {
    for (const vieja of actuales.filter((a) => a.insumo_id === l.insumoId)) borrarLinea(vieja.id);
    if (l.cantidad > 0) agregarLinea(slug, l);
  }
  for (const p of precios) {
    fijarPrecio(slug, p.canalId, p.precio !== null && p.precio > 0 ? p.precio : null);
    // Left out: shipping stays as it was. 0 is a real answer (the buyer pays).
    if (p.envio !== undefined) fijarEnvio(slug, p.canalId, p.envio !== null && p.envio >= 0 ? p.envio : null);
  }
  for (const a of archivos) marcarArchivo(slug, a.archivo, { rol: a.rol, nota: a.nota });

  revalidatePath('/productos');
  revalidatePath('/productos/[slug]', 'page');
  revalidatePath('/calculadora');
  revalidatePath('/stock');
  return NextResponse.json(estado(slug));
}
