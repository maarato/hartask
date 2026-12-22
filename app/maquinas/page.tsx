import Link from 'next/link';
import { AvisoVisible } from '@/components/aviso-visible';
import { Gramos } from '@/components/carrete';
import { Color, ListaColores } from '@/components/color';
import { SelectQueEnvia } from '@/components/select-que-envia';
import {
  anaquelesConFilamentos,
  esOrdenAnaquel,
  esPocoPorcentaje,
  type FilamentoAbierto,
  materialesSugeridos,
  NOMBRE_ORDEN,
  ORDENES_ANAQUEL,
  type OrdenAnaquel,
  PORCENTAJES
} from '@/lib/micho/anaqueles';
import { listarCarretes } from '@/lib/micho/carretes';
import { listarProductos } from '@/lib/micho/catalogo';
import { resumenFichas } from '@/lib/micho/fichas';
import {
  claveFicha,
  colasAbiertas,
  consumiblesDe,
  ESTADOS_MAQUINA,
  listarMaquinas,
  nombreTrabajo,
  TIPOS_MAQUINA
} from '@/lib/micho/maquinas';
import { horasTexto, hoyLocal, pendientesTaller, pronostico, textoPronostico } from '@/lib/micho/mantenimiento';
import {
  agregarFilamentoAnaquelAction,
  anaquelAction,
  cambiarFilamentoAnaquelAction,
  carreteRepisaAction,
  crearMaquinaAction
} from './actions';

export const dynamic = 'force-dynamic';

const PLURAL: Record<string, string> = {
  Activa: 'activas',
  Trabajando: 'trabajando',
  'Por calibrar': 'por calibrar',
  Falla: 'con falla',
  'Fuera de servicio': 'fuera de servicio'
};

/** Section titles: the type names are singular, a section holds several. */
const TITULO_TIPO: Record<string, string> = {
  'Impresora 3D': 'Impresoras 3D',
  'Láser diodo': 'Láser diodo',
  'Láser fibra': 'Láser de fibra',
  'Láser CO2': 'Láser CO2',
  Otra: 'Otras'
};

/** The share left as a bar, yellow when low; the number is the picker beside it. */
function BarraPorcentaje({ porcentaje }: { porcentaje: number }) {
  const estado = porcentaje <= 0 ? 'vacio' : esPocoPorcentaje(porcentaje) ? 'poco' : 'ok';
  return (
    <span className="gramos" data-estado={estado} title={`Le queda como ${porcentaje} %`}>
      <span className="gramos-barra" aria-hidden>
        <span style={{ width: `${porcentaje}%` }} />
      </span>
    </span>
  );
}

/** The usual shares, plus the one it has when it was written as another number (from the API). */
function opcionesPorcentaje(actual?: number) {
  const lista: number[] = [...PORCENTAJES];
  if (actual !== undefined && !lista.includes(actual)) lista.push(actual);
  return lista
    .sort((a, b) => b - a)
    .map((p) => (
      <option key={p} value={p}>
        {p} %
      </option>
    ));
}

/** One open filament: colour, material, what it has left (changes on pick) and, folded, edit or take off. */
function FilaAnaquel({
  f,
  orden,
  anaqueles
}: {
  f: FilamentoAbierto;
  orden: OrdenAnaquel;
  anaqueles: { id: number; nombre: string }[];
}) {
  return (
    <li className="anaquel-fila">
      <span className="anaquel-que">
        <Color nombre={f.color} />
        <span className="muted small anaquel-material">{f.material}</span>
        {f.nota ? <span className="muted small anaquel-nota">· {f.nota}</span> : null}
      </span>
      <BarraPorcentaje porcentaje={f.porcentaje} />
      <form action={cambiarFilamentoAnaquelAction} className="anaquel-pct">
        <input type="hidden" name="id" value={f.id} />
        <input type="hidden" name="orden" value={orden} />
        <SelectQueEnvia name="porcentaje" defaultValue={String(f.porcentaje)} aria-label={`Cuánto le queda al ${f.color} ${f.material}`}>
          {opcionesPorcentaje(f.porcentaje)}
        </SelectQueEnvia>
      </form>
      <details className="anaquel-mas">
        <summary className="small muted" title="Editar o quitar" aria-label="Editar o quitar">
          ⋯
        </summary>
        <div className="stack" style={{ gap: 8, marginTop: 6 }}>
          <form action={cambiarFilamentoAnaquelAction} className="row form anaquel-form" style={{ marginTop: 0 }}>
            <input type="hidden" name="id" value={f.id} />
            <input type="hidden" name="orden" value={orden} />
            <input type="hidden" name="accion" value="editar" />
            <input name="color" list="colores" defaultValue={f.color} placeholder="Color" aria-label="Color" required />
            <input name="material" list="materiales-anaquel" defaultValue={f.material} placeholder="Material" aria-label="Material" required />
            {anaqueles.length > 1 ? (
              <select name="anaquel_id" defaultValue={f.anaquel_id} aria-label="Anaquel">
                {anaqueles.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nombre}
                  </option>
                ))}
              </select>
            ) : null}
            <input name="nota" defaultValue={f.nota ?? ''} placeholder="Nota (marca…)" aria-label="Nota" />
            <button type="submit" className="mini">
              Guardar
            </button>
          </form>
          <form action={cambiarFilamentoAnaquelAction} className="row" style={{ marginTop: 0 }}>
            <input type="hidden" name="id" value={f.id} />
            <input type="hidden" name="orden" value={orden} />
            <input type="hidden" name="accion" value="quitar" />
            <button type="submit" className="mini">
              Quitar del anaquel
            </button>
            <span className="muted small">se acabó o se cargó en una máquina</span>
          </form>
        </div>
      </details>
    </li>
  );
}

function anclaDe(tipo: string): string {
  return tipo
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
}

export default async function MaquinasPage({
  searchParams
}: {
  searchParams: Promise<{ estado?: string; aviso_filamento?: string; orden?: string; aviso_anaquel?: string }>;
}) {
  const { estado, aviso_filamento, orden: ordenPedido, aviso_anaquel } = await searchParams;
  const orden: OrdenAnaquel = esOrdenAnaquel(ordenPedido) ? ordenPedido : 'color';
  const anaqueles = anaquelesConFilamentos(orden);
  const abiertos = anaqueles.flatMap((a) => a.filamentos);
  const conPoco = abiertos.filter((f) => esPocoPorcentaje(f.porcentaje)).length;
  const materiales = materialesSugeridos();
  /** The same page sorted another way, keeping the state filter and landing on the shelves. */
  const hrefOrden = (o: OrdenAnaquel) => {
    const params = new URLSearchParams();
    if (estado) params.set('estado', estado);
    if (o !== 'color') params.set('orden', o);
    const q = params.toString();
    return `/maquinas${q ? `?${q}` : ''}#anaqueles`;
  };
  const repisa = listarCarretes('repisa');
  const maquinas = listarMaquinas();
  const visibles = estado ? maquinas.filter((m) => m.estado === estado) : maquinas;
  const colas = colasAbiertas();
  const fichas = resumenFichas();
  const productos = new Map<string | null, string>(listarProductos().map((p) => [p.slug, p.nombre]));
  // One section per type, in the catalogue's order; a type with no machines is not shown.
  const grupos = TIPOS_MAQUINA.map((tipo) => ({ tipo, lista: visibles.filter((m) => m.tipo === tipo) })).filter(
    (g) => g.lista.length
  );
  const hoy = hoyLocal();
  const pronosticos = new Map(maquinas.map((m) => [m.id, pronostico(m, hoy)]));
  const pendientes = pendientesTaller(hoy);

  return (
    <div className="stack sections">
      <header className="section-head">
        <h1 style={{ margin: 0 }}>Máquinas</h1>
        <p className="muted">
          {ESTADOS_MAQUINA.map((e) => ({ e, n: maquinas.filter((m) => m.estado === e).length }))
            .filter(({ n }) => n)
            .map(({ e, n }) => `${n} ${n === 1 ? e.toLowerCase() : PLURAL[e]}`)
            .join(' · ') || 'Sin máquinas todavía'}
        </p>
      </header>

      {maquinas.length ? (
        <nav className="row filters">
          <span className="muted small">Estado</span>
          <Link href="/maquinas" className={`chip${!estado ? ' chip-on' : ''}`}>
            Todas
          </Link>
          {ESTADOS_MAQUINA.map((e) => (
            <Link
              key={e}
              href={`/maquinas?estado=${encodeURIComponent(e)}`}
              className={`chip${estado === e ? ' chip-on' : ''}`}
            >
              {e}
            </Link>
          ))}
        </nav>
      ) : null}
      {grupos.length > 1 ? (
        <nav className="row filters">
          <span className="muted small">Ir a</span>
          {grupos.map(({ tipo, lista }) => (
            <a key={tipo} href={`#${anclaDe(tipo)}`} className="chip">
              {TITULO_TIPO[tipo] ?? tipo} ({lista.length})
            </a>
          ))}
          <a href="#anaqueles" className="chip">
            Anaqueles ({abiertos.length})
          </a>
        </nav>
      ) : null}

      {pendientes.length ? (
        <section className="card stack" id="mantenimiento">
          <header className="section-head">
            <h2>Mantenimiento</h2>
            <span className="muted small">
              {pendientes.filter((x) => x.p.estado === 'toca').length} toca ya ·{' '}
              {pendientes.filter((x) => x.p.estado === 'pronto').length} pronto
            </span>
          </header>
          <ul className="mant-pendientes">
            {pendientes.map(({ maquina, p }) => (
              <li key={p.tarea.id}>
                <span className="badge" data-estado-mant={p.estado}>
                  {p.estado === 'toca' ? 'Toca ya' : 'Pronto'}
                </span>
                <span className="mant-que">
                  <Link href={`/maquinas/${maquina.slug}#horas`} className="task-link">
                    {maquina.apodo ?? maquina.nombre}
                  </Link>
                  : {p.tarea.tarea}
                </span>
                <span className="muted small">{textoPronostico(p, hoy)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {grupos.map(({ tipo, lista }) => (
        <section key={tipo} id={anclaDe(tipo)} className="stack grupo-maquinas">
          <header className="section-head">
            <h2>{TITULO_TIPO[tipo] ?? tipo}</h2>
            <span className="muted small">{lista.length}</span>
          </header>
          <div className="maquinas">
            {lista.map((m) => {
              const cola = colas.get(m.id) ?? [];
              const actual = cola.find((t) => t.estado === 'En curso');
              const enCola = cola.filter((t) => t.estado === 'En cola').length;
              const resumen = fichas.get(claveFicha(m.slug));
              const pr = pronosticos.get(m.id);
              const toca = pr?.tareas.filter((p) => p.estado === 'toca').length ?? 0;
              const pronto = pr?.tareas.filter((p) => p.estado === 'pronto').length ?? 0;
              return (
                <Link key={m.id} href={`/maquinas/${m.slug}`} className="card stack maquina" data-estado-maquina={m.estado}>
                  <header className="maquina-head">
                    <div className="stack" style={{ gap: 2, minWidth: 0 }}>
                      <strong className="maquina-nombre">{m.apodo ?? m.nombre}</strong>
                      {m.apodo ? <span className="muted small">{m.nombre}</span> : null}
                    </div>
                    <span className="badge" data-estado-maquina={m.estado}>
                      {m.estado}
                    </span>
                  </header>
                  {m.ranuras > 1 ? <span className="muted small">{m.ranuras} ranuras</span> : null}

                  <ul className="ranuras">
                    {consumiblesDe(m).map((c) => (
                      <li key={c.ranura}>
                        {m.ranuras > 1 ? <span className="muted small ranura-num">{c.ranura}</span> : null}
                        {c.insumo || c.color ? (
                          <span className="small ranura-que">
                            {c.insumo ? `${c.insumo} ` : ''}
                            {c.color ? <Color nombre={c.color} /> : null}
                          </span>
                        ) : (
                          <span className="muted small">vacía</span>
                        )}
                        {c.carrete_id && c.gramos !== null ? (
                          <Gramos gramos={c.gramos} inicial={c.gramos_inicial ?? c.gramos} />
                        ) : null}
                      </li>
                    ))}
                  </ul>

                  {actual ? (
                    <span className="producto-avance">
                      Trabajando: {nombreTrabajo(actual, productos)} · {actual.piezas} pz
                    </span>
                  ) : null}
                  {pr && (pr.horas.total || pr.tareas.length) ? (
                    <span className="small maquina-horas">
                      <span className="muted">{horasTexto(pr.horas.total)} de impresión</span>
                      {toca ? (
                        <span className="badge" data-estado-mant="toca">
                          {toca} toca ya
                        </span>
                      ) : null}
                      {pronto ? (
                        <span className="badge" data-estado-mant="pronto">
                          {pronto} pronto
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  <span className="muted small">
                    {enCola ? `${enCola} en cola` : 'Cola vacía'}
                    {resumen?.pendientes
                      ? ` · ${resumen.pendientes} ${resumen.pendientes === 1 ? 'tarea' : 'tareas'}`
                      : ''}
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      ))}
      {!grupos.length && maquinas.length ? <p className="muted">Ninguna máquina en ese estado.</p> : null}

      <section className="card stack" id="anaqueles">
        <header className="section-head">
          <h2>Anaqueles de filamentos</h2>
          <span className="muted small">
            {abiertos.length
              ? `${abiertos.length} ${abiertos.length === 1 ? 'abierto' : 'abiertos'}${conPoco ? ` · ${conPoco} con poco` : ''}`
              : 'los abiertos que se usan ahora, no los carretes nuevos'}
          </span>
        </header>
        {aviso_anaquel ? <AvisoVisible texto={aviso_anaquel} /> : null}
        {abiertos.length > 1 ? (
          <nav className="row filters">
            <span className="muted small">Ordenar</span>
            {ORDENES_ANAQUEL.map((o) => (
              <Link key={o} href={hrefOrden(o)} className={`chip${orden === o ? ' chip-on' : ''}`}>
                {NOMBRE_ORDEN[o]}
              </Link>
            ))}
          </nav>
        ) : null}

        <div className="anaqueles">
          {anaqueles.map((a) => (
            <article key={a.id} className="anaquel stack">
              <header className="anaquel-head">
                <strong>{a.nombre}</strong>
                <span className="muted small">
                  {a.filamentos.length
                    ? `${a.filamentos.length} ${a.filamentos.length === 1 ? 'filamento' : 'filamentos'}`
                    : 'vacío'}
                  {a.nota ? ` · ${a.nota}` : ''}
                </span>
              </header>

              {a.filamentos.length ? (
                <ul className="anaquel-lista">
                  {a.filamentos.map((f, i) => {
                    const grupo = orden === 'material' && f.material !== a.filamentos[i - 1]?.material;
                    const cuantos = a.filamentos.filter((x) => x.material === f.material).length;
                    return [
                      grupo ? (
                        <li key={`g-${f.material}`} className="anaquel-grupo muted small">
                          {f.material} · {cuantos}
                        </li>
                      ) : null,
                      <FilaAnaquel key={f.id} f={f} orden={orden} anaqueles={anaqueles} />
                    ];
                  })}
                </ul>
              ) : null}

              <form action={agregarFilamentoAnaquelAction} className="row form anaquel-form anaquel-agregar" style={{ marginTop: 0 }}>
                <input type="hidden" name="anaquel_id" value={a.id} />
                <input type="hidden" name="orden" value={orden} />
                <input name="color" list="colores" placeholder="Color" aria-label="Color" required />
                <input name="material" list="materiales-anaquel" placeholder="Material" aria-label="Material" required />
                <select name="porcentaje" defaultValue="100" aria-label="Cuánto le queda">
                  {opcionesPorcentaje()}
                </select>
                <button type="submit" className="mini">
                  Agregar
                </button>
              </form>

              <details className="anaquel-mas">
                <summary className="small muted">Nombre o nota del anaquel</summary>
                <form action={anaquelAction} className="row form anaquel-form" style={{ marginTop: 6 }}>
                  <input type="hidden" name="id" value={a.id} />
                  <input type="hidden" name="orden" value={orden} />
                  <input name="nombre" defaultValue={a.nombre} aria-label="Nombre del anaquel" required />
                  <input name="nota" defaultValue={a.nota ?? ''} placeholder="Nota (ej. falta ponerlo)" aria-label="Nota del anaquel" />
                  <button type="submit" className="mini">
                    Guardar
                  </button>
                </form>
              </details>
            </article>
          ))}
        </div>

        <details>
          <summary className="small muted">Agregar otro anaquel</summary>
          <form action={anaquelAction} className="row form anaquel-form" style={{ marginTop: 6 }}>
            <input type="hidden" name="orden" value={orden} />
            <input name="nombre" placeholder={`Anaquel ${anaqueles.length + 1}`} aria-label="Nombre del anaquel" required />
            <input name="nota" placeholder="Nota (opcional)" aria-label="Nota del anaquel" />
            <button type="submit" className="mini">
              Agregar
            </button>
          </form>
        </details>

        <ListaColores />
        <datalist id="materiales-anaquel">
          {materiales.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </section>

      {repisa.length || aviso_filamento ? (
        <section className="card stack" id="repisa">
          <header className="section-head">
            <h2>Carretes en la repisa</h2>
            <span className="muted small">los que se quitaron con filamento; se cargan desde cada máquina</span>
          </header>
          {aviso_filamento ? <AvisoVisible texto={aviso_filamento} /> : null}
          <ul className="repisa stack">
            {repisa.map((c) => (
              <li key={c.id} className="row repisa-fila" style={{ margin: 0 }}>
                <span className="ranura-que">
                  {c.color ? <Color nombre={c.color} /> : null} {c.insumo ? <strong>{c.insumo}</strong> : null}
                  {c.nota ? <span className="muted small"> · {c.nota}</span> : null}
                </span>
                <Gramos gramos={c.gramos} inicial={c.gramos_inicial} />
                <form action={carreteRepisaAction} className="row mini-form">
                  <input type="hidden" name="carrete_id" value={c.id} />
                  <input type="hidden" name="accion" value="quedan" />
                  <input name="gramos" inputMode="decimal" placeholder="g" aria-label="Gramos que quedan" required />
                  <button type="submit" className="mini">
                    Quedan
                  </button>
                </form>
                <form action={carreteRepisaAction}>
                  <input type="hidden" name="carrete_id" value={c.id} />
                  <input type="hidden" name="accion" value="se_acabo" />
                  <button type="submit" className="mini">
                    Se acabó
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="card stack">
        <h2>Nueva máquina</h2>
        <form action={crearMaquinaAction} className="row form" style={{ marginTop: 0 }}>
          <input name="nombre" placeholder="Modelo (ej. Creality K1C)" required />
          <input name="apodo" placeholder="Apodo (opcional)" style={{ flex: '0 1 180px' }} />
          <select name="tipo" defaultValue="Impresora 3D" style={{ flex: '0 0 auto' }}>
            {TIPOS_MAQUINA.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <label className="row small" style={{ margin: 0, flex: '0 0 auto', gap: 6 }}>
            <span className="muted">Consumibles a la vez</span>
            <input name="ranuras" inputMode="numeric" defaultValue="1" style={{ width: 56, flex: '0 0 56px' }} />
          </label>
          <button type="submit">Agregar</button>
        </form>
        <span className="muted small">
          Consumibles a la vez: 4 para una impresora con AMS o multicolor, 1 para las demás.
        </span>
      </section>
    </div>
  );
}
