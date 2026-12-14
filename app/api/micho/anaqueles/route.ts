import { NextResponse } from 'next/server';
import {
  actualizarAnaquel,
  agregarFilamento,
  type Anaquel,
  anaquelesConFilamentos,
  buscarAnaquel,
  cambiarFilamento,
  crearAnaquel,
  ErrorAnaquel,
  esOrdenAnaquel,
  esPocoPorcentaje,
  type FilamentoAbierto,
  filamentosAbiertos,
  materialesSugeridos,
  obtenerFilamento,
  ORDENES_ANAQUEL,
  quitarFilamento
} from '@/lib/micho/anaqueles';

export const dynamic = 'force-dynamic';

/**
 * The workshop's filament shelves for agents: the open spools in use now
 * (not the stock of new ones), each with its colour, material and rough share
 * left. POST does what the panel in /maquinas does, in the person's words
 * ("puse un PLA rojo al 50 % en el anaquel 1", "al negro PETG le queda 20 %",
 * "el blanco se acabó").
 */

function sinAcentos(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function filamentoJson(f: FilamentoAbierto) {
  return {
    id: f.id,
    anaquel: f.anaquel,
    color: f.color,
    material: f.material,
    porcentaje: f.porcentaje,
    poco: esPocoPorcentaje(f.porcentaje),
    nota: f.nota
  };
}

function coincide(f: FilamentoAbierto, filtro: { color?: string | null; material?: string | null }): boolean {
  if (filtro.color && !sinAcentos(f.color).includes(sinAcentos(filtro.color))) return false;
  if (filtro.material && !sinAcentos(f.material).includes(sinAcentos(filtro.material))) return false;
  return true;
}

/**
 * `?orden=color|material|queda` (color by default); `?color=rojo` and
 * `?material=pla` keep only the ones whose name contains it.
 */
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams;
  const pedido = q.get('orden');
  const orden = esOrdenAnaquel(pedido) ? pedido : 'color';
  const filtro = { color: q.get('color'), material: q.get('material') };
  return NextResponse.json({
    orden,
    ordenes: ORDENES_ANAQUEL,
    anaqueles: anaquelesConFilamentos(orden).map((a) => ({
      id: a.id,
      nombre: a.nombre,
      nota: a.nota,
      filamentos: a.filamentos.filter((f) => coincide(f, filtro)).map(filamentoJson)
    })),
    materiales: materialesSugeridos()
  });
}

type Cuerpo = {
  accion?: string;
  id?: number | string;
  anaquel?: string | number;
  color?: string;
  material?: string;
  porcentaje?: number | string;
  nota?: string | null;
  nombre?: string;
};

const ACCIONES = ['agregar', 'cambiar', 'quitar', 'nuevo_anaquel', 'editar_anaquel'];

/**
 * The filament a change means: by id, or the only one that matches the
 * colour (and material and shelf, when given). Otherwise the error lists the
 * candidates, so the question can be asked back.
 */
function buscarFilamento(b: Cuerpo): FilamentoAbierto {
  if (b.id !== undefined && b.id !== null && b.id !== '') {
    const f = obtenerFilamento(Number(b.id));
    if (!f) throw new ErrorAnaquel(`No hay filamento ${b.id} en los anaqueles`);
    return f;
  }
  if (!b.color && !b.material) throw new ErrorAnaquel('Falta id, o el color (y material) del filamento');
  const anaquel: Anaquel | null = b.anaquel !== undefined && b.anaquel !== '' ? buscarAnaquel(b.anaquel) : null;
  const parecidos = filamentosAbiertos('color').filter(
    (f) => coincide(f, { color: b.color, material: b.material }) && (!anaquel || f.anaquel_id === anaquel.id)
  );
  // "PLA" means PLA when there is one, not also PLA Silk.
  const exactos = parecidos.filter(
    (f) =>
      (!b.color || sinAcentos(f.color) === sinAcentos(b.color)) &&
      (!b.material || sinAcentos(f.material) === sinAcentos(b.material))
  );
  const candidatos = exactos.length ? exactos : parecidos;
  if (candidatos.length === 1) return candidatos[0];
  const que = [b.color, b.material].filter(Boolean).join(' ');
  if (!candidatos.length) throw new ErrorAnaquel(`No hay ${que} en los anaqueles`);
  const lista = candidatos.map((f) => `${f.id}: ${f.color} ${f.material} ${f.porcentaje} % (${f.anaquel})`).join('; ');
  throw new ErrorAnaquel(`Hay varios ${que}: ${lista}. Manda el id`);
}

/**
 * { accion, ... }
 *
 * - agregar: { anaquel ("1", "Anaquel 2" o id), color, material, porcentaje, nota? }
 * - cambiar: { id (o color/material/anaquel que lo distingan), porcentaje?, color?,
 *   material?, anaquel? (lo mueve), nota? }
 * - quitar: { id o color/material/anaquel } se acabó o se cargó en una máquina
 * - nuevo_anaquel: { nombre, nota? }
 * - editar_anaquel: { anaquel, nombre?, nota? } (nota null la borra)
 */
export async function POST(request: Request) {
  const b = (await request.json().catch(() => null)) as Cuerpo | null;
  if (!b?.accion || !ACCIONES.includes(b.accion)) {
    return NextResponse.json({ error: `accion: ${ACCIONES.join(', ')}` }, { status: 400 });
  }
  try {
    if (b.accion === 'agregar') {
      if (b.porcentaje === undefined || b.porcentaje === null || b.porcentaje === '') {
        throw new ErrorAnaquel('Falta porcentaje (lo que le queda, de 0 a 100)');
      }
      const f = agregarFilamento({
        anaquelId: buscarAnaquel(b.anaquel).id,
        color: b.color ?? '',
        material: b.material ?? '',
        porcentaje: b.porcentaje,
        nota: b.nota
      });
      return NextResponse.json({ filamento: filamentoJson(f) }, { status: 201 });
    }
    if (b.accion === 'cambiar') {
      const actual = buscarFilamento(b);
      const f = cambiarFilamento(actual.id, {
        porcentaje: b.porcentaje ?? undefined,
        // Without an id, colour, material and shelf only say which one it is.
        ...(b.id !== undefined
          ? {
              color: b.color,
              material: b.material,
              anaquelId: b.anaquel !== undefined ? buscarAnaquel(b.anaquel).id : undefined
            }
          : {}),
        nota: b.nota
      });
      return NextResponse.json({ filamento: filamentoJson(f) });
    }
    if (b.accion === 'quitar') {
      return NextResponse.json({ quitado: filamentoJson(quitarFilamento(buscarFilamento(b).id)) });
    }
    if (b.accion === 'nuevo_anaquel') {
      const a = crearAnaquel(b.nombre ?? '', b.nota);
      return NextResponse.json({ anaquel: a }, { status: 201 });
    }
    const a = buscarAnaquel(b.anaquel);
    return NextResponse.json({ anaquel: actualizarAnaquel(a.id, { nombre: b.nombre, nota: b.nota }) });
  } catch (e) {
    if (e instanceof ErrorAnaquel) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
