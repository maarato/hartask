import Link from 'next/link';
import { Color, ColoresForma } from '@/components/color';
import { urlArchivo } from '@/components/producto-card';
import { colorCss, esCualquiera, mismoNombre, NOMBRES_COLOR } from '@/lib/micho/colores';
import {
  buscarPorColores,
  coloresEnUso,
  es3mfDeMaquina,
  type Evaluacion,
  filamentosDe3mf,
  impresoraCorta,
  impresoras,
  type Resultado
} from '@/lib/micho/filamentos';

export const dynamic = 'force-dynamic';

/** The colours offered first: the common ones. The rest wait under "Más colores". */
const COMUNES = ['Blanco', 'Negro', 'Rojo', 'Amarillo', 'Azul', 'Verde', 'Gris', 'Naranja', 'Rosa', 'Morado'];

/** Each colour once, as first written. */
function unicos(lista: string[]): string[] {
  const out: string[] = [];
  for (const c of lista) if (c && !esCualquiera(c) && !out.some((o) => mismoNombre(o, c))) out.push(c);
  return out;
}

function nombreArchivo(ruta: string): string {
  return ruta.split('/').pop() ?? ruta;
}

function FormaLinea({
  e,
  carpeta,
  maquina
}: {
  e: Evaluacion;
  carpeta: string | null;
  maquina: string | null;
}) {
  const info = carpeta && e.forma.archivo ? filamentosDe3mf({ ruta: `${carpeta}/${e.forma.archivo}`, ext: '.3mf' }) : null;
  const impresora = impresoraCorta(info?.impresora);
  const deEsta = maquina ? es3mfDeMaquina(info?.impresora, maquina) : false;
  return (
    <div className="forma-linea">
      <ColoresForma colores={e.forma.colores} faltan={e.faltan} libres={e.libres} />
      {e.faltan.length ? <span className="badge falta">Falta {e.faltan.join(', ').toLowerCase()}</span> : null}
      {e.forma.archivo ? (
        <span className="small muted archivo-nombre" title={e.forma.archivo}>
          {nombreArchivo(e.forma.archivo)}
        </span>
      ) : null}
      {deEsta ? (
        <span className="badge de-maquina">3mf para esta máquina</span>
      ) : impresora ? (
        <span className="small muted">· para {impresora}</span>
      ) : null}
      {e.forma.nota ? <span className="small">· {e.forma.nota}</span> : null}
    </div>
  );
}

function ResultadoFila({ r, casi, maquina }: { r: Resultado; casi?: boolean; maquina: string | null }) {
  const p = r.producto;
  return (
    <article className={`card resultado${casi ? ' casi' : ''}`}>
      {p.foto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={urlArchivo(p.foto)} alt="" loading="lazy" className="resultado-foto" />
      ) : (
        <div className="resultado-foto muted small">Sin foto</div>
      )}
      <div className="stack" style={{ gap: 6, minWidth: 0 }}>
        <span className="row" style={{ margin: 0, gap: 6 }}>
          <Link href={`/productos/${p.slug}#filamentos`} className="fila-nombre">
            {p.nombre}
          </Link>
          <span className="badge" data-estado={p.estado}>
            {p.detalle ?? p.estado}
          </span>
        </span>
        {r.formas.map((e) => (
          <FormaLinea key={e.forma.id} e={e} carpeta={p.carpeta} maquina={maquina} />
        ))}
      </div>
    </article>
  );
}

export default async function ColoresPage({
  searchParams
}: {
  searchParams: Promise<{ maquina?: string; c?: string | string[] }>;
}) {
  const { maquina: slugMaquina, c } = await searchParams;
  const maquinas = impresoras();
  const maquina = slugMaquina ? (maquinas.find((m) => m.slug === slugMaquina) ?? null) : null;
  const marcados = (Array.isArray(c) ? c : c ? [c] : [])
    .flatMap((x) => x.split(','))
    .map((x) => x.trim())
    .filter(Boolean);
  const cargados = unicos(marcados.length ? marcados : (maquina?.colores ?? []));
  const r = buscarPorColores(cargados);

  const enUso = coloresEnUso();
  const principales = unicos([...cargados, ...maquinas.flatMap((m) => m.colores), ...enUso, ...COMUNES]);
  const resto = NOMBRES_COLOR.filter((n) => n !== 'Transparente' && !principales.some((p) => mismoNombre(p, n)));
  const marcado = (n: string) => cargados.some((x) => mismoNombre(x, n));
  const deMaquina = maquina && !marcados.length;

  return (
    <div className="stack sections">
      <header className="stack" style={{ gap: 6 }}>
        <h1 className="detail-title">Qué imprimo</h1>
        <p className="muted small" style={{ margin: 0 }}>
          Escoge una impresora para usar lo que tiene cargado, o marca los colores que tienes. Salen los productos que se
          pueden imprimir con ellos y, con 3 colores o más, los multicolor a los que les falta uno.
        </p>
      </header>

      {maquinas.length ? (
        <nav className="chips" aria-label="Impresoras">
          {maquinas.map((m) => (
            <Link
              key={m.slug}
              href={`/colores?maquina=${m.slug}`}
              className={`chip maquina-chip${maquina?.slug === m.slug ? ' chip-on' : ''}`}
            >
              <span>{m.apodo || m.nombre}</span>
              {m.colores.length ? (
                m.colores.map((col, i) => (
                  <span
                    key={`${col}-${i}`}
                    className="muestra"
                    style={{ background: colorCss(col) ?? undefined }}
                    title={col}
                    aria-label={col}
                  />
                ))
              ) : (
                <span className="muted small">sin cargar</span>
              )}
            </Link>
          ))}
        </nav>
      ) : null}

      {maquina && !maquina.colores.length ? (
        <p className="small margen-bajo" style={{ margin: 0 }}>
          La {maquina.apodo || maquina.nombre} no tiene colores cargados: cárgalos en{' '}
          <Link href={`/maquinas/${maquina.slug}`} className="task-link">
            su página
          </Link>{' '}
          o márcalos aquí abajo.
        </p>
      ) : null}

      <form method="get" action="/colores" className="card stack">
        {maquina ? <input type="hidden" name="maquina" value={maquina.slug} /> : null}
        <span className="small muted">
          {deMaquina && cargados.length
            ? `Cargado en la ${maquina.apodo || maquina.nombre} (${maquina.colores.length} de ${maquina.ranuras}):`
            : 'Colores que tienes:'}
        </span>
        <div className="chips">
          {principales.map((n) => (
            <label key={n} className="chip chip-color">
              <input type="checkbox" name="c" value={n} defaultChecked={marcado(n)} />
              <Color nombre={n} />
            </label>
          ))}
        </div>
        {resto.length ? (
          <details>
            <summary className="small muted">Más colores</summary>
            <div className="chips" style={{ marginTop: 6 }}>
              {resto.map((n) => (
                <label key={n} className="chip chip-color">
                  <input type="checkbox" name="c" value={n} defaultChecked={marcado(n)} />
                  <Color nombre={n} />
                </label>
              ))}
            </div>
          </details>
        ) : null}
        <div className="row" style={{ margin: 0 }}>
          <input name="c" placeholder="Otro color (ej. Blanco mármol)" aria-label="Otro color" />
          <button type="submit">Buscar</button>
          {marcados.length || maquina ? (
            <Link href="/colores" className="small muted">
              Limpiar
            </Link>
          ) : null}
        </div>
      </form>

      {cargados.length ? (
        <>
          <section className="stack" style={{ gap: 8 }}>
            <header className="section-head">
              <h2>Se pueden imprimir</h2>
              <span className="muted small">{r.sePuede.length}</span>
            </header>
            {r.sePuede.length ? (
              r.sePuede.map((x) => <ResultadoFila key={x.producto.slug} r={x} maquina={deMaquina ? maquina.nombre : null} />)
            ) : (
              <p className="muted small" style={{ margin: 0 }}>
                Ninguno de los productos con colores se imprime solo con estos.
              </p>
            )}
          </section>

          {cargados.length >= 3 ? (
            <section className="stack" style={{ gap: 8 }}>
              <header className="section-head">
                <h2 className="casi-titulo">Les falta un color</h2>
                <span className="muted small">{r.faltaUno.length}</span>
              </header>
              {r.faltaUno.length ? (
                <>
                  <span className="muted small">Multicolor: cambia un carrete por el que está en amarillo y ya se pueden.</span>
                  {r.faltaUno.map((x) => (
                    <ResultadoFila key={x.producto.slug} r={x} casi maquina={deMaquina ? maquina.nombre : null} />
                  ))}
                </>
              ) : (
                <p className="muted small" style={{ margin: 0 }}>
                  Ningún multicolor está a un solo color.
                </p>
              )}
            </section>
          ) : null}
        </>
      ) : (
        <p className="muted small" style={{ margin: 0 }}>
          Marca uno o más colores, o escoge una impresora con colores cargados.
        </p>
      )}

      {r.sinColores.length ? (
        <details className="card">
          <summary className="small">
            Productos sin colores todavía <span className="muted">({r.sinColores.length})</span>: no salen en la búsqueda
          </summary>
          <ul className="sin-vinetas stack" style={{ gap: 4, marginTop: 8 }}>
            {r.sinColores.map((p) => (
              <li key={p.slug} className="small">
                <Link href={`/productos/${p.slug}#filamentos`} className="task-link">
                  {p.nombre}
                </Link>{' '}
                <span className="muted">· {p.estado}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
