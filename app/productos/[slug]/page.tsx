import Link from 'next/link';
import { Color, ColoresForma, ListaColores } from '@/components/color';
import { notFound } from 'next/navigation';
import { CostoBadge, urlArchivo } from '@/components/producto-card';
import { AbrirGaleria, GaleriaFotos } from '@/components/galeria-fotos';
import { Markdown } from '@/components/markdown';
import { listTasks } from '@/lib/hartask/repositories/tasks';
import { CLOSED_STATUSES, TASK_STATUSES, type TaskStatus } from '@/lib/hartask/types';
import { Visor3D } from '@/components/visor-3d';
import {
  cantidad,
  type CostoVariante,
  costoDeVariante,
  costeoDe,
  listarInsumos,
  mismaVariante,
  nombreInsumo,
  pesos,
  type TipoInsumo,
  TIPOS_INSUMO
} from '@/lib/micho/costos';
import { obtenerFicha } from '@/lib/micho/fichas';
import {
  cajaSugerida,
  cajasQueQuedan,
  cabe,
  conHolgura,
  formatoMedidas,
  holguraCaja,
  leerMedidas,
  listarCajas,
  medidasDeModelo,
  medidasDelProducto,
  medidasEscritas,
  pesoPaquete,
  type Pieza
} from '@/lib/micho/medidas';
import { agrupar, claveArchivo, marcasDe, ROLES, seVeEn3D } from '@/lib/micho/modelos';
import {
  type Forma,
  filamentosDe3mf,
  formasDe,
  impresoraCorta,
  nombreFilamento,
  sugerenciasDe
} from '@/lib/micho/filamentos';
import { CUALQUIERA, NOMBRES_COLOR } from '@/lib/micho/colores';
import { type ClavePublicacion, PUBLICACIONES, publicacionesDe } from '@/lib/micho/publicaciones';
import {
  canalCompleto,
  claseGanancia,
  cuenta,
  envioDe,
  enviosDe,
  gananciaObjetivo,
  gananciaPara,
  listarCanales,
  paqueteDe,
  precioSugerido,
  preciosDe,
  textoGanancia
} from '@/lib/micho/precios';
import { disponiblesSet, movimientos, stockPorProducto } from '@/lib/micho/stock';
import { fabricarAction, salidaProductoAction, venderSetAction } from '../../stock/actions';
import {
  abrirCarpetaAction,
  guardarColoresAction,
  agregarHallazgoAction,
  agregarInsumoProductoAction,
  ponerPiezaAction,
  quitarPiezaAction,
  fijarPrecioAction,
  agregarTareaAction,
  cambiarEstadoTareaAction,
  fijarHolguraAction,
  guardarAvanceAction,
  guardarInfoAction,
  guardarMedidasProductoAction,
  guardarPaqueteAction,
  marcarArchivoAction,
  marcarPublicacionAction,
  quitarInsumoProductoAction,
  usarCajaAction
} from './actions';
import { detalleProducto, ESTADOS, listarProductos, rutaDeProducto } from '@/lib/micho/catalogo';
import { CopiarRuta } from '@/components/copiar-ruta';
import { impresionesDe, modelosDeMaquina } from '@/lib/micho/impresion';
import { ModelosImpresion } from './modelos';

export const dynamic = 'force-dynamic';

/** What each design extension is, so the list reads as "what can I cut/print". */
const TIPOS: Record<string, string> = {
  '.lbrn2': 'LightBurn',
  '.lbrn': 'LightBurn',
  '.gc': 'G-code láser',
  '.nc': 'G-code láser',
  '.gcode': 'G-code 3D',
  '.3mf': 'Proyecto 3D',
  '.stl': 'Modelo 3D',
  '.obj': 'Modelo 3D',
  '.step': 'CAD',
  '.svg': 'Vector',
  '.dxf': 'Vector',
  '.ai': 'Vector',
  '.orzx': 'MR Carve',
  '.pdf': 'PDF',
  '.json': 'Datos',
  '.zip': 'Comprimido'
};

function tamano(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** SQLite stores CURRENT_TIMESTAMP in UTC; shown in the machine's time. */
function fechaLocal(utc: string): string {
  const d = new Date(`${utc.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime())
    ? utc
    : d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
}

function sinAcentos(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function gramos(n: number): string {
  return `${Math.round(n)} g`;
}

/** Whether the real figure is worth showing: there is one and it is at least a cent below the business one. */
function menosReal(negocio: number | null, real: number | null): boolean {
  return negocio !== null && real !== null && negocio - real >= 0.005;
}

/** Where the summary's links jump to, in page order. */
const SECCIONES: [string, string][] = [
  ['tareas', 'Tareas'],
  ['modelos', 'Modelos'],
  ['filamentos', 'Colores'],
  ['costo', 'Lo que lleva'],
  ['precio', 'Envío y precio'],
  ['stock', 'Stock'],
  ['info', 'Información'],
  ['hallazgos', 'Hallazgos'],
  ['fotos', 'Fotos']
];

/** What a product takes, in the blocks a person thinks of it in. */
const BLOQUES: { titulo: string; tipos: TipoInsumo[] }[] = [
  { titulo: 'Material', tipos: ['Material'] },
  { titulo: 'Electrónica y componentes', tipos: ['Componente'] },
  { titulo: 'Empaque y envío', tipos: ['Empaque'] },
  { titulo: 'Consumibles', tipos: ['Consumible'] },
  { titulo: 'Máquina y mano de obra', tipos: ['Máquina', 'Mano de obra'] },
  { titulo: 'Otros', tipos: ['Otro'] }
];

/** Picks the variant the page shows; `ancla` is the section to land on. */
function VarianteChips({
  slug,
  variantes,
  elegida,
  ancla
}: {
  slug: string;
  variantes: CostoVariante[];
  elegida: CostoVariante | null;
  ancla?: string;
}) {
  if (!variantes.length) return null;
  return (
    <nav className="chips" aria-label="Variantes">
      {variantes.map((x) => (
        <Link
          key={x.nombre}
          href={`/productos/${slug}?v=${encodeURIComponent(x.nombre)}${ancla ? `#${ancla}` : ''}`}
          scroll={!!ancla}
          className={`chip${x.nombre === elegida?.nombre ? ' chip-on' : ''}`}
        >
          {x.nombre} · {pesos(x.total)}
          {x.completo ? '' : ' (incompleto)'}
        </Link>
      ))}
    </nav>
  );
}

/** Where a validated product is already for sale: one check per place, each its own form. */
/**
 * The colours of one way of printing the product, one field per filament, its
 * 3mf and a note. Editing shows one empty field more than it has, so a colour
 * can be added without another form.
 */
function FormaForm({
  slug,
  forma,
  colores = forma?.colores ?? [],
  archivo = forma?.archivo ?? null,
  archivos3mf,
  boton
}: {
  slug: string;
  forma?: Forma;
  colores?: string[];
  archivo?: string | null;
  archivos3mf: string[];
  boton: string;
}) {
  const campos = Math.min(8, Math.max(3, colores.length + 1));
  return (
    <form action={guardarColoresAction} className="row forma-form">
      <input type="hidden" name="slug" value={slug} />
      {forma ? <input type="hidden" name="id" value={forma.id} /> : null}
      {Array.from({ length: campos }, (_, i) => (
        <input
          key={i}
          name="color"
          list="colores-forma"
          defaultValue={colores[i] ?? ''}
          placeholder={`Color ${i + 1}`}
          aria-label={`Color ${i + 1}`}
          className="forma-color"
        />
      ))}
      {archivos3mf.length ? (
        <select name="archivo" defaultValue={archivo ?? ''} aria-label="3mf">
          <option value="">Sin 3mf</option>
          {archivos3mf.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      ) : null}
      <input name="nota" defaultValue={forma?.nota ?? ''} placeholder="Nota (variante, con AMS…)" aria-label="Nota" className="forma-nota" />
      <button type="submit" className="mini">
        {boton}
      </button>
      {forma ? (
        <button type="submit" name="quitar" value="1" className="mini">
          Quitar
        </button>
      ) : null}
    </form>
  );
}

function Publicaciones({ slug, hechas }: { slug: string; hechas: Map<ClavePublicacion, string> }) {
  return (
    <section className="card publicaciones" id="publicado" aria-label="Dónde está publicado">
      {PUBLICACIONES.map((pub) => {
        const desde = hechas.get(pub.clave);
        return (
          <form key={pub.clave} action={marcarPublicacionAction}>
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="clave" value={pub.clave} />
            <input type="hidden" name="publicado" value={desde ? '0' : '1'} />
            <button
              type="submit"
              className="publicacion"
              aria-pressed={!!desde}
              title={desde ? 'Quitar la marca' : 'Marcar como publicado'}
            >
              <span className="publicacion-caja" aria-hidden="true">
                {desde ? '✓' : ''}
              </span>
              <span className="stack" style={{ gap: 0 }}>
                <strong>{pub.nombre}</strong>
                <span className="muted small">{desde ? `desde ${desde}` : pub.detalle}</span>
              </span>
            </button>
          </form>
        );
      })}
    </section>
  );
}

function EstadoBoton({ publicId, status, label }: { publicId: string; status: TaskStatus; label: string }) {
  return (
    <form action={cambiarEstadoTareaAction}>
      <input type="hidden" name="public_id" value={publicId} />
      <input type="hidden" name="status" value={status} />
      <button type="submit" className="mini">
        {label}
      </button>
    </form>
  );
}

export default async function ProductoPage({
  params,
  searchParams
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ faltan?: string; aviso?: string; vendido?: string; v?: string; aviso_stock?: string }>;
}) {
  const { slug } = await params;
  const { faltan, aviso, vendido, v, aviso_stock } = await searchParams;
  const p = detalleProducto(slug);
  if (!p) notFound();

  const ficha = obtenerFicha(slug);
  const costeo = costeoDe(slug);
  // Variants that take different things are costed and priced one at a time (?v=).
  const variantes = costeo?.variantes ?? [];
  const elegida = costeo ? (costoDeVariante(costeo, v) ?? variantes[0]) : null;
  const varianteElegida = elegida?.nombre || null;
  // What the real prices save on one piece: the profit at real cost is that much more.
  const ahorroReal = elegida && menosReal(elegida.total, elegida.total_real) ? elegida.total - elegida.total_real : 0;
  const insumos = listarInsumos();
  const todoElStock = stockPorProducto();
  const stock = todoElStock.get(slug);
  // A set: the products it is made of, how many of it they make, and the rest of the catalogue to pick from.
  const piezasSet = costeo?.piezas ?? [];
  const disponibles = disponiblesSet(piezasSet, todoElStock);
  const otros = listarProductos().filter((x) => x.slug && x.slug !== slug);
  const nombres = new Map(otros.map((x) => [x.slug!, x.nombre]));
  const canales = listarCanales();
  const precios = preciosDe(slug, varianteElegida);
  const envios = enviosDe(slug);
  const paquete = paqueteDe(slug);
  const peso = pesoPaquete(slug);
  const ganancia = gananciaObjetivo();
  const marcas = marcasDe(slug);
  const grupos = agrupar(p.archivos, marcas);
  // Filament colours: the ways of printing it, and what its 3mf say when they are not linked yet.
  const formas = formasDe(slug);
  const sugerencias = sugerenciasDe(p.archivos, marcas, formas);
  const archivos3mf = grupos
    .flatMap(([, l]) => l)
    .filter((a) => a.ext.toLowerCase() === '.3mf')
    .map((a) => a.clave);
  const porClave = new Map(p.archivos.map((a) => [claveArchivo(a), a]));
  const seFabrican = grupos.flatMap(([, l]) => l).filter((a) => a.rol === 'Se fabrica').length;
  // Full path on the PC: the browser only downloads the files, the Explorer opens them.
  const rutaCarpeta = p.carpeta ? rutaDeProducto(p.carpeta) : null;
  const cajas = costeo?.lineas.filter((l) => l.tipo === 'Empaque').map((l) => l.insumo) ?? [];

  // The box: the product's size from what was written, its name or its models
  // (what gets made, or its only model while nothing is marked).
  const modelos3D = grupos.flatMap(([, l]) => l).filter((a) => seVeEn3D(a.ext));
  const marcados = modelos3D.filter((a) => a.rol === 'Se fabrica');
  const aMedir = marcados.length ? marcados : modelos3D.length === 1 ? modelos3D : [];
  const medidasArchivo = new Map(aMedir.map((a) => [a.clave, medidasDeModelo(a)]));
  const piezas: Pieza[] = aMedir.flatMap((a) => {
    const m = medidasArchivo.get(a.clave);
    return m ? [{ nombre: a.clave, medidas: m }] : [];
  });
  const escritas = medidasEscritas(slug);
  const delProducto = medidasDelProducto({ escritas, nombre: p.nombre, piezas });
  const holgura = holguraCaja();
  const todasCajas = listarCajas();
  const quedan = delProducto ? cajasQueQuedan(delProducto.medidas, todasCajas, holgura) : [];
  const sugerida = cajaSugerida(quedan);
  const cajaActual = todasCajas.find((c) => costeo?.lineas.some((l) => l.insumo_id === c.insumo_id)) ?? null;
  const solo3mf = !modelos3D.length && p.archivos.some((a) => a.ext === '.3mf');
  // Model cards: every 3D model with its sheet and how it prints on each kind of machine.
  const impresiones = impresionesDe(slug);
  const medidasModelos = new Map(modelos3D.map((a) => [a.clave, medidasArchivo.get(a.clave) ?? medidasDeModelo(a)]));
  const listos = grupos
    .flatMap(([, l]) => l)
    .filter((a) => ['.3mf', '.gcode', '.bgcode'].includes(a.ext.toLowerCase()))
    .map((a) => a.clave);
  const movs = movimientos({ slug, limite: 10 });
  const abiertas = ficha?.subtareas.filter((t) => !CLOSED_STATUSES.includes(t.status)) ?? [];
  const cerradas = ficha?.subtareas.filter((t) => CLOSED_STATUSES.includes(t.status)) ?? [];

  // Board tasks that name this product's folder but are not in its ficha:
  // a loose match, good enough to point the way.
  const propias = new Set([ficha?.tarea.id, ...(ficha?.subtareas.map((t) => t.id) ?? [])]);
  const clave = sinAcentos(p.carpeta!.split('/').pop() ?? '');
  const relacionadas = clave
    ? listTasks({ includeClosed: false }).filter(
        (t) => !propias.has(t.id) && sinAcentos(`${t.title} ${t.next_action ?? ''}`).includes(clave)
      )
    : [];

  return (
    <div className="stack sections">
      <ListaColores />
      <Link href="/productos" className="muted small">
        ← Productos
      </Link>

      <header className="stack" style={{ gap: 8 }}>
        <h1 className="detail-title">{p.nombre}</h1>
        <span className="row" style={{ margin: 0 }}>
          <span className="badge" data-estado={p.estado}>
            {p.detalle ?? p.estado}
          </span>
          <span className="category">{p.tecnica}</span>
          {p.canales ? <span className="badge">{p.canales}</span> : null}
          {ficha ? (
            <Link href={`/tasks/${ficha.tarea.public_id}`} className="task-link small">
              Ficha {ficha.tarea.public_id}
            </Link>
          ) : null}
        </span>
      </header>

      {p.estado === 'Listo' ? <Publicaciones slug={slug} hechas={publicacionesDe(slug)} /> : null}

      <article className="card stack" id="resumen">
        <div className="resumen-cuerpo">
          {p.fotos[0] ? (
            <AbrirGaleria className="resumen-foto">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={urlArchivo(p.fotos[0].ruta)} alt={p.nombre} />
            </AbrirGaleria>
          ) : null}
          <div className="stack resumen-datos" style={{ gap: 10 }}>
            <div className="resumen-cifras">
              <a href="#costo" className="cifra">
                <span className="muted small">Costo por pieza</span>
                <strong>{elegida ? pesos(elegida.total) : '—'}</strong>
                {elegida && menosReal(elegida.total, elegida.total_real) ? (
                  <span className="small">real {pesos(elegida.total_real)}</span>
                ) : null}
                <span className={`small ${!elegida || !elegida.completo ? 'margen-bajo' : 'muted'}`}>
                  {!costeo || !elegida
                    ? 'sin costeo'
                    : variantes.length
                      ? `${elegida.nombre}${elegida.completo ? '' : ', incompleto'} · ${variantes.length} variantes`
                      : !costeo.completo
                      ? 'incompleto'
                      : [
                          costeo.piezas.length ? `${costeo.piezas.length} ${costeo.piezas.length === 1 ? 'producto' : 'productos'}` : '',
                          costeo.lineas.length ? `${costeo.lineas.length} ${costeo.lineas.length === 1 ? 'insumo' : 'insumos'}` : ''
                        ]
                          .filter(Boolean)
                          .join(' + ')}
                </span>
              </a>
              <a href="#stock" className="cifra">
                <span className="muted small">Stock</span>
                <strong>{disponibles ? disponibles.total : stock?.total ?? 0} pz</strong>
                <span className="muted small">{disponibles ? 'se pueden armar' : 'listas'}</span>
              </a>
              <a href="#modelos" className="cifra">
                <span className="muted small">Archivos</span>
                <strong>{p.archivos.length}</strong>
                <span className="muted small">{seFabrican ? `${seFabrican} se fabrican` : 'sin marcar'}</span>
              </a>
            </div>
            <VarianteChips slug={slug} variantes={variantes} elegida={elegida} />
            {canales.length ? (
              <ul className="sin-vinetas stack" style={{ gap: 4 }}>
                {canales.map((c) => {
                  const precio = precios.get(c.id);
                  const envio = envioDe(c, envios);
                  const r = precio !== undefined && elegida ? cuenta(precio, elegida.total, c, envio) : null;
                  const sugerido = elegida ? precioSugerido(elegida.total, c, ganancia, envio) : null;
                  return (
                    <li key={c.id} className="row small" style={{ margin: 0, gap: 6 }}>
                      <a href="#precio" className="task-link">
                        {c.nombre}
                      </a>
                      {precio !== undefined ? (
                        <>
                          <span>cobras {pesos(precio)}</span>
                          {r ? (
                            <span className={claseGanancia(r.ganancia, r.costo, ganancia)}>
                              · te quedan {pesos(r.ganancia)} ({r.margen.toFixed(0)}%)
                            </span>
                          ) : null}
                          {r && ahorroReal ? <span className="muted">· real {pesos(r.ganancia + ahorroReal)}</span> : null}
                        </>
                      ) : (
                        <span className="muted">sin precio{sugerido !== null ? ` · sugerido ${pesos(sugerido)}` : ''}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        </div>
        {p.notas ? (
          <p className="small" style={{ margin: 0 }}>
            <span className="muted">Notas del catálogo: </span>
            {p.notas}
          </p>
        ) : null}
        <span className="muted small">
          Carpeta <code>{p.carpeta}</code>
          {!p.existe ? <span className="blocked"> · no existe en disco</span> : null}
        </span>
        <nav className="chips" aria-label="Secciones">
          {SECCIONES.map(([id, nombre]) => (
            <a key={id} href={`#${id}`} className="chip">
              {nombre}
            </a>
          ))}
        </nav>
      </article>

      <section className="card stack" id="como-va">
        <header className="section-head">
          <h2>Cómo va</h2>
          {ficha ? (
            <span className="badge" data-status={ficha.tarea.status}>
              {ficha.tarea.status}
            </span>
          ) : null}
        </header>
        {ficha?.tarea.next_action ? (
          <dl className="handoff">
            <dt>Siguiente paso</dt>
            <dd className="next-step">{ficha.tarea.next_action}</dd>
          </dl>
        ) : (
          <p className="muted small">Todavía no hay siguiente paso.</p>
        )}
        <details>
          <summary className="small muted">Cambiar</summary>
          <form action={guardarAvanceAction} className="row form">
            <input type="hidden" name="slug" value={slug} />
            <select name="status" defaultValue={ficha?.tarea.status ?? 'BACKLOG'} style={{ flex: '0 0 auto' }}>
              {TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <input name="next_action" defaultValue={ficha?.tarea.next_action ?? ''} placeholder="¿Qué sigue?" />
            <button type="submit">Guardar</button>
          </form>
        </details>
      </section>

      <section className="card stack" id="tareas">
        <header className="section-head">
          <h2>Tareas</h2>
          {abiertas.length ? <span className="muted small">{abiertas.length} pendientes</span> : null}
        </header>
        {abiertas.length ? (
          <ul className="linked-list">
            {abiertas.map((t) => (
              <li key={t.id} className="row tarea-fila" style={{ margin: 0 }}>
                <span className="badge" data-status={t.status}>
                  {t.status}
                </span>
                <Link href={`/tasks/${t.public_id}`} className="task-link small">
                  {t.public_id}
                </Link>
                <span className="small tarea-titulo">{t.title}</span>
                {t.priority === 3 ? <span className="category">alta</span> : null}
                <span className="tarea-acciones">
                  {t.status !== 'IN_PROGRESS' ? (
                    <EstadoBoton publicId={t.public_id} status="IN_PROGRESS" label="Empezar" />
                  ) : null}
                  <EstadoBoton publicId={t.public_id} status="DONE" label="Hecha" />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">Sin tareas pendientes.</p>
        )}
        <form action={agregarTareaAction} className="row form">
          <input type="hidden" name="slug" value={slug} />
          <input name="title" placeholder="Nueva tarea para este producto" required />
          <select name="priority" defaultValue="2" style={{ flex: '0 0 auto' }}>
            <option value="3">Alta</option>
            <option value="2">Media</option>
            <option value="1">Baja</option>
          </select>
          <button type="submit">Agregar</button>
        </form>
        {cerradas.length ? (
          <details>
            <summary className="small muted">{cerradas.length} terminadas</summary>
            <ul className="linked-list" style={{ marginTop: 10 }}>
              {cerradas.map((t) => (
                <li key={t.id} className="row tarea-fila" style={{ margin: 0, opacity: 0.7 }}>
                  <span className="badge" data-status={t.status}>
                    {t.status}
                  </span>
                  <span className="small tarea-titulo">{t.title}</span>
                  <span className="tarea-acciones">
                    <EstadoBoton publicId={t.public_id} status="BACKLOG" label="Reabrir" />
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {relacionadas.length ? (
          <div className="stack" style={{ gap: 6 }}>
            <span className="muted small">En el tablero y parecen de este producto:</span>
            <ul className="linked-list">
              {relacionadas.map((t) => (
                <li key={t.id} className="row" style={{ margin: 0 }}>
                  <span className="badge" data-status={t.status}>
                    {t.status}
                  </span>
                  <Link href={`/tasks/${t.public_id}`} className="task-link small">
                    {t.public_id}
                  </Link>
                  <span className="small">{t.title.replace(/\*\*|`/g, '')}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section className="card stack" id="modelos">
        <header className="section-head">
          <h2>Modelos y archivos</h2>
          {p.archivos.length ? <span className="muted small">{p.archivos.length}</span> : null}
        </header>
        {grupos.length ? (
          grupos.map(([grupo, lista]) => (
            <div key={grupo} className="stack" style={{ gap: 6 }}>
              <h3 className="calc-sub">
                {grupo} <span className="muted small">{lista.length}</span>
              </h3>
              {grupo === 'Modelos 3D' ? (
                <ModelosImpresion
                  slug={slug}
                  modelos={lista}
                  impresiones={impresiones}
                  medidas={medidasModelos}
                  listos={listos}
                  maquinas={modelosDeMaquina()}
                />
              ) : (
              <ul className="sin-vinetas stack" style={{ gap: 6 }}>
                {lista.map((a) => (
                  <li key={a.clave} className="archivo">
                    <div className="row" style={{ margin: 0, gap: 8 }}>
                      <a href={urlArchivo(a.ruta)} className="task-link archivo-nombre">
                        {a.clave}
                      </a>
                      {a.produccion ? <span className="badge produccion">Producción</span> : null}
                      {a.rol ? (
                        <span className="badge" data-rol={a.rol}>
                          {a.rol}
                        </span>
                      ) : null}
                      <span className="muted small">
                        {TIPOS[a.ext] ?? a.ext.replace('.', '').toUpperCase()} · {tamano(a.bytes)}
                        {medidasArchivo.get(a.clave) ? ` · ${formatoMedidas(medidasArchivo.get(a.clave)!)}` : ''}
                      </span>
                    </div>
                    {a.nota ? <span className="small">{a.nota}</span> : null}
                    <div className="row" style={{ margin: 0, gap: 8 }}>
                      {seVeEn3D(a.ext) ? <Visor3D url={urlArchivo(a.ruta)} ext={a.ext.toLowerCase()} bytes={a.bytes} /> : null}
                      <details className="mini-details">
                        <summary className="small muted">{a.rol || a.nota ? 'Editar' : 'Marcar qué es'}</summary>
                        <form action={marcarArchivoAction} className="row" style={{ margin: 0 }}>
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="archivo" value={a.clave} />
                          <select name="rol" defaultValue={a.rol ?? ''} aria-label="Qué es" style={{ flex: '0 1 150px' }}>
                            <option value="">Sin marcar</option>
                            {ROLES.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                          <input name="nota" defaultValue={a.nota ?? ''} placeholder="Nota (tapón, versión hueca, escala…)" aria-label="Nota" />
                          <button type="submit" className="mini">
                            Guardar
                          </button>
                        </form>
                      </details>
                    </div>
                  </li>
                ))}
              </ul>
              )}
            </div>
          ))
        ) : (
          <p className="muted small">Sin archivos todavía: los modelos se guardan en la carpeta del producto y aparecen aquí.</p>
        )}
        {p.truncado ? <p className="muted small">La carpeta tiene más archivos de los que se muestran.</p> : null}
        <span className="muted small">
          Toca un modelo para verlo en 3D, decir qué pieza es y cuántas lleva, y anotar cómo se imprime en cada máquina
          (de un 3mf se leen solos). “Se fabrica”: el que mandas a la impresora o al láser (también el tapón u otras
          piezas). “Original”: de donde salió. “Prueba”: versiones que ya no se usan.
        </span>
        {rutaCarpeta ? (
          <div className="stack" style={{ gap: 4 }}>
            <span className="muted small">Carpeta en la PC (pégala en el Explorador para abrir los archivos):</span>
            <CopiarRuta ruta={rutaCarpeta} abrir={abrirCarpetaAction.bind(null, slug)} />
          </div>
        ) : null}
      </section>

      <section className="card stack" id="filamentos">
        <datalist id="colores-forma">
          {[CUALQUIERA, ...NOMBRES_COLOR].map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        <header className="section-head">
          <h2>Colores de filamento</h2>
          {formas.length ? (
            <span className="muted small">{formas.length === 1 ? '1 forma de imprimirlo' : `${formas.length} formas de imprimirlo`}</span>
          ) : null}
          <Link href="/colores" className="task-link small">
            Qué imprimo con lo cargado →
          </Link>
        </header>
        {formas.length ? (
          <ul className="sin-vinetas stack" style={{ gap: 6 }}>
            {formas.map((f) => {
              const a = f.archivo ? porClave.get(f.archivo) : undefined;
              const info = a ? filamentosDe3mf(a) : null;
              return (
                <li key={f.id} className="archivo">
                  <div className="row" style={{ margin: 0, gap: 8 }}>
                    <ColoresForma colores={f.colores} />
                    <span className="muted small">{f.colores.length === 1 ? '1 color' : `${f.colores.length} colores`}</span>
                  </div>
                  {f.archivo ? (
                    a ? (
                      <span className="small">
                        <a href={urlArchivo(a.ruta)} className="task-link archivo-nombre">
                          {f.archivo}
                        </a>
                        {impresoraCorta(info?.impresora) ? <span className="muted"> · para {impresoraCorta(info?.impresora)}</span> : null}
                      </span>
                    ) : (
                      <span className="small muted">{f.archivo} (ya no está en la carpeta)</span>
                    )
                  ) : null}
                  {f.nota ? <span className="small">{f.nota}</span> : null}
                  <details className="mini-details">
                    <summary className="small muted">Editar</summary>
                    <FormaForm slug={slug} forma={f} archivos3mf={archivos3mf} boton="Guardar" />
                  </details>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted small" style={{ margin: 0 }}>
            Todavía no dice con qué colores se imprime, así que no sale en “Qué imprimo”.
          </p>
        )}
        {sugerencias.length ? (
          <div className="stack" style={{ gap: 6 }}>
            <h3 className="calc-sub">Lo que dicen sus 3mf</h3>
            <ul className="sin-vinetas stack" style={{ gap: 6 }}>
              {sugerencias.map((s) => (
                <li key={s.archivos[0].clave} className="archivo">
                  <span className="colores-forma">
                    {s.filamentos.map((f) => (
                      <span key={f.n} title={[f.hex, f.perfil].filter(Boolean).join(' · ')}>
                        <Color nombre={nombreFilamento(f) ?? '?'} css={f.hex} />
                        {f.manual ? <span className="muted small"> (a mano)</span> : null}
                      </span>
                    ))}
                  </span>
                  <span className="small muted archivo-nombre">
                    {s.archivos[0].clave}
                    {s.archivos.length > 1 ? ` y ${s.archivos.length - 1} más con los mismos colores` : ''}
                    {impresoraCorta(s.archivos[0].impresora) ? ` · para ${impresoraCorta(s.archivos[0].impresora)}` : ''}
                  </span>
                  <FormaForm
                    slug={slug}
                    colores={s.colores}
                    archivo={s.archivos[0].clave}
                    archivos3mf={archivos3mf}
                    boton="Usar estos colores"
                  />
                </li>
              ))}
            </ul>
            <span className="muted small">
              El nombre sale del color del filamento en el slicer: corrígelo antes de usarlo si no es el de verdad (un
              3mf de un solo color a veces trae el blanco de siempre).
            </span>
          </div>
        ) : null}
        <details>
          <summary className="small">Agregar colores a mano</summary>
          <FormaForm slug={slug} archivos3mf={archivos3mf} boton="Agregar" />
        </details>
        <span className="muted small">
          Cada renglón es una forma de imprimirlo, con los colores que lleva juntos. Si se vende en varios colores, uno
          por color. “Cualquiera” = un color que puede ser el que sea.
        </span>
      </section>

      <section className="card stack" id="costo">
        <header className="section-head">
          <h2>Lo que lleva</h2>
          <CostoBadge costeo={costeo} />
          <Link href="/insumos" className="muted small" style={{ marginLeft: 'auto' }}>
            Insumos y precios →
          </Link>
        </header>
        {costeo ? (
          <div className="tabla-wrap">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Insumo</th>
                  <th>Cantidad</th>
                  <th>Color</th>
                  <th style={{ textAlign: 'right' }}>Precio</th>
                  <th style={{ textAlign: 'right' }}>Subtotal</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {piezasSet.length
                  ? [
                      <tr key="g-piezas" className="grupo-insumos">
                        <td colSpan={4}>Productos que lo forman</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {pesos(piezasSet.reduce((t, x) => t + (x.subtotal ?? 0), 0))}
                        </td>
                        <td />
                      </tr>,
                      ...piezasSet.map((x) => (
                        <tr key={`p-${x.slug}`}>
                          <td>
                            <Link href={`/productos/${x.slug}`} className="task-link">
                              {nombres.get(x.slug) ?? x.slug}
                            </Link>
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>{x.cantidad} pz</td>
                          <td>{x.variante ? <Color nombre={x.variante} /> : <span className="muted small">al vender</span>}</td>
                          <td className="muted" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            {x.costeo ? (
                              `${pesos(x.unitario ?? 0)} / pz${x.sinEmpaque ? ', sin su caja' : ''}${x.completo ? '' : ' (incompleto)'}`
                            ) : (
                              <Link href={`/productos/${x.slug}#costo`} className="blocked small">
                                sin costeo
                              </Link>
                            )}
                          </td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{x.subtotal === null ? '—' : pesos(x.subtotal)}</td>
                          <td style={{ textAlign: 'right' }}>
                            <form action={quitarPiezaAction}>
                              <input type="hidden" name="slug" value={slug} />
                              <input type="hidden" name="pieza" value={x.slug} />
                              <button type="submit" className="mini" aria-label={`Quitar ${nombres.get(x.slug) ?? x.slug}`}>
                                Quitar
                              </button>
                            </form>
                          </td>
                        </tr>
                      ))
                    ]
                  : null}
                {BLOQUES.map(({ titulo, tipos }) => {
                  const lineas = costeo.lineas.filter((l) => tipos.includes(l.tipo));
                  if (!lineas.length) return null;
                  // With variants, what the variant on show takes; the other variants' lines are greyed out.
                  const deOtra = (l: (typeof lineas)[number]) => !!l.variante && !mismaVariante(l.variante, varianteElegida);
                  const subtotal = lineas.filter((l) => !deOtra(l)).reduce((s, l) => s + (l.subtotal ?? 0), 0);
                  return [
                    <tr key={`g-${titulo}`} className="grupo-insumos">
                      <td colSpan={4}>{titulo}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{pesos(subtotal)}</td>
                      <td />
                    </tr>,
                    ...lineas.map((l) => (
                      <tr key={l.id} className={deOtra(l) ? 'muted' : undefined}>
                        <td>
                          {l.insumo}
                          {l.variante ? <div className="small">solo en: {l.variante}</div> : null}
                          {l.nota ? <div className="muted small">{l.nota}</div> : null}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {cantidad(l.cantidad)} {l.unidad}
                        </td>
                        <td>
                          <Color nombre={l.color} />
                        </td>
                        <td className="muted" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {l.precio === null ? (
                            <Link href="/insumos" className="blocked small">
                              sin precio
                            </Link>
                          ) : (
                            `${pesos(l.precio)} / ${l.unidad}`
                          )}
                          {menosReal(l.precio, l.precio_real) ? <div className="small">real {pesos(l.precio_real!)}</div> : null}
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {l.subtotal === null ? '—' : pesos(l.subtotal)}
                          {menosReal(l.subtotal, l.subtotal_real) ? (
                            <div className="small muted">real {pesos(l.subtotal_real!)}</div>
                          ) : null}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <form action={quitarInsumoProductoAction}>
                            <input type="hidden" name="id" value={l.id} />
                            <button type="submit" className="mini" aria-label={`Quitar ${l.insumo}`}>
                              Quitar
                            </button>
                          </form>
                        </td>
                      </tr>
                    ))
                  ];
                })}
                {(variantes.length ? variantes : [elegida!]).map((x) => (
                  <tr key={`total-${x.nombre}`}>
                    <td colSpan={4} style={{ textAlign: 'right' }}>
                      <strong>
                        Costo de producción{x.nombre ? ` · ${x.nombre}` : ''}
                        {x.completo ? '' : ' (incompleto)'}
                      </strong>
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <strong>{pesos(x.total)}</strong>
                      {menosReal(x.total, x.total_real) ? <div className="small muted">real {pesos(x.total_real)}</div> : null}
                    </td>
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted small">
            Sin costeo todavía. Agrega lo que lleva una pieza: material, electrónica, la caja de envío, tiempo de
            máquina… o sácalo con la{' '}
            <Link href="/calculadora" className="task-link">
              Calculadora
            </Link>{' '}
            y guárdalo aquí.
          </p>
        )}
        {insumos.length ? (
          <form action={agregarInsumoProductoAction} className="row form">
            <input type="hidden" name="slug" value={slug} />
            <select name="insumo_id" required defaultValue="" style={{ flex: '1 1 180px' }}>
              <option value="" disabled>
                Insumo…
              </option>
              {TIPOS_INSUMO.map((t) => {
                const deTipo = insumos.filter((i) => i.tipo === t);
                return deTipo.length ? (
                  <optgroup key={t} label={t}>
                    {deTipo.map((i) => (
                      <option key={i.id} value={i.id}>
                        {nombreInsumo(i)} ({i.unidad})
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
            <input name="cantidad" inputMode="decimal" placeholder="Cantidad" required style={{ flex: '0 1 110px' }} />
            <input name="color" list="colores" placeholder="Color (opcional)" style={{ flex: '0 1 150px' }} />
            <input name="nota" placeholder="Nota (opcional)" />
            <input
              name="variante"
              list="variantes-producto"
              placeholder="Solo en la variante… (opcional)"
              aria-label="Solo para esta variante"
              style={{ flex: '0 1 200px' }}
            />
            <datalist id="variantes-producto">
              {variantes.map((x) => (
                <option key={x.nombre} value={x.nombre} />
              ))}
            </datalist>
            <button type="submit">Agregar</button>
          </form>
        ) : (
          <p className="small">
            Primero da de alta tus insumos en <Link href="/insumos" className="task-link">Insumos</Link>.
          </p>
        )}
        {aviso ? <p className="blocked small" style={{ margin: 0 }}>No se agregó: {aviso}.</p> : null}
        <details open={piezasSet.length > 0}>
          <summary className="small muted">
            {piezasSet.length ? 'Agregar otro producto que lo forma' : '¿Se forma de otros productos? (set, pareja…)'}
          </summary>
          <form action={ponerPiezaAction} className="row form" style={{ marginTop: 8 }}>
            <input type="hidden" name="slug" value={slug} />
            <select name="pieza" required defaultValue="" style={{ flex: '1 1 220px' }} aria-label="Producto que lo forma">
              <option value="" disabled>
                Producto…
              </option>
              {ESTADOS.map((estado) => (
                <optgroup key={estado} label={estado}>
                  {otros
                    .filter((x) => x.estado === estado)
                    .map((x) => (
                      <option key={x.slug} value={x.slug!}>
                        {x.nombre}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <input name="cantidad" inputMode="numeric" defaultValue="1" aria-label="Cuántos lleva" style={{ flex: '0 1 70px' }} />
            <input name="variante" list="colores" placeholder="Variante fija (opcional)" style={{ flex: '0 1 180px' }} />
            <button type="submit">Agregar</button>
          </form>
          <span className="muted small">
            Su costo se suma al de este producto, y al vender este se descuenta del stock de cada pieza. Sin variante fija
            (un color), se elige al vender.
          </span>
        </details>
        <span className="muted small">
          Por pieza: si una hoja de MDF rinde 2 piezas, pon 0.5 hojas; las horas de máquina en horas (30 min = 0.5). ¿Falta
          la caja o la electrónica? Dalas de alta en <Link href="/insumos" className="task-link">Insumos</Link> como
          Empaque o Componente. Si una variante lleva algo distinto (3 mosquetones en vez de 10 velcros), escribe su
          nombre en “Solo en la variante”: lo que no tiene variante lo llevan todas, y cada variante tiene su costo, su
          precio y su stock.
        </span>
      </section>

      <section className="card stack" id="precio">
        <header className="section-head">
          <h2>Envío y precio de venta</h2>
          <span className="muted small">
            ganancia objetivo{' '}
            {elegida
              ? `${pesos(gananciaPara(elegida.total, ganancia))} (${textoGanancia(ganancia)})`
              : textoGanancia(ganancia)}
          </span>
          <Link href="/canales" className="muted small" style={{ marginLeft: 'auto' }}>
            Canales y comisiones →
          </Link>
        </header>
        <div className="stack" id="caja" style={{ gap: 6 }}>
          <h3 className="calc-sub">Caja</h3>
          <form action={guardarMedidasProductoAction} className="row" style={{ margin: 0 }}>
            <input type="hidden" name="slug" value={slug} />
            <span className="muted small">Producto sin empacar</span>
            <input
              name="medidas"
              defaultValue={escritas ?? ''}
              placeholder={delProducto && delProducto.origen !== 'escritas' ? formatoMedidas(delProducto.medidas) : 'ej. 8×8×12 cm'}
              aria-label="Medidas del producto sin empacar"
              style={{ flex: '1 1 160px' }}
            />
            <label className="row campo-num">
              <input
                name="peso_producto_g"
                inputMode="decimal"
                defaultValue={paquete.peso_producto_g ?? ''}
                placeholder={peso.dePiezas && peso.producto !== null ? String(Math.round(peso.producto)) : '?'}
                aria-label="Peso del producto sin empacar en gramos"
              />
              <span className="muted small">g</span>
            </label>
            <button type="submit" className="mini">
              Guardar
            </button>
          </form>
          <span className="muted small">
            {escritas && !leerMedidas(escritas)
              ? `No entendí “${escritas}”: escríbelas como 8×8×12 cm (o en mm). `
              : null}
            {!delProducto
              ? solo3mf
                ? 'Los .3mf todavía no se miden: escribe las medidas o guarda el STL en su carpeta para sugerir la caja.'
                : modelos3D.length > 1
                  ? 'Marca como “Se fabrica” los STL/OBJ que se imprimen, o escribe las medidas, para sugerir la caja.'
                  : 'Escribe sus medidas, o guarda su STL en la carpeta, para sugerir la caja.'
              : delProducto.origen === 'escritas'
                ? `${formatoMedidas(delProducto.medidas)}, escritas a mano: mandan sobre el nombre y los modelos.`
                : delProducto.origen === 'nombre'
                  ? `${formatoMedidas(delProducto.medidas)}, del nombre del producto. Si no son las del producto armado, escribe las buenas.`
                  : delProducto.origen === 'modelo'
                    ? `${formatoMedidas(delProducto.medidas)}, del modelo ${piezas[0].nombre}.`
                    : `${formatoMedidas(delProducto.medidas)}: sus ${piezas.length} piezas acostadas una sobre otra (${piezas
                        .map((pz) => `${pz.nombre.split('/').pop()} ${formatoMedidas(pz.medidas)}`)
                        .join(', ')}). Si va armado, escribe sus medidas.`}
          </span>
          {delProducto && !todasCajas.length ? (
            <p className="small" style={{ margin: 0 }}>
              Da de alta tus cajas en <Link href="/insumos" className="task-link">Insumos</Link> como Empaque, con sus
              medidas en el nombre (ej. “Caja 30×30×15 cm”).
            </p>
          ) : null}
          {delProducto && todasCajas.length && !quedan.length ? (
            <p className="small blocked" style={{ margin: 0 }}>
              No cabe en ninguna de tus cajas: necesita una de al menos{' '}
              {formatoMedidas(conHolgura(delProducto.medidas, holgura))} por dentro.
            </p>
          ) : null}
          {quedan.length ? (
            <ul className="sin-vinetas stack" style={{ gap: 4 }}>
              {quedan.slice(0, 4).map((c) => (
                <li key={c.insumo_id} className="row small" style={{ margin: 0, gap: 6 }}>
                  {c === sugerida ? (
                    <span className="badge" data-rol="Se fabrica">
                      sugerida
                    </span>
                  ) : null}
                  <span>{c.nombre}</span>
                  <span className={(c.stock ?? 0) > 0 ? 'muted' : 'margen-bajo'}>
                    · {c.stock === null ? 'sin stock registrado' : `${c.stock} en stock`}
                  </span>
                  {cajaActual?.insumo_id === c.insumo_id ? (
                    <span className="badge">la que usa</span>
                  ) : (
                    <form action={usarCajaAction}>
                      <input type="hidden" name="slug" value={slug} />
                      <input type="hidden" name="insumo_id" value={c.insumo_id} />
                      <button type="submit" className="mini">
                        Usar esta
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          {delProducto && cajaActual && !cabe(delProducto.medidas, cajaActual.medidas, holgura) ? (
            <p className="small margen-bajo" style={{ margin: 0 }}>
              Ojo: con {holgura} cm por lado no cabe en {cajaActual.nombre}, la que tiene en “Lo que lleva”.
            </p>
          ) : null}
          <details className="mini-details">
            <summary className="small muted">
              Deja {holgura} cm por lado para el relleno · cambiar
            </summary>
            <form action={fijarHolguraAction} className="row" style={{ margin: 0 }}>
              <label className="row campo-num">
                <input name="holgura" inputMode="decimal" defaultValue={holgura} aria-label="Holgura por lado en cm" />
                <span className="muted small">cm por lado, para todos los productos</span>
              </label>
              <button type="submit" className="mini">
                Guardar
              </button>
            </form>
          </details>
          <span className="muted small">
            “Usar esta” pone la caja en “Lo que lleva” (en lugar de otra caja) y sus medidas en el paquete.
          </span>
        </div>
        <form action={guardarPaqueteAction} className="row" style={{ margin: 0 }}>
          <input type="hidden" name="slug" value={slug} />
          <span className="muted small">Paquete</span>
          <label className="row campo-num">
            <input
              name="peso_g"
              inputMode="decimal"
              defaultValue={paquete.peso_g ?? ''}
              placeholder={peso.suma !== null ? String(Math.round(peso.suma)) : '?'}
              aria-label="Peso del paquete ya empacado en gramos"
            />
            <span className="muted small">g</span>
          </label>
          <input
            name="medidas"
            defaultValue={paquete.medidas ?? ''}
            placeholder="Medidas (ej. 15×15×10 cm)"
            aria-label="Medidas del paquete"
            style={{ flex: '1 1 160px' }}
          />
          <button type="submit" className="mini">
            Guardar
          </button>
        </form>
        <span className="muted small">
          {peso.origen === 'pesado' ? (
            `Pesado ya empacado${peso.suma !== null ? ` (la suma da ${gramos(peso.suma)})` : ''}: bórralo para usar la suma. `
          ) : peso.suma !== null ? (
            `Pesa ${gramos(peso.suma)}: ${peso.dePiezas ? 'sus piezas' : 'el producto'} ${gramos(peso.producto!)}${peso.empaque
              .map((e) => ` + ${e.nombre}${e.cantidad !== 1 ? ` ×${cantidad(e.cantidad)}` : ''} ${gramos(e.peso_g! * e.cantidad)}`)
              .join('')}, sin emplaye; si lo pesas ya empacado, escríbelo. `
          ) : (
            <>
              Para el peso del paquete falta pesar: {peso.faltan.join(', ')}
              {peso.faltan.includes('el producto') ? ' (va junto a sus medidas, arriba)' : ''}
              {peso.dePiezas && peso.producto === null ? ' (cada pieza, en su página)' : ''}
              {peso.empaque.some((e) => e.peso_g === null) ? (
                <>
                  {' '}
                  (las cajas, en{' '}
                  <Link href="/insumos" className="task-link">
                    Insumos
                  </Link>
                  )
                </>
              ) : null}
              .{' '}
            </>
          )}
          {cajas.length ? `Caja: ${cajas.join(', ')}. ` : 'Sin caja en “Lo que lleva”. '}
          Con el peso y las medidas del producto ya empacado, revisa el envío en el simulador de cada canal y anótalo en su
          fila: si lo dejas vacío se usa el de siempre del canal.
        </span>
        {!canales.length ? (
          <p className="small">
            Primero da de alta tus canales en <Link href="/canales" className="task-link">Canales</Link>.
          </p>
        ) : !costeo ? (
          <p className="muted small">
            Sin costeo no se puede calcular: agrega lo que lleva una pieza en “Lo que lleva”. Puedes anotar ya lo que
            cobras.
          </p>
        ) : null}
        {variantes.length && canales.length ? (
          <div className="stack" style={{ gap: 6 }}>
            <span className="small">
              Precio de la variante <strong>{elegida?.nombre}</strong>; cada variante tiene el suyo. El envío es el
              mismo para todas.
            </span>
            <VarianteChips slug={slug} variantes={variantes} elegida={elegida} ancla="precio" />
          </div>
        ) : null}
        {canales.length ? (
          <div className="tabla-wrap">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Canal</th>
                  <th style={{ textAlign: 'right' }}>Sugerido</th>
                  <th>Cobras y envío</th>
                  <th style={{ textAlign: 'right' }}>Canal, envío e impuestos</th>
                  <th style={{ textAlign: 'right' }}>Te queda</th>
                  <th style={{ textAlign: 'right' }}>Margen</th>
                </tr>
              </thead>
              <tbody>
                {canales.map((c) => {
                  const precio = precios.get(c.id);
                  const envio = envioDe(c, envios);
                  const sugerido = elegida ? precioSugerido(elegida.total, c, ganancia, envio) : null;
                  const r = precio !== undefined && elegida ? cuenta(precio, elegida.total, c, envio) : null;
                  return (
                    <tr key={c.id}>
                      <td>
                        {c.nombre}
                        {c.simulador_url ? (
                          <a href={c.simulador_url} target="_blank" rel="noreferrer" className="task-link small" style={{ display: 'block' }}>
                            simulador ↗
                          </a>
                        ) : null}
                        {!canalCompleto(c) ? (
                          <Link href="/canales" className="blocked small" style={{ display: 'block' }}>
                            faltan sus tarifas
                          </Link>
                        ) : null}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className="muted">
                        {sugerido !== null ? pesos(sugerido) : costeo ? 'no alcanza' : '—'}
                      </td>
                      <td>
                        <form action={fijarPrecioAction} className="row mini-form">
                          <input type="hidden" name="slug" value={slug} />
                          <input type="hidden" name="canal_id" value={c.id} />
                          {varianteElegida ? <input type="hidden" name="variante" value={varianteElegida} /> : null}
                          <input
                            key={`${varianteElegida ?? ''}-${c.id}`}
                            name="precio"
                            inputMode="decimal"
                            defaultValue={precio ?? ''}
                            placeholder="$"
                            aria-label={`Precio en ${c.nombre}${varianteElegida ? `, ${varianteElegida}` : ''}`}
                          />
                          <input
                            name="envio"
                            inputMode="decimal"
                            defaultValue={envios.get(c.id) ?? ''}
                            placeholder={`envío ${cantidad(c.envio ?? 0)}`}
                            aria-label={`Envío de este producto en ${c.nombre}`}
                          />
                          <button type="submit" className="mini">
                            Guardar
                          </button>
                        </form>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className="muted">
                        {r ? pesos(r.canal + r.envio + r.impuestos) : '—'}
                        {envios.has(c.id) ? <div className="small">envío {pesos(envio)}</div> : null}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className={r && r.ganancia < 0 ? 'blocked' : undefined}>
                        {r ? <strong>{pesos(r.ganancia)}</strong> : '—'}
                        {r && ahorroReal ? <div className="small muted">real {pesos(r.ganancia + ahorroReal)}</div> : null}
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className={r ? claseGanancia(r.ganancia, r.costo, ganancia) : undefined}>
                        {r ? `${r.margen.toFixed(0)}%` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
        {elegida && !elegida.completo ? (
          <span className="small margen-bajo">El costeo está incompleto (algún insumo sin precio): lo que te queda es menos.</span>
        ) : null}
        <span className="muted small">
          {ahorroReal ? 'Lo que dice “real” usa lo que de verdad cuestan los insumos (filamento base a $0.70/m); el costo y el sugerido usan el precio de negocio para no abaratar de más. ' : null}
          Sugerido = (costo + ganancia objetivo + cargo fijo + envío) ÷ (1 − comisión − retenciones ÷ 1.16), redondeado
          hacia arriba; la ganancia objetivo se cambia en{' '}
          <Link href="/canales" className="task-link">
            Canales
          </Link>
          . Deja vacío “Cobras” si no lo vendes en ese canal. El desglose por canal está en la{' '}
          <Link
            href={`/calculadora?t=utilidad&prod=${slug}${varianteElegida ? `&var=${encodeURIComponent(varianteElegida)}` : ''}`}
            className="task-link"
          >
            Calculadora → Utilidad
          </Link>
          .
        </span>
      </section>

      <section className="card stack" id="stock">
        <header className="section-head">
          <h2>Stock</h2>
          <span className="badge stock">
            {disponibles ? `${disponibles.total} se pueden armar` : `${stock?.total ?? 0} listas`}
          </span>
          <Link href="/stock" className="muted small" style={{ marginLeft: 'auto' }}>
            Todo el stock →
          </Link>
        </header>
        {faltan ? (
          <p className="blocked small" style={{ margin: 0 }}>
            Se fabricó, pero no alcanzaba el material registrado: {faltan} quedó en negativo. Ajusta el conteo en{' '}
            <Link href="/stock" className="task-link">
              Stock
            </Link>
            .
          </p>
        ) : null}
        {aviso_stock ? (
          <p className="blocked small" style={{ margin: 0 }}>
            No se registró: {aviso_stock}.
          </p>
        ) : null}
        {vendido ? (
          <p className="blocked small" style={{ margin: 0 }}>
            Se vendió, pero no había suficientes: {vendido} quedó en negativo. Ajusta el conteo en{' '}
            <Link href="/stock" className="task-link">
              Stock
            </Link>
            .
          </p>
        ) : null}
        {disponibles ? (
          <>
            <p className="small" style={{ margin: 0 }}>
              Se arma con sus piezas: con lo que hay alcanzan <strong>{disponibles.total}</strong>.{' '}
              <span className="muted">
                {disponibles.porPieza
                  .map((d, i) => `${nombres.get(d.slug) ?? d.slug}${piezasSet[i].variante ? ` ${piezasSet[i].variante}` : ''}: ${d.hay}`)
                  .join(' · ')}
              </span>
            </p>
            <form action={venderSetAction} className="row form" style={{ marginTop: 0 }}>
              <input type="hidden" name="slug" value={slug} />
              <input name="piezas" inputMode="numeric" placeholder="Sets" required aria-label="Sets vendidos" style={{ flex: '0 1 80px' }} />
              {piezasSet
                .filter((x) => !x.variante)
                .map((x) => {
                  const variantes = todoElStock.get(x.slug)?.variantes.filter((v) => v.cantidad > 0) ?? [];
                  const masSurtida = [...variantes].sort((a, b) => b.cantidad - a.cantidad)[0]?.variante ?? '';
                  return (
                    <select
                      key={x.slug}
                      name={`variante:${x.slug}`}
                      defaultValue={masSurtida}
                      aria-label={`Variante de ${nombres.get(x.slug) ?? x.slug}`}
                      style={{ flex: '1 1 180px' }}
                    >
                      {variantes.map((v) => (
                        <option key={v.variante} value={v.variante}>
                          {nombres.get(x.slug) ?? x.slug}: {v.variante || 'sin variante'} ({v.cantidad})
                        </option>
                      ))}
                      {variantes.some((v) => v.variante === '') ? null : (
                        <option value="">{nombres.get(x.slug) ?? x.slug}: sin variante</option>
                      )}
                    </select>
                  );
                })}
              <input name="nota" placeholder="Nota (canal, cliente…)" style={{ flex: '1 1 160px' }} />
              <button type="submit">Vendí</button>
            </form>
            <span className="muted small">
              Un set no tiene stock propio: al venderlo se descuenta cada pieza y lo suyo de “Lo que lleva” (la caja).
              Para tener más, registra lo que fabriques en la ficha de cada pieza.
            </span>
          </>
        ) : null}
        {stock?.variantes.some((v) => v.cantidad !== 0) ? (
          <ul className="linked-list">
            {stock.variantes
              .filter((v) => v.cantidad !== 0)
              .map((v) => (
                <li key={v.variante} className="row tarea-fila" style={{ margin: 0 }}>
                  <strong className={v.cantidad < 0 ? 'blocked' : undefined}>{v.cantidad} pz</strong>
                  <span className="small tarea-titulo">{v.variante ? <Color nombre={v.variante} /> : 'sin variante'}</span>
                  <form action={salidaProductoAction} className="row mini-form tarea-acciones">
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="variante" value={v.variante} />
                    <input name="piezas" inputMode="numeric" placeholder="Pz" required aria-label="Piezas vendidas" />
                    <button type="submit" className="mini">
                      Vendí
                    </button>
                  </form>
                </li>
              ))}
          </ul>
        ) : null}
        {disponibles ? null : (
        <>
        <form action={fabricarAction} className="row form" style={{ marginTop: 0 }}>
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="volver" value={`/productos/${slug}`} />
          <input name="piezas" inputMode="numeric" placeholder="Piezas" required style={{ flex: '0 1 90px' }} />
          {variantes.length ? (
            <select name="variante" required defaultValue={varianteElegida ?? ''} aria-label="Variante" style={{ flex: '0 1 200px' }}>
              {variantes.map((x) => (
                <option key={x.nombre} value={x.nombre}>
                  {x.nombre}
                </option>
              ))}
            </select>
          ) : (
            <input name="variante" list="colores" placeholder="Variante / color (opcional)" style={{ flex: '0 1 200px' }} />
          )}
          <label className="row checkbox small" style={{ margin: 0, flex: '0 0 auto', alignItems: 'center' }}>
            <input type="checkbox" name="descontar" defaultChecked={!!costeo} disabled={!costeo} /> Descontar materiales
          </label>
          <button type="submit">Fabriqué</button>
        </form>
        {!costeo ? (
          <span className="muted small">Sin costeo no hay materiales que descontar: se suman solo las piezas.</span>
        ) : null}
        </>
        )}
        {movs.length ? (
          <details>
            <summary className="small muted">Últimos movimientos</summary>
            <ul className="plain small" style={{ marginTop: 8 }}>
              {movs.map((m) => (
                <li key={m.id}>
                  {fechaLocal(m.created_at)} · {m.motivo} ·{' '}
                  {m.tipo === 'producto'
                    ? `${m.delta > 0 ? '+' : ''}${m.delta} pz${m.detalle ? ` ${m.detalle}` : ''}`
                    : `${m.delta > 0 ? '+' : ''}${cantidad(m.delta)} ${m.unidad} ${m.insumo}${m.detalle ? ` ${m.detalle}` : ''}`}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section className="card stack" id="info">
        <h2>Información</h2>
        {ficha?.tarea.description ? (
          <Markdown>{ficha.tarea.description}</Markdown>
        ) : (
          <p className="muted small">
            Medidas, materiales, costos, variantes, cómo se arma… lo que quieras tener a la mano.
          </p>
        )}
        <details open={!ficha?.tarea.description}>
          <summary className="small muted">{ficha?.tarea.description ? 'Editar' : 'Escribir'}</summary>
          <form action={guardarInfoAction} className="stack form">
            <input type="hidden" name="slug" value={slug} />
            <textarea
              name="info"
              rows={12}
              defaultValue={ficha?.tarea.description ?? ''}
              placeholder={'## Medidas\n- 12 × 12 × 7 cm\n\n## Material\n- MDF 3 mm'}
            />
            <span className="muted small">Markdown: # títulos, - listas, **negritas**, tablas.</span>
            <button type="submit" style={{ alignSelf: 'flex-start' }}>
              Guardar
            </button>
          </form>
        </details>
      </section>

      <section className="card stack" id="hallazgos">
        <header className="section-head">
          <h2>Hallazgos</h2>
          <span className="muted small">bitácora: lo que vas descubriendo, con fecha</span>
        </header>
        <form action={agregarHallazgoAction} className="stack form">
          <input type="hidden" name="slug" value={slug} />
          <textarea
            name="body"
            rows={3}
            placeholder="Ej. con 5 pasadas no cortaba completo en las esquinas; con 6 sí."
            required
          />
          <button type="submit" style={{ alignSelf: 'flex-start' }}>
            Anotar
          </button>
        </form>
        {ficha?.hallazgos.length ? (
          <ul className="notes">
            {ficha.hallazgos.map((n) => (
              <li key={n.id}>
                <span className="muted small">
                  {fechaLocal(n.created_at)} · {n.author_type === 'human' ? 'tú' : 'agente'}
                </span>
                <Markdown>{n.body}</Markdown>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="stack" id="fotos">
        <h2>Fotos {p.fotos.length ? <span className="muted small">{p.fotos.length}</span> : null}</h2>
        {p.fotos.length ? (
          <GaleriaFotos fotos={p.fotos.map((f) => ({ src: urlArchivo(f.ruta), nombre: f.nombre, ruta: f.ruta }))} />
        ) : (
          <p className="muted">Sin fotos todavía.</p>
        )}
      </section>
    </div>
  );
}
