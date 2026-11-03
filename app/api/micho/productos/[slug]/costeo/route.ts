import { existsSync } from 'node:fs';
import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { listarProductos, rutaDeProducto } from '@/lib/micho/catalogo';
import { agregarLinea, borrarLinea, costeoDe, listarInsumos, mismaVariante, nombreInsumo } from '@/lib/micho/costos';
import { pesoPaquete } from '@/lib/micho/medidas';
import { marcarArchivo } from '@/lib/micho/modelos';
import {
  enviosDe,
  fijarEnvio,
  fijarPrecio,
  guardarPaquete,
  listarCanales,
  type Paquete,
  paqueteDe,
  preciosDe
} from '@/lib/micho/precios';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ slug: string }> };

type Body = {
  lineas?: {
    insumo?: string;
    insumo_id?: number;
    cantidad?: number;
    color?: string | null;
    nota?: string | null;
    variante?: string | null;
  }[];
  precios?: { canal?: string; canal_id?: number; variante?: string | null; precio?: number | null; envio?: number | null }[];
  archivos?: { archivo?: string; rol?: string | null; nota?: string | null }[];
  /** Grams: the product unpacked, and the package as weighed packed (null: the product plus its box). */
  paquete?: { peso_producto_g?: number | null; peso_g?: number | null; medidas?: string | null };
};

/**
 * The product's costing and, per channel, its rates with this product's price
 * and shipping; with variants, each one's cost and price per channel too; and
 * its package, with what it weighs.
 */
function estado(slug: string) {
  const costeo = costeoDe(slug);
  const precios = preciosDe(slug);
  const envios = enviosDe(slug);
  const canales = listarCanales();
  return {
    slug,
    costeo,
    paquete: { ...paqueteDe(slug), peso: pesoPaquete(slug) },
    canales: canales.map((c) => ({
      ...c,
      precio: precios.get(c.id) ?? null,
      envio_producto: envios.get(c.id) ?? null
    })),
    variantes: (costeo?.variantes ?? []).map((v) => {
      const suyos = preciosDe(slug, v.nombre);
      return {
        nombre: v.nombre,
        total: v.total,
        total_real: v.total_real,
        completo: v.completo,
        precios: canales.filter((c) => suyos.has(c.id)).map((c) => ({ canal: c.nombre, precio: suyos.get(c.id)! }))
      };
    })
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
 * A line replaces the product's line for that same supply and variant, so
 * sending it again does not count it twice (cantidad 0 removes it); `variante`
 * makes it a line only that variant takes. A price sets that channel's price,
 * for one variant when `variante` is sent (one the product has, or gets in this
 * same request), and its shipping when `envio` is sent (null: the channel's
 * usual one).
 * A file gets its mark ("Se fabrica"...). `paquete` changes only the fields
 * sent (null clears one). Everything is checked before anything is written.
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
    return {
      insumoId: insumo?.id ?? 0,
      cantidad: l.cantidad ?? 0,
      color: l.color ?? null,
      nota: l.nota ?? null,
      variante: l.variante?.trim() || null
    };
  });
  // Variants it has, plus the ones this request adds, in their first spelling.
  const conVariante = [
    ...(costeoDe(slug)?.variantes.map((v) => v.nombre) ?? []),
    ...lineas.filter((l) => l.variante && l.cantidad > 0).map((l) => l.variante!)
  ];
  const variante = (nombre: string | null | undefined) => conVariante.find((n) => mismaVariante(n, nombre)) ?? null;
  const canales = listarCanales();
  const precios = (body.precios ?? []).map((p) => {
    const canal = canales.find((c) => c.id === p.canal_id || c.nombre === p.canal?.trim());
    if (!canal) errores.push(`canal desconocido: ${p.canal ?? p.canal_id}`);
    const v = p.variante?.trim() ? variante(p.variante) : null;
    if (p.variante?.trim() && !v) errores.push(`variante desconocida: ${p.variante} (no hay líneas con esa variante)`);
    return { canalId: canal?.id ?? 0, variante: v, precio: p.precio ?? null, envio: p.envio };
  });
  const archivos = (body.archivos ?? []).map((a) => {
    const archivo = a.archivo?.trim().replace(/\\/g, '/') ?? '';
    const abs = archivo && producto.carpeta ? rutaDeProducto(`${producto.carpeta}/${archivo}`) : null;
    if (!abs || !existsSync(abs)) errores.push(`no existe en ${producto.carpeta}: ${archivo}`);
    return { archivo, rol: a.rol ?? null, nota: a.nota ?? null };
  });
  const paquete: Partial<Paquete> = {};
  for (const campo of ['peso_producto_g', 'peso_g'] as const) {
    const v = body.paquete?.[campo];
    if (v === undefined) continue;
    if (v !== null && !(typeof v === 'number' && v > 0)) errores.push(`paquete.${campo} no válido`);
    paquete[campo] = v;
  }
  if (body.paquete?.medidas !== undefined) paquete.medidas = body.paquete.medidas;
  if (errores.length) return NextResponse.json({ error: errores.join('; ') }, { status: 400 });

  const actuales = costeoDe(slug)?.lineas ?? [];
  for (const l of lineas) {
    const v = l.variante ? variante(l.variante) ?? l.variante : null;
    for (const vieja of actuales.filter((a) => a.insumo_id === l.insumoId && mismaVariante(a.variante, v))) borrarLinea(vieja.id);
    if (l.cantidad > 0) agregarLinea(slug, { ...l, variante: v });
  }
  for (const p of precios) {
    fijarPrecio(slug, p.canalId, p.precio !== null && p.precio > 0 ? p.precio : null, p.variante);
    // Left out: shipping stays as it was. 0 is a real answer (the buyer pays).
    if (p.envio !== undefined) fijarEnvio(slug, p.canalId, p.envio !== null && p.envio >= 0 ? p.envio : null);
  }
  for (const a of archivos) marcarArchivo(slug, a.archivo, { rol: a.rol, nota: a.nota });
  if (Object.keys(paquete).length) guardarPaquete(slug, paquete);

  revalidatePath('/productos');
  revalidatePath('/productos/[slug]', 'page');
  revalidatePath('/calculadora');
  revalidatePath('/stock');
  return NextResponse.json(estado(slug));
}
