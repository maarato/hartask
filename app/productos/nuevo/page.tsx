import Link from 'next/link';
import { carpetasDeCategoria, CARPETA_ESTADO, ESTADOS, listarProductos } from '@/lib/micho/catalogo';
import { buscarIdea } from '@/lib/micho/ideas';
import { crearProductoAction } from './actions';

export const dynamic = 'force-dynamic';

/** The categories the catalogue uses (the Téc. column), plus any new one already written there. */
const CATEGORIAS = [
  '3D',
  'Láser',
  'Fibra',
  'Termoformado',
  'Mascotas',
  'Oficina',
  'Lámparas',
  'Decoración',
  'Figuras decorativas',
  'Rellenables',
  'Disfraces',
  'Electrónica'
];

type Previo = {
  error?: string;
  nombre?: string;
  estado?: string;
  tecnica?: string;
  categoria?: string;
  notas?: string;
  /** Id of the idea on /ideas this product starts from; it is closed once the product exists. */
  idea?: string;
};

export default async function NuevoProductoPage({ searchParams }: { searchParams: Promise<Previo> }) {
  const previo = await searchParams;
  const enUso = listarProductos().flatMap((p) => p.tecnica.split(',').map((t) => t.trim()));
  const categorias = [...new Set([...CATEGORIAS, ...enUso.filter((t) => t && !/\(/.test(t))])];
  const elegidas = (previo.tecnica ?? '').split(',').map((t) => t.trim()).filter(Boolean);
  const principal = elegidas[0] ?? '3D';
  const estado = (ESTADOS as readonly string[]).includes(previo.estado ?? '') ? previo.estado : 'Prototipo';
  const idea = previo.idea ? buscarIdea(previo.idea) : null;

  return (
    <div className="stack sections">
      <Link href="/productos" className="muted small">
        ← Productos
      </Link>
      <header className="section-head">
        <h1 style={{ margin: 0 }}>Nuevo producto</h1>
        <p className="muted">
          Agrega su fila en <code>_docs/PRODUCTOS.md</code>, crea su carpeta con <code>Fotos/</code> y su ficha.
        </p>
      </header>

      {previo.error ? <p className="card blocked small">No se creó: {previo.error}</p> : null}
      {idea ? (
        <p className="card small" style={{ margin: 0 }}>
          Viene de la idea <strong>{idea.titulo}</strong>. Al crear el producto, la idea queda cerrada en{' '}
          <code>_docs/IDEAS.md</code> con la carpeta del producto.{' '}
          <Link href={`/ideas#idea-${idea.id}`} className="task-link">
            Volver a la idea
          </Link>
        </p>
      ) : null}

      <form action={crearProductoAction} className="card stack">
        {idea ? <input type="hidden" name="idea" value={idea.id} /> : null}
        <label className="stack field">
          <span>Nombre</span>
          <input name="nombre" required defaultValue={previo.nombre ?? ''} placeholder="ej. Lámpara Luna 15 cm" />
        </label>

        <div className="stack field">
          <span>Estado</span>
          <div className="segmentos" role="radiogroup" aria-label="Estado">
            {[...ESTADOS].reverse().map((e) => (
              <label key={e} className="segmento">
                <input type="radio" name="estado" value={e} defaultChecked={estado === e} />
                <span title={CARPETA_ESTADO[e]}>{e}</span>
              </label>
            ))}
          </div>
        </div>

        <label className="stack field">
          <span>Categoría principal</span>
          <select name="principal" defaultValue={principal}>
            {categorias.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>

        <div className="stack field">
          <span>También es (opcional)</span>
          <div className="chips">
            {categorias.map((c) => (
              <label key={c} className="row checkbox" style={{ margin: 0, alignItems: 'center', flex: '0 0 auto' }}>
                <input type="checkbox" name="otras" value={c} defaultChecked={elegidas.slice(1).includes(c)} />
                <span className="small">{c}</span>
              </label>
            ))}
          </div>
        </div>

        <label className="stack field">
          <span>Carpeta</span>
          <select name="categoria" defaultValue={previo.categoria ?? ''}>
            <option value="">Según la categoría principal</option>
            {carpetasDeCategoria().map((c) => (
              <option key={c} value={c}>
                {c}/
              </option>
            ))}
          </select>
        </label>

        <label className="stack field">
          <span>Notas (opcional)</span>
          <input
            name="notas"
            defaultValue={previo.notas ?? ''}
            placeholder="Qué es, qué falta, de dónde salió el modelo…"
          />
        </label>

        <button type="submit" style={{ alignSelf: 'flex-start' }}>
          Crear producto
        </button>
        <span className="muted small">
          La carpeta queda en <code>&lt;estado&gt;/&lt;categoría&gt;/&lt;nombre sin acentos&gt;</code>. En Prototipos la
          tabla no tiene columna de notas: lo que escribas queda como el siguiente paso de su ficha. Después le subes
          los modelos a su carpeta y aparecen en la ficha.
        </span>
      </form>
    </div>
  );
}
