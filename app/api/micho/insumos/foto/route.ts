import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db/client';
import { ErrorInsumo, fijarFoto, guardarFotoSubida, rutaFoto, TIPOS_FOTO } from '@/lib/micho/insumos';

export const dynamic = 'force-dynamic';

/** A phone photo is 3 to 12 MB; the page shrinks it first, this is only the ceiling. */
const MAXIMO = 15 * 1024 * 1024;

function fotoDe(id: number): string | null {
  const fila = getDb().prepare(`SELECT foto FROM micho_insumos WHERE id = ?`).get(id) as { foto: string | null } | undefined;
  return fila?.foto ?? null;
}

/** The supply's photo: ?id=25. The page adds &v=… so a new photo is never served from cache. */
export async function GET(request: Request) {
  const id = Number(new URL(request.url).searchParams.get('id'));
  const abs = rutaFoto(id ? fotoDe(id) : null);
  if (!abs) return NextResponse.json({ error: 'sin foto' }, { status: 404 });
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

/** JPEG, PNG or WebP by their first bytes, so a renamed file cannot pass as an image. */
function formato(b: Buffer): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return '.webp';
  return null;
}

/**
 * Upright, at most 900 px and JPEG: a thumbnail on a card does not need the
 * phone's 12 MP. Without sharp the image is kept as it came.
 */
async function normalizar(b: Buffer): Promise<{ bytes: Buffer; ext: string }> {
  try {
    const sharp = (await import('sharp')).default;
    const bytes = await sharp(b).rotate().resize(900, 900, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 84 }).toBuffer();
    return { bytes, ext: '.jpg' };
  } catch {
    const ext = formato(b);
    if (!ext) throw new ErrorInsumo('No pude leer esa imagen: usa una foto JPG o PNG');
    return { bytes: b, ext };
  }
}

/**
 * Multipart: id + foto (the image) saves it in Taller/Insumos/Fotos and links
 * it; id + quitar=1 unlinks the photo (the file stays on disk).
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
      if (archivo.size > MAXIMO) return NextResponse.json({ error: 'la foto pesa más de 15 MB' }, { status: 413 });
      const { bytes, ext } = await normalizar(Buffer.from(await archivo.arrayBuffer()));
      guardarFotoSubida(id, bytes, ext);
    }
  } catch (err) {
    const status = err instanceof ErrorInsumo ? 400 : 500;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
  revalidatePath('/insumos');
  return NextResponse.json({ ok: true, foto: fotoDe(id) });
}
