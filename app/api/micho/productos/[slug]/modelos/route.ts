import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { detalleProducto } from '@/lib/micho/catalogo';
import {
  borrarImpresion,
  CAMPOS_IMPRESION,
  type DatosImpresion,
  ErrorImpresion,
  guardarImpresion,
  impresionesDe,
  leerMinutos,
  parametrosDe3mf,
  resumenImpresion
} from '@/lib/micho/impresion';
import { agrupar, guardarFichaModelo, marcasDe, nombrePieza } from '@/lib/micho/modelos';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ slug: string }> };

/**
 * Every 3D model of the product with its sheet (piece, how many, role,
 * material, colour, note), how it prints on each kind of machine and, for a
 * 3mf project, what the file itself says.
 */
function estado(slug: string) {
  const p = detalleProducto(slug)!;
  const impresiones = impresionesDe(slug);
  const modelos = (agrupar(p.archivos, marcasDe(slug)).find(([g]) => g === 'Modelos 3D')?.[1] ?? []).map((a) => {
    const del3mf = parametrosDe3mf(a.ruta);
    return {
      archivo: a.clave,
      ruta: a.ruta,
      bytes: a.bytes,
      pieza: nombrePieza(a, a),
      cantidad: a.cantidad ?? 1,
      rol: a.rol,
      produccion: a.produccion,
      material: a.material,
      color: a.color,
      nota: a.nota,
      impresiones: (impresiones.get(a.clave) ?? []).map((i) => ({ ...i, resumen: resumenImpresion(i) })),
      del_3mf: del3mf ? { ...del3mf, resumen: resumenImpresion(del3mf) } : null
    };
  });
  return { slug, modelos };
}

export async function GET(_req: Request, { params }: Ctx) {
  const { slug } = await params;
  if (!detalleProducto(slug)) return NextResponse.json({ error: 'producto desconocido' }, { status: 404 });
  return NextResponse.json(estado(slug));
}

type EntradaImpresion = Partial<Record<(typeof CAMPOS_IMPRESION)[number], unknown>> & {
  maquina?: string;
  /** "1:30", "2 h", "45 min": instead of `minutos`. */
  tiempo?: string;
  borrar?: boolean;
};

type Entrada = {
  archivo?: string;
  pieza?: string | null;
  cantidad?: number | null;
  rol?: string | null;
  material?: string | null;
  color?: string | null;
  nota?: string | null;
  impresiones?: EntradaImpresion[];
  /** true: saves what the 3mf says as its row for the machine it is set up for. */
  usar_3mf?: boolean;
};

/**
 * One model, or { modelos: [...] }, each by `archivo` (its path inside the
 * product folder, as GET gives it). Only what is sent changes: the sheet's
 * fields, and `impresiones` by machine ({maquina, capa, paredes, relleno,
 * soportes, boquilla, cama, tiempo, nota…}; {maquina, borrar: true} removes one).
 */
export async function POST(request: Request, { params }: Ctx) {
  const { slug } = await params;
  const p = detalleProducto(slug);
  if (!p) return NextResponse.json({ error: 'producto desconocido' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as (Entrada & { modelos?: Entrada[] }) | null;
  const entradas = Array.isArray(body?.modelos) ? body.modelos : body ? [body] : [];
  if (!entradas.length) return NextResponse.json({ error: 'sin modelos' }, { status: 400 });

  const porClave = new Map(
    (agrupar(p.archivos, marcasDe(slug)).find(([g]) => g === 'Modelos 3D')?.[1] ?? []).map((a) => [a.clave, a])
  );
  const cambios: string[] = [];
  for (const e of entradas) {
    const a = e.archivo ? porClave.get(e.archivo) : undefined;
    if (!a) return NextResponse.json({ error: `no es un modelo 3D de este producto: ${e.archivo}`, cambios }, { status: 400 });
    const ficha = (['pieza', 'cantidad', 'rol', 'material', 'color', 'nota'] as const).filter((k) => e[k] !== undefined);
    if (ficha.length) {
      guardarFichaModelo(slug, a.clave, Object.fromEntries(ficha.map((k) => [k, e[k]])));
      cambios.push(`${a.clave}: ficha (${ficha.join(', ')})`);
    }
    try {
      if (e.usar_3mf) {
        const p3 = parametrosDe3mf(a.ruta);
        const maquina = p3?.maquina ?? p3?.impresora;
        if (!p3 || !maquina) throw new ErrorImpresion(`${a.clave}: no es un proyecto 3mf con ajustes de impresión`);
        const { impresora: _i, maquina: _m, placas: _p, ajustesPorPieza: _a, miniatura: _f, ...campos } = p3;
        guardarImpresion(slug, a.clave, { ...campos, maquina, archivo_listo: a.clave });
        cambios.push(`${a.clave}: parámetros de ${maquina} desde el 3mf`);
      }
      for (const i of e.impresiones ?? []) {
        const maquina = i.maquina?.trim();
        if (!maquina) throw new ErrorImpresion(`${a.clave}: cada impresión lleva \`maquina\``);
        if (i.borrar) {
          const fila = (impresionesDe(slug).get(a.clave) ?? []).find((f) => f.maquina.toLowerCase() === maquina.toLowerCase());
          if (fila) borrarImpresion(fila.id);
          cambios.push(`${a.clave}: sin parámetros de ${maquina}`);
          continue;
        }
        const datos: DatosImpresion = { maquina };
        for (const c of CAMPOS_IMPRESION) if (i[c] !== undefined) (datos as Record<string, unknown>)[c] = i[c];
        if (i.tiempo !== undefined) {
          const min = leerMinutos(i.tiempo);
          if (min === null && i.tiempo) throw new ErrorImpresion(`${a.clave}: "${i.tiempo}" no es un tiempo (1:30, 2 h, 45 min)`);
          datos.minutos = min;
        }
        const fila = guardarImpresion(slug, a.clave, datos);
        cambios.push(`${a.clave}: ${fila.maquina} → ${resumenImpresion(fila) || 'sin datos'}`);
      }
    } catch (err) {
      const status = err instanceof ErrorImpresion ? 400 : 500;
      return NextResponse.json({ error: (err as Error).message, cambios }, { status });
    }
  }
  revalidatePath('/productos/[slug]', 'page');
  return NextResponse.json({ cambios, ...estado(slug) });
}
