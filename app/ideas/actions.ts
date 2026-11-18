'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { agregarIdea, anotarIdea, cerrarIdea, editarIdea } from '@/lib/micho/ideas';

function text(formData: FormData, field: string): string | null {
  const value = formData.get(field);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

/** Back to the page the form was on, filters included, with a message when something failed. */
function volver(formData: FormData, extra: Record<string, string> = {}): never {
  const desde = text(formData, 'volver');
  const base = desde?.startsWith('/ideas') ? desde : '/ideas';
  const [ruta, qs] = base.split('?');
  const params = new URLSearchParams(qs);
  params.delete('error');
  params.delete('nueva');
  for (const [k, v] of Object.entries(extra)) params.set(k, v);
  const final = params.toString();
  revalidatePath('/ideas');
  redirect(`${ruta}${final ? `?${final}` : ''}${extra.nueva ? `#idea-${extra.nueva}` : ''}`);
}

function mensaje(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export async function agregarIdeaAction(formData: FormData): Promise<void> {
  let id: string;
  try {
    id = agregarIdea({ titulo: text(formData, 'titulo') ?? '', tecnica: text(formData, 'tecnica'), nota: text(formData, 'nota') });
  } catch (e) {
    volver(formData, { error: mensaje(e) });
  }
  volver(formData, { nueva: id });
}

export async function cerrarIdeaAction(formData: FormData): Promise<void> {
  const id = text(formData, 'id');
  if (!id) return;
  try {
    cerrarIdea(id, text(formData, 'cerrar') === '1');
  } catch (e) {
    volver(formData, { error: mensaje(e) });
  }
  revalidatePath('/ideas');
}

/** New name and technique; the reference and notes on the line stay. */
export async function editarIdeaAction(formData: FormData): Promise<void> {
  const id = text(formData, 'id');
  if (!id) return;
  let nuevo: string;
  try {
    nuevo = editarIdea(id, { titulo: text(formData, 'titulo') ?? '', tecnica: text(formData, 'tecnica') });
  } catch (e) {
    volver(formData, { error: mensaje(e) });
  }
  volver(formData, { nueva: nuevo });
}

export async function anotarIdeaAction(formData: FormData): Promise<void> {
  const id = text(formData, 'id');
  if (!id) return;
  let nuevo: string;
  try {
    nuevo = anotarIdea(id, text(formData, 'nota') ?? '');
  } catch (e) {
    volver(formData, { error: mensaje(e) });
  }
  volver(formData, { nueva: nuevo });
}
