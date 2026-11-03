'use server';

import { revalidatePath } from 'next/cache';
import {
  actualizarInsumo,
  borrarInsumo,
  borrarPuntoTemp,
  crearInsumo,
  crearInsumosBasicos,
  guardarPuntoTemp,
  guardarUso,
  type DatosInsumo
} from '@/lib/micho/costos';

function text(formData: FormData, field: string): string | null {
  const value = formData.get(field);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

/** A blank price means "not known yet", which is different from $0. */
function numero(formData: FormData, field: string): number | null {
  const raw = text(formData, field)?.replace(/[$\s]/g, '').replace(',', '.');
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function datos(formData: FormData): DatosInsumo | null {
  const nombre = text(formData, 'nombre');
  const unidad = text(formData, 'unidad');
  if (!nombre || !unidad) return null;
  return {
    nombre,
    marca: text(formData, 'marca'),
    unidad,
    tipo: text(formData, 'tipo'),
    precioCompra: numero(formData, 'precio_compra'),
    presentacion: numero(formData, 'presentacion'),
    // Only packaging shows the field; any other supply keeps the weight it had.
    pesoG: formData.has('peso_g') ? numero(formData, 'peso_g') || null : undefined,
    // Blank: the real price is the business one.
    precioReal: formData.has('precio_real') ? numero(formData, 'precio_real') : undefined,
    notas: text(formData, 'notas')
  };
}

/** Prices feed every product's cost, so every page that shows one is refreshed. */
function refrescar(): void {
  revalidatePath('/insumos');
  revalidatePath('/productos');
  revalidatePath('/productos/[slug]', 'page');
  revalidatePath('/micho');
}

export async function crearInsumoAction(formData: FormData): Promise<void> {
  const d = datos(formData);
  if (!d) return;
  try {
    crearInsumo(d);
  } catch {
    // Duplicate name: the unique index already says no, nothing else to do.
  }
  refrescar();
}

export async function actualizarInsumoAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'id'));
  const d = datos(formData);
  if (!id || !d) return;
  try {
    actualizarInsumo(id, d);
  } catch {
    // Renamed onto an existing name: left as it was.
  }
  refrescar();
}

export async function borrarInsumoAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'id'));
  if (id) borrarInsumo(id);
  refrescar();
}

export async function crearBasicosAction(): Promise<void> {
  crearInsumosBasicos();
  refrescar();
}

/** Bed temperature and usage notes; blank clears them. */
export async function guardarUsoAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'id'));
  if (!id) return;
  guardarUso(id, { tempCama: numero(formData, 'temp_cama'), uso: text(formData, 'uso') });
  refrescar();
}

/** A tested speed (mm/s) → nozzle temperature (°C). */
export async function puntoTempAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'id'));
  const velocidad = numero(formData, 'velocidad');
  const boquilla = numero(formData, 'boquilla');
  if (!id || !velocidad || !boquilla) return;
  guardarPuntoTemp(id, velocidad, boquilla);
  refrescar();
}

export async function borrarPuntoTempAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'punto_id'));
  if (id) borrarPuntoTemp(id);
  refrescar();
}
