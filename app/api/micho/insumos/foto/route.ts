import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db/client';
import {
  ErrorInsumo,
  fijarFoto,
  fotoGrande,
  guardarFotoSubida,
  hacerMiniatura,
  miniaturaDe,
  rutaFoto,
  TIPOS_FOTO
} from '@/lib/micho/insumos';

export const dynamic = 'force-dynamic';

/** A phone photo is 3 to 12 MB; bigger ones the page turns into a JPEG first. */
const MAXIMO = 25 * 1024 * 1024;

function fotoDe(id: number): string | null {
  const fila = getDb().prepare(`SELECT foto FROM micho_insumos WHERE id = ?`).get(id) as { foto: string | null } | undefined;
  return fila?.foto ?? null;
}

/**
 * The supply's photo: ?id=25 the full-size one, ?id=25&tam=chica its
 * thumbnail (made the first time it is asked for). The page adds &v=… so a new
 * photo is never served from cache.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = Number(params.get('id'));
  const foto = id ? fotoDe(id) : null;
  const grande = rutaFoto(foto);
  if (!foto || !grande) return NextResponse.json({ error: 'sin foto' }, { status: 404 });
  const abs = (params.get('tam') === 'chica' ? await miniaturaDe(foto) : null) ?? grande;
  try {
    if (!statSync(abs).isFile()) throw new Error();
  } catch {
    return NextResponse.json({ error: 'no encontrada' }, { status: 404 });
  }
  return new NextResponse(readFileSync(abs), {
    headers: {
      'Content-Type': TIPOS_FOTO[extname(abs).toLowerCase()],
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=604800'
    }
  });
}

/**
 * Multipart: id + foto (the image) keeps it as it came in Taller/Insumos/Fotos,
 * with its thumbnail, and links it; id + quitar=1 unlinks the photo (the files
 * stay on disk).
 */
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const id = Number(form?.get('id'));
  if (!form || !id || !getDb().prepare(`SELECT 1 FROM micho_insumos WHERE id = ?`).get(id)) {
    return NextResponse.json({ error: 'falta el insumo (`id`)' }, { status: 400 });
  }
  try {
    if (form.get('quitar')) {
      fijarFoto(id, null);
    } else {
      const archivo = form.get('foto');
      if (!(archivo instanceof Blob) || !archivo.size) return NextResponse.json({ error: 'falta la foto' }, { status: 400 });
      if (archivo.size > MAXIMO) return NextResponse.json({ error: 'la foto pesa más de 25 MB' }, { status: 413 });
      const { bytes, ext } = await fotoGrande(Buffer.from(await archivo.arrayBuffer()));
      guardarFotoSubida(id, bytes, ext, await hacerMiniatura(bytes));
    }
  } catch (err) {
    const status = err instanceof ErrorInsumo ? 400 : 500;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
  revalidatePath('/insumos');
  return NextResponse.json({ ok: true, foto: fotoDe(id) });
}
