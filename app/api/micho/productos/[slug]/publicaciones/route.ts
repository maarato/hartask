import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { listarProductos } from '@/lib/micho/catalogo';
import { esPublicacion, marcarPublicacion, PUBLICACIONES, publicacionesDe } from '@/lib/micho/publicaciones';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ slug: string }> };

/** Each place (ml, tienda, cults), whether the product is checked as published there and since when. */
function estado(slug: string) {
  const hechas = publicacionesDe(slug);
  return {
    slug,
    publicaciones: PUBLICACIONES.map((p) => ({
      clave: p.clave,
      nombre: p.nombre,
      publicado: hechas.has(p.clave),
      desde: hechas.get(p.clave) ?? null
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

/** `{ ml: true, cults: false }`: checks or unchecks only the places sent. */
export async function POST(request: Request, { params }: Ctx) {
  const { slug } = await params;
  if (!listarProductos().some((p) => p.slug === slug)) {
    return NextResponse.json({ error: 'producto desconocido' }, { status: 404 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'JSON no válido' }, { status: 400 });
  const errores = Object.entries(body)
    .filter(([clave, valor]) => !esPublicacion(clave) || typeof valor !== 'boolean')
    .map(([clave]) => clave);
  if (errores.length) {
    return NextResponse.json(
      { error: `no válido: ${errores.join(', ')} (claves: ${PUBLICACIONES.map((p) => p.clave).join(', ')}; valor true/false)` },
      { status: 400 }
    );
  }
  for (const [clave, valor] of Object.entries(body)) {
    if (esPublicacion(clave)) marcarPublicacion(slug, clave, valor as boolean);
  }
  revalidatePath('/productos/[slug]', 'page');
  return NextResponse.json(estado(slug));
}
