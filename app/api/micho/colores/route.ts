import { NextResponse } from 'next/server';
import { buscarPorColores, coloresDeMaquina, type Resultado } from '@/lib/micho/filamentos';
import { obtenerMaquina } from '@/lib/micho/maquinas';

export const dynamic = 'force-dynamic';

function resumen(r: Resultado) {
  return {
    slug: r.producto.slug,
    nombre: r.producto.nombre,
    estado: r.producto.estado,
    formas: r.formas.map((e) => ({
      colores: e.forma.colores,
      archivo: e.forma.archivo,
      nota: e.forma.nota,
      faltan: e.faltan,
      usa: e.usa
    }))
  };
}

/**
 * What can be printed with some colours: `?colores=Blanco,Amarillo,Rojo,Negro`
 * (or `c=` repeated), or `?maquina=<slug>` for what that machine has loaded.
 * `se_puede`: every colour is there; `falta_uno`: multicolour products one
 * colour short, only with 3 or more colours; `sin_colores`: products that take
 * filament and have no colours yet, so the search cannot see them.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const slug = url.searchParams.get('maquina');
  const maquina = slug ? obtenerMaquina(slug) : null;
  if (slug && !maquina) return NextResponse.json({ error: 'máquina desconocida' }, { status: 404 });
  const escritos = [...url.searchParams.getAll('colores').flatMap((c) => c.split(',')), ...url.searchParams.getAll('c')];
  const cargados = escritos.map((c) => c.trim()).filter(Boolean);
  const r = buscarPorColores(cargados.length ? cargados : maquina ? coloresDeMaquina(maquina) : []);
  return NextResponse.json({
    maquina: maquina ? { slug: maquina.slug, nombre: maquina.nombre } : null,
    cargados: r.cargados,
    se_puede: r.sePuede.map(resumen),
    falta_uno: r.faltaUno.map(resumen),
    sin_colores: r.sinColores.map((p) => ({ slug: p.slug, nombre: p.nombre, estado: p.estado }))
  });
}
