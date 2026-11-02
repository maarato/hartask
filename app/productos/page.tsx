import Link from 'next/link';
import { ProductoCard } from '@/components/producto-card';
import { ProductoFila } from '@/components/producto-fila';
import { ProductoPendiente, tienePendiente } from '@/components/producto-pendiente';
import { todosLosCosteos } from '@/lib/micho/costos';
import { listasDePrecios } from '@/lib/micho/precios';
import { stockPorProducto } from '@/lib/micho/stock';
import { resumenFichas, todasLasFichas } from '@/lib/micho/fichas';
import { ESTADOS, listarProductos } from '@/lib/micho/catalogo';

export const dynamic = 'force-dynamic';

/** `vista` is 'lista', 'pendientes' or absent: the grid is the default and needs no parameter. */
type Filtros = { estado?: string; tecnica?: string; q?: string; vista?: string; costeo?: string };

/** Builds a filter link that keeps the other filters as they are. */
function href(actual: Filtros, cambio: Filtros): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...actual, ...cambio })) if (v) params.set(k, v);
  const qs = params.toString();
  return qs ? `/productos?${qs}` : '/productos';
}

/** '3D (Bambu A1)' and '3D multicolor' both filter as '3D'. */
function familia(tecnica: string): string {
  if (/fibra/i.test(tecnica)) return 'Fibra';
  if (/l[áa]ser/i.test(tecnica)) return 'Láser';
  if (/3d/i.test(tecnica)) return '3D';
  return tecnica || 'Otro';
}

/** A product can carry several categories: 'Decoración, Figuras decorativas, Rellenables'. */
function familias(tecnica: string): string[] {
  const partes = tecnica.split(',').map((t) => t.trim()).filter(Boolean);
  return partes.length ? [...new Set(partes.map(familia))] : ['Otro'];
}

export default async function ProductosPage({ searchParams }: { searchParams: Promise<Filtros> }) {
  const filtros = await searchParams;
  const productos = listarProductos();
  const lista = filtros.vista === 'lista';
  const porHacer = filtros.vista === 'pendientes';
  const fichas = resumenFichas();
  const completas = lista || porHacer ? todasLasFichas() : null;
  const costeos = todosLosCosteos();
  const stock = stockPorProducto();
  const precios = listasDePrecios((slug) => costeos.get(slug)?.variantes.map((v) => v.nombre) ?? []);
  const preciosDe = (slug: string | null) => (slug ? precios.get(slug) : undefined);
  const costeoDe = (p: { slug: string | null }) => (p.slug ? costeos.get(p.slug) ?? null : null);
  const sinCosteo = productos.filter((p) => !costeoDe(p)).length;
  const todasFamilias = [...new Set(productos.flatMap((p) => familias(p.tecnica)))];
  const q = filtros.q?.trim().toLowerCase();

  const fichaDe = (p: { slug: string | null }) => (p.slug ? completas?.get(p.slug) ?? null : null);
  // Rank of the state: what is closest to being ready goes first.
  const rango = (p: { estado: string }) => ESTADOS.indexOf(p.estado as (typeof ESTADOS)[number]);

  const visibles = productos.filter(
    (p) =>
      (!porHacer || (p.estado !== 'Listo' && tienePendiente(fichaDe(p)))) &&
      (!filtros.estado || p.estado === filtros.estado) &&
      (!filtros.tecnica || familias(p.tecnica).includes(filtros.tecnica)) &&
      (filtros.costeo !== 'falta' || !costeoDe(p)) &&
      (!q || `${p.nombre} ${p.notas ?? ''} ${p.carpeta ?? ''}`.toLowerCase().includes(q))
  );
  if (porHacer) visibles.sort((a, b) => rango(a) - rango(b));

  return (
    <div className="stack sections">
      <header className="section-head">
        <h1 style={{ margin: 0 }}>Productos</h1>
        <p className="muted">
          {visibles.length} de {productos.length} · leído de <code>_docs/PRODUCTOS.md</code> ·{' '}
          <Link href="/productos/nuevo" className="task-link">
            + Nuevo producto
          </Link>
        </p>
        <nav className="vista-toggle" aria-label="Vista">
          <Link href={href(filtros, { vista: undefined })} aria-current={!lista ? 'page' : undefined}>
            Rejilla
          </Link>
          <Link href={href(filtros, { vista: 'lista' })} aria-current={lista ? 'page' : undefined}>
            Lista
          </Link>
          <Link href={href(filtros, { vista: 'pendientes' })} aria-current={porHacer ? 'page' : undefined}>
            Pendientes
          </Link>
        </nav>
      </header>

      <div className="stack" style={{ gap: 8 }}>
        <form className="row" action="/productos" style={{ margin: 0 }}>
          {filtros.estado ? <input type="hidden" name="estado" value={filtros.estado} /> : null}
          {filtros.tecnica ? <input type="hidden" name="tecnica" value={filtros.tecnica} /> : null}
          {filtros.vista ? <input type="hidden" name="vista" value={filtros.vista} /> : null}
          {filtros.costeo ? <input type="hidden" name="costeo" value={filtros.costeo} /> : null}
          <input name="q" defaultValue={filtros.q ?? ''} placeholder="Buscar producto, nota o carpeta" />
          <button type="submit">Buscar</button>
        </form>
        <nav className="row filters">
          <span className="muted small">Estado</span>
          <Link href={href(filtros, { estado: undefined })} className={`chip${!filtros.estado ? ' chip-on' : ''}`}>
            Todos
          </Link>
          {ESTADOS.map((e) => (
            <Link key={e} href={href(filtros, { estado: e })} className={`chip${filtros.estado === e ? ' chip-on' : ''}`}>
              {e}
            </Link>
          ))}
        </nav>
        <nav className="row filters">
          <span className="muted small">Técnica</span>
          <Link href={href(filtros, { tecnica: undefined })} className={`chip${!filtros.tecnica ? ' chip-on' : ''}`}>
            Todas
          </Link>
          {todasFamilias.map((f) => (
            <Link key={f} href={href(filtros, { tecnica: f })} className={`chip${filtros.tecnica === f ? ' chip-on' : ''}`}>
              {f}
            </Link>
          ))}
        </nav>
        <nav className="row filters">
          <span className="muted small">Costeo</span>
          <Link href={href(filtros, { costeo: undefined })} className={`chip${!filtros.costeo ? ' chip-on' : ''}`}>
            Todos
          </Link>
          <Link href={href(filtros, { costeo: 'falta' })} className={`chip${filtros.costeo === 'falta' ? ' chip-on' : ''}`}>
            Sin costeo ({sinCosteo})
          </Link>
          <Link href="/insumos" className="muted small" style={{ marginLeft: 'auto' }}>
            Insumos y precios →
          </Link>
        </nav>
      </div>

      {porHacer ? (
        <p className="muted small" style={{ margin: 0 }}>
          Productos que aún no están listos y tienen algo pendiente, con la tarea que sigue en cada uno.
        </p>
      ) : null}

      {visibles.length && porHacer ? (
        <div className="stack" style={{ gap: 8 }}>
          {visibles.map((p) => (
            <ProductoPendiente key={`${p.estado}-${p.nombre}`} p={p} ficha={fichaDe(p)!} />
          ))}
        </div>
      ) : visibles.length && lista ? (
        <div className="stack">
          {visibles.map((p) => (
            <ProductoFila key={`${p.estado}-${p.nombre}`} p={p} ficha={fichaDe(p)} costeo={costeoDe(p)} stock={p.slug ? stock.get(p.slug)?.total : undefined} precios={preciosDe(p.slug)} />
          ))}
        </div>
      ) : visibles.length ? (
        <div className="catalogo">
          {visibles.map((p) => (
            <ProductoCard key={`${p.estado}-${p.nombre}`} p={p} avance={p.slug ? fichas.get(p.slug) : null} costeo={costeoDe(p)} stock={p.slug ? stock.get(p.slug)?.total : undefined} precios={preciosDe(p.slug)} />
          ))}
        </div>
      ) : (
        <p className="muted">{porHacer ? 'Ningún producto sin terminar tiene tareas o siguiente paso con esos filtros.' : 'Nada coincide con esos filtros.'}</p>
      )}
    </div>
  );
}
