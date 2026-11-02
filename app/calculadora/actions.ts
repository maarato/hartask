'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { listarProductos } from '@/lib/micho/catalogo';
import { ajustes, aNumero, fijarManoObra, guardarAjustes, guardarEnProducto, leerEntrada } from '@/lib/micho/calculadora';
import { fijarPrecio, listarCanales } from '@/lib/micho/precios';

function text(formData: FormData, field: string): string | null {
  const value = formData.get(field);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

/** A setting: blank or negative means not known yet. */
function noNegativo(formData: FormData, field: string): number | null {
  const n = aNumero(text(formData, field));
  return n !== null && n >= 0 ? n : null;
}

/** kWh price, labour per hour and the default failure and offcut percentages. */
export async function ajustesAction(formData: FormData): Promise<void> {
  guardarAjustes({
    precioKwh: noNegativo(formData, 'precio_kwh'),
    fallas3d: noNegativo(formData, 'fallas_3d'),
    fallasLaser: noNegativo(formData, 'fallas_laser'),
    mermaLaser: noNegativo(formData, 'merma_laser')
  });
  fijarManoObra(noNegativo(formData, 'mano_obra'));
  revalidatePath('/calculadora');
  revalidatePath('/insumos');
  revalidatePath('/maquinas', 'layout');
  revalidatePath('/productos', 'layout');
}

/**
 * Saves the calculation the form carries (its query string, `q`) as a
 * product's costing and opens the product. The product must exist in the
 * catalogue.
 */
export async function guardarEnProductoAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  if (!slug || !listarProductos().some((p) => p.slug === slug)) return;
  const params = Object.fromEntries(new URLSearchParams(text(formData, 'q') ?? ''));
  guardarEnProducto(slug, leerEntrada(params, ajustes()), formData.get('reemplazar') === 'on');
  revalidatePath('/productos', 'layout');
  revalidatePath('/insumos');
  revalidatePath('/micho');
  redirect(`/productos/${slug}`);
}

/** From the utility tab: the price tried there becomes the product's (or its variant's) price on that channel. */
export async function guardarPrecioAction(formData: FormData): Promise<void> {
  const slug = text(formData, 'slug');
  const canalId = Number(text(formData, 'canal_id'));
  const precio = aNumero(text(formData, 'precio'));
  if (!slug || !listarProductos().some((p) => p.slug === slug)) return;
  if (!listarCanales().some((c) => c.id === canalId) || precio === null || precio <= 0) return;
  fijarPrecio(slug, canalId, precio, text(formData, 'variante'));
  revalidatePath('/calculadora');
  revalidatePath('/productos', 'layout');
  revalidatePath('/micho');
}
