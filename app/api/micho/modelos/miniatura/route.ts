import { NextResponse } from 'next/server';
import { ErrorImpresion, guardarMiniaturaModelo, miniaturaModelo } from '@/lib/micho/impresion';

export const dynamic = 'force-dynamic';

/**
 * The picture of a product's model for its card: ?ruta=<project-relative
 * path>. A 3mf's plate thumbnail, or the snapshot the 3D viewer took of an STL
 * or OBJ; 404 while it has none. The page adds &v=… tied to the file's size
 * and date, so a changed model never shows an old picture.
 */
export async function GET(request: Request) {
  const ruta = new URL(request.url).searchParams.get('ruta') ?? '';
  const png = ruta ? miniaturaModelo(ruta) : null;
  if (!png) return NextResponse.json({ error: 'sin imagen' }, { status: 404 });
  return new NextResponse(new Uint8Array(png), {
    headers: { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=604800' }
  });
}

/** {ruta, png: "data:image/png;base64,…"}: the 3D viewer keeps what it drew as the model's picture. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { ruta?: string; png?: string } | null;
  const datos = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(body?.png ?? '')?.[1];
  if (!body?.ruta || !datos) return NextResponse.json({ error: 'faltan `ruta` y `png`' }, { status: 400 });
  try {
    guardarMiniaturaModelo(body.ruta, Buffer.from(datos, 'base64'));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: err instanceof ErrorImpresion ? 400 : 500 });
  }
  return NextResponse.json({ ok: true });
}
