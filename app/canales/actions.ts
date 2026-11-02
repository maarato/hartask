'use server';

import { revalidatePath } from 'next/cache';
import {
  actualizarCanal,
  borrarCanal,
  crearCanal,
  crearCanalesBasicos,
  fijarGananciaObjetivo,
  moverCanal,
  type DatosCanal
} from '@/lib/micho/precios';

function text(formData: FormData, field: string): string | null {
  const value = formData.get(field);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

/** Blank means "not known yet", which is different from 0. */
function numero(formData: FormData, field: string): number | null {
  const raw = text(formData, field)?.replace(/[$%\s]/g, '').replace(',', '.');
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Only a web address: the link is rendered, so nothing else may reach an href. */
function liga(formData: FormData, field: string): string | null {
  const url = text(formData, field);
  return url && /^https?:\/\//i.test(url) ? url : null;
}

function datos(formData: FormData): DatosCanal | null {
  const nombre = text(formData, 'nombre');
  if (!nombre) return null;
  return {
    nombre,
    comision_pct: numero(formData, 'comision_pct'),
    cargo_fijo: numero(formData, 'cargo_fijo'),
    envio: numero(formData, 'envio'),
    retencion_isr_pct: numero(formData, 'retencion_isr_pct'),
    retencion_iva_pct: numero(formData, 'retencion_iva_pct'),
    simulador_url: liga(formData, 'simulador_url'),
    notas: text(formData, 'notas')
  };
}

/** Rates feed every product's price table. */
function refrescar(): void {
  revalidatePath('/canales');
  revalidatePath('/calculadora');
  revalidatePath('/productos');
  revalidatePath('/productos/[slug]', 'page');
  revalidatePath('/micho');
}

export async function crearCanalAction(formData: FormData): Promise<void> {
  const d = datos(formData);
  if (!d) return;
  try {
    crearCanal(d);
  } catch {
    // Duplicate name: the unique index already refused it.
  }
  refrescar();
}

export async function actualizarCanalAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'id'));
  const d = datos(formData);
  if (!id || !d) return;
  try {
    actualizarCanal(id, d);
  } catch {
    // Renamed onto an existing name: left as it was.
  }
  refrescar();
}

/** Needs the confirmation box: the prices set for this channel go with it. */
export async function borrarCanalAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'id'));
  if (!id || formData.get('confirmar') !== 'on') return;
  borrarCanal(id);
  refrescar();
}

export async function moverCanalAction(formData: FormData): Promise<void> {
  const id = Number(text(formData, 'id'));
  const direccion = Number(text(formData, 'direccion'));
  if (!id || (direccion !== -1 && direccion !== 1)) return;
  moverCanal(id, direccion);
  refrescar();
}

export async function crearCanalesBasicosAction(): Promise<void> {
  crearCanalesBasicos();
  refrescar();
}

/** The profit each sale should leave: a fixed amount plus a share of the cost. Both are needed. */
export async function gananciaAction(formData: FormData): Promise<void> {
  const fija = numero(formData, 'fija');
  const pctCosto = numero(formData, 'pct_costo');
  if (fija === null || pctCosto === null) return;
  fijarGananciaObjetivo({ fija, pctCosto });
  refrescar();
}
