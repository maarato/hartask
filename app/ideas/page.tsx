import Link from 'next/link';
import { Markdown } from '@/components/markdown';
import {
  categoriasDe,
  FAMILIAS,
  familiasDe,
  hoyLocal,
  listarIdeas,
  type Idea,
  type SeccionIdeas
} from '@/lib/micho/ideas';
import { agregarIdeaAction, anotarIdeaAction, cerrarIdeaAction, editarIdeaAction } from './actions';

export const dynamic = 'force-dynamic';

/** `estado` is 'cerradas' or 'todas'; open ideas are the default and need no parameter. */
type Filtros = { estado?: string; tecnica?: string; q?: string; nueva?: string; error?: string };

/** Techniques offered when adding an idea; anything else can be typed. */
const TECNICAS = ['3D', '3D multicolor', 'Láser', 'Fibra', '3D + láser', '3D + electrónica', 'Termoformado'];

/** Text this long folds behind its first lines, so a long idea does not push the rest off the phone. */
const LARGO_PLEGADO = 280;
const MAX_FOTOS = 4;

function href(actual: Filtros, cambio: Filtros): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...actual, error: undefined, nueva: undefined, ...cambio })) if (v) params.set(k, v);
  const qs = params.toString();
  return qs ? `/ideas?${qs}` : '/ideas';
}

/** '2026-10-22' → '22 oct 2026'. */
function fechaBonita(fecha: string): string {
  const d = new Date(`${fecha}T12:00:00`);
  return Number.isNaN(d.getTime())
    ? fecha
    : d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }).replace('.', '');
}

/** "Ideas agregadas el 2026-10-22 (de …)" → "Agregadas el 22 oct 2026"; others lose their parenthesis. */
function tituloSeccion(s: SeccionIdeas): string {
  if (s.fecha && /^Ideas agregadas/i.test(s.titulo)) return `Agregadas el ${fechaBonita(s.fecha)}`;
  return s.nombre;
}

function texto(md: string): string {
  return md
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function recortar(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, '')}…` : s;
}

/**
 * The card already shows the photos: their file paths in the text are noise
 * on a phone. Folders and other files (zips, the library) stay.
 */
function sinRutasDeFotos(md: string): string {
  return md
    .replace(/`[^`\n]*\.(?:jpe?g|png|webp|gif)`/gi, '')
    // What joined two paths ("`a.png` y `b.png`") is left alone before a dash.
    .replace(/(^|—)[\s,]*(?:\by\b[\s,]*)?(?=—)/g, '$1')
    .replace(/—[\s,]*—/g, '—')
    .replace(/(?:\s*,)+\s*(?=—|$)/gm, ' ')
    .replace(/^[\s,]*—?\s*/, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function urlArchivo(ruta: string): string {
  return `/api/micho/archivo?ruta=${encodeURIComponent(ruta)}`;
}

/** /productos/nuevo filled in from the idea; the product form closes the idea once it exists. */
function hrefPrototipo(i: Idea): string {
  const q = new URLSearchParams({
    nombre: i.titulo,
    estado: 'Prototipo',
    tecnica: categoriasDe(i).join(', '),
    notas: recortar(texto(i.imagenes.length ? sinRutasDeFotos(i.resto) : i.resto), 200),
    idea: i.id
  });
  return `/productos/nuevo?${q}`;
}

function IdeaCard({ i, nueva, volver }: { i: Idea; nueva: boolean; volver: string }) {
  const cuerpo = [i.imagenes.length ? sinRutasDeFotos(i.resto) : i.resto, i.detalle].filter(Boolean).join('\n\n');
  const fotos = i.imagenes.slice(0, MAX_FOTOS);
  return (
    <article
      id={`idea-${i.id}`}
      className={`card stack idea${i.cerrada ? ' idea-cerrada' : ''}${nueva ? ' idea-nueva' : ''}`}
    >
      {fotos.length ? (
        <div className="idea-fotos" data-n={fotos.length} style={{ '--n': fotos.length } as React.CSSProperties}>
          {fotos.map((r) => (
            <a key={r} href={urlArchivo(r)} target="_blank" rel="noreferrer" title={r.split('/').pop()}>
              <img src={urlArchivo(r)} alt="" loading="lazy" />
            </a>
          ))}
          {i.imagenes.length > MAX_FOTOS ? (
            <span className="idea-mas" title={`${i.imagenes.length} fotos de referencia`}>
              +{i.imagenes.length - MAX_FOTOS}
            </span>
          ) : null}
        </div>
      ) : null}

      <header className="stack" style={{ gap: 2 }}>
        <strong className="idea-titulo">{i.titulo}</strong>
        {i.subtitulo ? <span className="muted small">{i.subtitulo}</span> : null}
      </header>

      {i.tecnica || i.fecha || i.cerrada ? (
        <div className="chips" style={{ alignItems: 'center' }}>
          {i.tecnica ? <span className="badge">{i.tecnica}</span> : null}
          {i.cerrada ? (
            <span className="badge" data-status="DONE">
              Cerrada
            </span>
          ) : null}
          {i.fecha ? <span className="muted small">{fechaBonita(i.fecha)}</span> : null}
        </div>
      ) : null}

      {cuerpo ? (
        cuerpo.length > LARGO_PLEGADO ? (
          <details className="idea-texto">
            <summary>{recortar(texto(cuerpo), 150)}</summary>
            <Markdown>{cuerpo}</Markdown>
          </details>
        ) : (
          <div className="idea-texto">
            <Markdown>{cuerpo}</Markdown>
          </div>
        )
      ) : null}

      <div className="row idea-acciones">
        {!i.cerrada ? (
          <Link href={hrefPrototipo(i)} className="boton-link">
            Hacer prototipo
          </Link>
        ) : null}
        <form action={cerrarIdeaAction}>
          <input type="hidden" name="id" value={i.id} />
          <input type="hidden" name="cerrar" value={i.cerrada ? '0' : '1'} />
          <input type="hidden" name="volver" value={volver} />
          <button type="submit" className="mini" title={i.cerrada ? 'Volver a abrirla' : 'Ya es producto o se descartó'}>
            {i.cerrada ? 'Reabrir' : 'Cerrar'}
          </button>
        </form>
        <details className="idea-nota">
          <summary className="muted small">Editar</summary>
          <form action={editarIdeaAction} className="stack" style={{ gap: 8, marginTop: 6 }}>
            <input type="hidden" name="id" value={i.id} />
            <input type="hidden" name="volver" value={volver} />
            <label className="stack field">
              <span>Nombre</span>
              <input name="titulo" required defaultValue={i.titulo} />
            </label>
            <label className="stack field">
              <span>Técnica</span>
              <input name="tecnica" list="tecnicas-idea" defaultValue={i.tecnica ?? ''} placeholder="3D, láser, fibra…" />
            </label>
            <button type="submit" className="mini" style={{ alignSelf: 'flex-start' }}>
              Guardar
            </button>
          </form>
        </details>
        <details className="idea-nota">
          <summary className="muted small">+ Nota</summary>
          <form action={anotarIdeaAction} className="row" style={{ margin: '6px 0 0' }}>
            <input type="hidden" name="id" value={i.id} />
            <input type="hidden" name="volver" value={volver} />
            <input name="nota" required placeholder="Hallazgo, liga, precio visto…" />
            <button type="submit" className="mini">
              Agregar
            </button>
          </form>
        </details>
      </div>
    </article>
  );
}

export default async function IdeasPage({ searchParams }: { searchParams: Promise<Filtros> }) {
  const filtros = await searchParams;
  const secciones = listarIdeas();
  const todas = secciones.flatMap((s) => s.grupos.flatMap((g) => g.ideas));
  const cerradas = todas.filter((i) => i.cerrada).length;
  const q = filtros.q?.trim().toLowerCase();
  const volver = href(filtros, {});

  // Everything but the technique, so each technique chip can say how many it would show.
  const pasaBase = (i: Idea) =>
    (filtros.estado === 'todas' || (filtros.estado === 'cerradas' ? i.cerrada : !i.cerrada)) &&
    (!q || `${i.titulo} ${i.subtitulo ?? ''} ${i.tecnica ?? ''} ${i.resto} ${i.detalle} ${i.grupo ?? ''}`.toLowerCase().includes(q));
  const pasa = (i: Idea) => pasaBase(i) && (!filtros.tecnica || familiasDe(i).includes(filtros.tecnica));

  // Newest dated sections first: what was just added is what gets looked at.
  const ordenadas = [
    ...secciones.filter((s) => s.fecha).sort((a, b) => b.fecha!.localeCompare(a.fecha!)),
    ...secciones.filter((s) => !s.fecha)
  ];
  const visibles = ordenadas
    .map((s) => ({ s, grupos: s.grupos.map((g) => ({ ...g, ideas: g.ideas.filter(pasa) })).filter((g) => g.ideas.length) }))
    .filter(({ grupos }) => grupos.length);
  const nVisibles = visibles.reduce((n, v) => n + v.grupos.reduce((m, g) => m + g.ideas.length, 0), 0);
  const sueltas = secciones.filter((s) => !s.grupos.length && s.notas);
  const conteo = (f: string) => todas.filter((i) => pasaBase(i) && familiasDe(i).includes(f)).length;

  return (
    <div className="stack sections">
      <header className="section-head">
        <h1 style={{ margin: 0 }}>Ideas</h1>
        <p className="muted">
          {todas.length - cerradas} {todas.length - cerradas === 1 ? 'abierta' : 'abiertas'} · {cerradas}{' '}
          {cerradas === 1 ? 'cerrada' : 'cerradas'} · leído de <code>_docs/IDEAS.md</code>
        </p>
      </header>

      {filtros.error ? <p className="card blocked small" style={{ margin: 0 }}>No se guardó: {filtros.error}</p> : null}

      <details className="card nueva-idea" open={!todas.length}>
        <summary>
          <strong>+ Nueva idea</strong>
        </summary>
        <form action={agregarIdeaAction} className="stack" style={{ marginTop: 12 }}>
          <input type="hidden" name="volver" value={volver} />
          <label className="stack field">
            <span>Idea</span>
            <input name="titulo" required placeholder="ej. Lámpara de hongo con luz cálida" />
          </label>
          <label className="stack field">
            <span>Técnica</span>
            <input name="tecnica" list="tecnicas-idea" placeholder="3D, láser, fibra… (si no sabes, déjala vacía)" />
            <datalist id="tecnicas-idea">
              {TECNICAS.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>
          <label className="stack field">
            <span>Nota (opcional)</span>
            <textarea name="nota" rows={3} placeholder="De dónde salió, qué la hace distinta, precio que viste…" />
          </label>
          <button type="submit" style={{ alignSelf: 'flex-start' }}>
            Guardar idea
          </button>
          <span className="muted small">
            Queda en <code>IDEAS.md</code>, en «Ideas agregadas el {hoyLocal()}». Sus fotos de referencia van en{' '}
            <code>4 Ideas/Referencias 3D/</code>; si la nota nombra la foto entre comillas invertidas
            (<code>`foto.jpg`</code>), sale aquí.
          </span>
        </form>
      </details>

      <div className="stack" style={{ gap: 8 }}>
        <form className="row" action="/ideas" style={{ margin: 0 }}>
          {filtros.estado ? <input type="hidden" name="estado" value={filtros.estado} /> : null}
          {filtros.tecnica ? <input type="hidden" name="tecnica" value={filtros.tecnica} /> : null}
          <input name="q" defaultValue={filtros.q ?? ''} placeholder="Buscar idea, nota o referencia" />
          <button type="submit">Buscar</button>
        </form>
        <nav className="row filters">
          <span className="muted small">Ver</span>
          <Link href={href(filtros, { estado: undefined })} className={`chip${!filtros.estado ? ' chip-on' : ''}`}>
            Abiertas
          </Link>
          <Link href={href(filtros, { estado: 'cerradas' })} className={`chip${filtros.estado === 'cerradas' ? ' chip-on' : ''}`}>
            Cerradas ({cerradas})
          </Link>
          <Link href={href(filtros, { estado: 'todas' })} className={`chip${filtros.estado === 'todas' ? ' chip-on' : ''}`}>
            Todas
          </Link>
        </nav>
        <nav className="row filters">
          <span className="muted small">Técnica</span>
          <Link href={href(filtros, { tecnica: undefined })} className={`chip${!filtros.tecnica ? ' chip-on' : ''}`}>
            Todas
          </Link>
          {FAMILIAS.map(([f]) => ({ f, n: conteo(f) }))
            .filter(({ f, n }) => n || filtros.tecnica === f)
            .map(({ f, n }) => (
              <Link key={f} href={href(filtros, { tecnica: f })} className={`chip${filtros.tecnica === f ? ' chip-on' : ''}`}>
                {f} ({n})
              </Link>
            ))}
        </nav>
        {visibles.length > 1 ? (
          <nav className="row filters">
            <span className="muted small">Ir a</span>
            {visibles.map(({ s, grupos }) => (
              <a key={s.ancla} href={`#${s.ancla}`} className="chip">
                {tituloSeccion(s)} ({grupos.reduce((n, g) => n + g.ideas.length, 0)})
              </a>
            ))}
          </nav>
        ) : null}
      </div>

      {visibles.map(({ s, grupos }) => (
        <section key={s.ancla} id={s.ancla} className="stack">
          <header className="section-head">
            <h2>{tituloSeccion(s)}</h2>
            <span className="muted small">{grupos.reduce((n, g) => n + g.ideas.length, 0)}</span>
          </header>
          {grupos.map((g, k) => (
            <div key={`${g.titulo ?? ''}-${k}`} className="stack" style={{ gap: 8 }}>
              {g.titulo ? (
                <h3 className="idea-grupo">
                  {g.titulo} {g.nota ? <span className="muted small">{g.nota}</span> : null}
                </h3>
              ) : null}
              <div className="ideas">
                {g.ideas.map((i) => (
                  <IdeaCard key={i.id} i={i} nueva={filtros.nueva === i.id} volver={volver} />
                ))}
              </div>
            </div>
          ))}
          {s.notas && !q ? (
            <details className="small">
              <summary className="muted">Notas de esta sección</summary>
              <div className="idea-texto" style={{ marginTop: 6 }}>
                <Markdown>{s.notas}</Markdown>
              </div>
            </details>
          ) : null}
        </section>
      ))}
      {!nVisibles ? (
        <p className="muted">{todas.length ? 'Ninguna idea coincide con esos filtros.' : 'Todavía no hay ideas en IDEAS.md.'}</p>
      ) : null}

      {sueltas.length && !q && !filtros.tecnica ? (
        <details className="card small">
          <summary className="muted">Otras notas de IDEAS.md</summary>
          {sueltas.map((s) => (
            <div key={s.ancla} className="idea-texto" style={{ marginTop: 10 }}>
              <strong>{s.nombre}</strong>
              <Markdown>{s.notas}</Markdown>
            </div>
          ))}
        </details>
      ) : null}
    </div>
  );
}
