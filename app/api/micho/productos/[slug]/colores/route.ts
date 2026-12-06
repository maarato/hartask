import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { detalleProducto } from '@/lib/micho/catalogo';
import {
  actualizarForma,
  agregarForma,
  borrarForma,
  type DatosForma,
  formasDe,
  reemplazarFormas,
  sugerenciasDe
} from '@/lib/micho/filamentos';
import { claveArchivo, marcasDe } from '@/lib/micho/modelos';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ slug: string }> };

/** The product's formas (colours each way of printing it needs) and what its 3mf suggest. */
function estado(slug: string) {
  const p = detalleProducto(slug)!;
  const formas = formasDe(slug);
  return { slug, formas, sugerencias: sugerenciasDe(p.archivos, marcasDe(slug), formas) };
}

export async function GET(_req: Request, { params }: Ctx) {
  const { slug } = await params;
  if (!detalleProducto(slug)) return NextResponse.json({ error: 'producto desconocido' }, { status: 404 });
  return NextResponse.json(estado(slug));
}

function datos(o: Record<string, unknown>): DatosForma | string {
  if (!Array.isArray(o.colores) || !o.colores.every((c) => typeof c === 'string')) return 'colores: lista de nombres';
  if (o.archivo !== undefined && o.archivo !== null && typeof o.archivo !== 'string') return 'archivo: texto';
  if (o.nota !== undefined && o.nota !== null && typeof o.nota !== 'string') return 'nota: texto';
  return { colores: o.colores as string[], archivo: (o.archivo as string | null) ?? null, nota: (o.nota as string | null) ?? null };
}

/**
 * `{ formas: [{ colores, archivo?, nota? }] }` replaces them all;
 * `{ colores, archivo?, nota? }` adds one; with `id` it changes that one;
 * `{ borrar: id }` removes one. `archivo` is a 3mf's path inside the product
 * folder ("Produccion/Copos.3mf"); "Cualquiera" is a colour that can be any.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { slug } = await params;
  const p = detalleProducto(slug);
  if (!p) return NextResponse.json({ error: 'producto desconocido' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'JSON no válido' }, { status: 400 });

  const archivos = new Set(p.archivos.map(claveArchivo));
  const revisar = (d: DatosForma | string): string | null =>
    typeof d === 'string' ? d : d.archivo && !archivos.has(d.archivo) ? `archivo no está en la carpeta: ${d.archivo}` : null;

  if (Array.isArray(body.formas)) {
    const lista = body.formas.map((f) => (f && typeof f === 'object' ? datos(f as Record<string, unknown>) : 'forma no válida'));
    const error = lista.map(revisar).find(Boolean);
    if (error) return NextResponse.json({ error }, { status: 400 });
    reemplazarFormas(slug, lista as DatosForma[]);
  } else if (typeof body.borrar === 'number') {
    borrarForma(slug, body.borrar);
  } else {
    const d = datos(body);
    const error = revisar(d);
    if (error) return NextResponse.json({ error }, { status: 400 });
    if (typeof body.id === 'number') actualizarForma(slug, body.id, d as DatosForma);
    else if (!agregarForma(slug, d as DatosForma)) return NextResponse.json({ error: 'sin colores' }, { status: 400 });
  }
  revalidatePath('/productos/[slug]', 'page');
  revalidatePath('/colores');
  return NextResponse.json(estado(slug));
}
