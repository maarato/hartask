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
import { borrarMedida, guardarMedida, leerHolgura, leerMide } from '@/lib/micho/insumos';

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

/**
 * A measure of a supply: "Diámetro" 12 mm with −0.1 of clearance. "Mide" takes
 * a range too ("20.8-21.5"); a blank clearance means it is not known yet.
 * Typing mistakes are left as they were, like every other form here.
 */
export async function guardarMedidaAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'id'));
  const mide = leerMide(text(formData, 'mide'));
  const holgura = leerHolgura(text(formData, 'holgura'));
  const nombre = text(formData, 'nombre');
  if (!id || !mide || !nombre || holgura === null) return;
  try {
    guardarMedida(id, {
      id: Number(text(formData, 'medida_id')) || null,
      nombre,
      valor: mide.valor,
      valorMax: mide.valorMax,
      unidad: text(formData, 'unidad'),
      holgura: holgura ?? null,
      fuente: text(formData, 'fuente'),
      nota: text(formData, 'nota')
    });
  } catch {
    // Renamed onto a measure it already has: left as it was.
  }
  revalidatePath('/insumos');
}

export async function borrarMedidaAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'medida_id'));
  if (id) borrarMedida(id);
  revalidatePath('/insumos');
}
