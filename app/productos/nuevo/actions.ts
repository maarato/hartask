'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { updateTask } from '@/lib/hartask/repositories/tasks';
import { crearProducto, ESTADOS, type Estado } from '@/lib/micho/catalogo';
import { asegurarFicha } from '@/lib/micho/fichas';
import { ideaHechaProducto } from '@/lib/micho/ideas';

function text(formData: FormData, field: string): string | null {
  const value = formData.get(field);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

/**
 * Creates the product, its folder and its ficha, and opens it. Notes the
 * state's table has no column for become what comes next in the ficha. On a
 * refusal the form comes back filled in, with the reason.
 */
export async function crearProductoAction(formData: FormData): Promise<void> {
  const estado = text(formData, 'estado');
  // The main category goes first: it is the one the folder follows.
  const principal = text(formData, 'principal');
  const otras = formData.getAll('otras').filter((o): o is string => typeof o === 'string' && o !== principal);
  const datos = {
    nombre: text(formData, 'nombre') ?? '',
    estado: (ESTADOS as readonly string[]).includes(estado ?? '') ? (estado as Estado) : 'Prototipo',
    tecnica: [principal, ...otras].filter(Boolean).join(', '),
    categoria: text(formData, 'categoria'),
    notas: text(formData, 'notas')
  };

  // The idea from /ideas this product comes from, if any.
  const idea = text(formData, 'idea');

  let slug: string;
  let carpeta: string | null = null;
  try {
    const { producto, notasSinLugar } = crearProducto(datos);
    slug = producto.slug!;
    carpeta = producto.carpeta;
    const ficha = asegurarFicha(slug, producto.nombre);
    if (notasSinLugar) updateTask(ficha.id, { nextAction: datos.notas });
  } catch (e) {
    const q = new URLSearchParams({
      error: e instanceof Error ? e.message : String(e),
      nombre: datos.nombre,
      estado: datos.estado,
      tecnica: datos.tecnica,
      categoria: datos.categoria ?? '',
      notas: datos.notas ?? '',
      ...(idea ? { idea } : {})
    });
    redirect(`/productos/nuevo?${q}`);
  }
  if (idea && carpeta) {
    // The product exists by now: an idea that changed meanwhile only stays open.
    try {
      ideaHechaProducto(idea, carpeta);
    } catch {
      // Nothing to undo; the idea can be closed by hand on /ideas.
    }
    revalidatePath('/ideas');
  }
  revalidatePath('/productos', 'layout');
  revalidatePath('/micho');
  revalidatePath('/tasks');
  redirect(`/productos/${slug}`);
}
