import Link from 'next/link';
import {
  cantidad,
  INSUMOS_BASICOS,
  insumosConStock,
  listarInsumos,
  nombreInsumo,
  pesos,
  TIPOS_INSUMO,
  resumenUso,
  tieneStock,
  todosLosPuntosTemp,
  usosPorInsumo,
  type Insumo,
  type PuntoTemp,
  type TipoInsumo
} from '@/lib/micho/costos';
import {
  FUENTES_MEDIDA,
  holguraTexto,
  medidasPorInsumo,
  medidaTexto,
  productosPorInsumo,
  stockPorInsumo,
  urlFotoInsumo,
  type MedidaInsumo,
  type StockInsumo
} from '@/lib/micho/insumos';
import { listarProductos } from '@/lib/micho/catalogo';
import { EstimadorTemp } from '@/components/estimador-temp';
import { FiltroInsumos } from '@/components/filtro-insumos';
import { FotoInsumo } from '@/components/foto-insumo';
import {
  actualizarInsumoAction,
  borrarInsumoAction,
  borrarMedidaAction,
  borrarPuntoTempAction,
  crearBasicosAction,
  crearInsumoAction,
  guardarMedidaAction,
  guardarUsoAction,
  puntoTempAction
} from './actions';

export const dynamic = 'force-dynamic';

/** What a card shows while the supply has no photo. */
const ICONO: Record<TipoInsumo, string> = {
  Material: '🧵',
  Consumible: '🧴',
  Componente: '🔩',
  Empaque: '📦',
  Máquina: '⏱️',
  'Mano de obra': '✋',
  Otro: '🏷️'
};

const GRUPO: Record<TipoInsumo, string> = {
  Material: 'Materiales',
  Consumible: 'Consumibles',
  Componente: 'Componentes',
  Empaque: 'Empaque',
  Máquina: 'Máquinas',
  'Mano de obra': 'Mano de obra',
  Otro: 'Otros'
};

/** Measures that come up again and again, offered while typing what is measured. */
const MEDIDAS_COMUNES = [
  'Diámetro',
  'Alto',
  'Largo',
  'Ancho',
  'Grosor',
  'Agujero (largo)',
  'Agujero (ancho)',
  'Marco (largo)',
  'Marco (ancho)',
  'Rosca',
  'Paso de la rosca',
  'Cabeza',
  'Voltaje',
  'Potencia'
];

const FUENTE_AYUDA: Record<string, string> = {
  Nominal: 'Nominal (lo que dice el vendedor)',
  Medido: 'Medido (con calibrador)',
  Probado: 'Probado (con probeta o pieza impresa)'
};

function TipoSelect({ valor }: { valor?: string }) {
  return (
    <select name="tipo" defaultValue={valor ?? 'Material'} style={{ flex: '0 0 auto' }} aria-label="Tipo">
      {TIPOS_INSUMO.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </select>
  );
}

/** "Pago $[350] por [1000] [g]": the purchase as it is bought, not the per-unit price. */
function Compra({
  precioCompra,
  presentacion,
  unidad
}: {
  precioCompra?: number | null;
  presentacion?: number;
  unidad?: string;
}) {
  return (
    <span className="row insumo-precio" style={{ margin: 0 }}>
      <span className="muted small">Pago $</span>
      <input
        name="precio_compra"
        inputMode="decimal"
        defaultValue={precioCompra ?? ''}
        placeholder="precio"
        aria-label="Precio de la compra"
        style={{ flex: '0 1 90px' }}
      />
      <span className="muted small">por</span>
      <input
        name="presentacion"
        inputMode="decimal"
        defaultValue={presentacion ?? 1}
        aria-label="Cantidad que trae la compra"
        style={{ flex: '0 1 80px' }}
      />
      <input
        name="unidad"
        defaultValue={unidad ?? ''}
        placeholder="unidad (g, hoja…)"
        aria-label="Unidad"
        required
        style={{ flex: '0 1 130px' }}
      />
    </span>
  );
}

/** Per-gram prices are fractions of a peso; two decimals would round them to nothing. */
function pesoUnitario(n: number): string {
  return n >= 1 ? pesos(n) : `$${Number(n.toFixed(4))}`;
}

/** "1000 pz", "12 cajas", "1 juego": a word unit takes its plural, an abbreviation does not. */
function conUnidad(n: number, unidad: string): string {
  const palabra = /^[a-záéíóúñ]{3,}$/i.test(unidad);
  const plural = n !== 1 && palabra ? (/[aeiou]$/i.test(unidad) ? `${unidad}s` : `${unidad}es`) : unidad;
  return `${cantidad(n)} ${plural}`;
}

const LIGA = /https?:\/\/[^\s<>"']+/g;

/** Links pasted in a supply's notes (where to buy it), listed apart to be tapped. */
function ligasDe(notas: string | null): string[] {
  return (notas?.match(LIGA) ?? []).map((u) => u.replace(/[.,;:)]+$/, ''));
}

/** The notes as text to read, without the links (they are listed apart). */
function notasSinLigas(notas: string | null): string {
  return (notas ?? '')
    .replace(LIGA, '')
    .replace(/\s*(Dónde comprar|Paquete[^:]*en ML)[^:]*:\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** A store link by its first path segment ("200 pzs cincho suja cables…"), or by its site. */
function nombreLiga(url: string): string {
  try {
    const u = new URL(url);
    const tramo = decodeURIComponent(u.pathname.split('/').find(Boolean) ?? '').replace(/[-_]+/g, ' ').trim();
    const nombre = tramo || u.hostname.replace(/^www\./, '');
    return nombre.length > 42 ? `${nombre.slice(0, 40)}…` : nombre;
  } catch {
    return url;
  }
}

/** The number on the right of a closed card: what is on the shelf, or the price of time. */
function Existencia({ i, stock }: { i: Insumo; stock?: StockInsumo }) {
  if (!tieneStock(i.tipo)) {
    return (
      <span className="insumo-stock sin-stock-aplica" title="Tiempo, no cosas: no lleva stock">
        {i.precio !== null ? `${pesoUnitario(i.precio)} / ${i.unidad}` : ''}
      </span>
    );
  }
  if (!stock) {
    return (
      <span className="insumo-stock vacio" title="Sin stock registrado en /stock">
        sin stock
      </span>
    );
  }
  const [num, ...resto] = conUnidad(stock.total, i.unidad).split(' ');
  return (
    <span className={`insumo-stock${stock.bajo ? ' bajo' : ''}`} title={stock.bajo ? 'Algún color está en su mínimo o abajo' : 'En stock'}>
      <strong>{num}</strong>
      <span>{resto.join(' ')}</span>
    </span>
  );
}

/** One measure, the way a design reads it: "Diámetro 12 mm → 11.9 (−0.1) Probado". */
function Medida({ m, insumoId }: { m: MedidaInsumo; insumoId: number }) {
  return (
    <li className="medida">
      <div className="medida-linea">
        <span className="medida-nombre">{m.nombre}</span>
        <span>{medidaTexto(m)}</span>
        {m.para_disenar !== null ? (
          <span className="medida-disenar" title="Medida para dibujar la pieza impresa: la medida más la holgura">
            → <strong>{m.para_disenar}</strong> {m.unidad}{' '}
            <span className="muted">({holguraTexto(m.holgura!)})</span>
          </span>
        ) : m.unidad === 'mm' ? (
          <span className="muted small">sin holgura</span>
        ) : null}
        <span className="badge" data-fuente={m.fuente}>
          {m.fuente}
        </span>
      </div>
      {m.nota ? <p className="small muted medida-nota">{m.nota}</p> : null}
      <details className="medida-editar">
        <summary className="small muted">Editar</summary>
        <MedidaForm insumoId={insumoId} m={m} />
        <form action={borrarMedidaAction} style={{ margin: '6px 0 0' }}>
          <input type="hidden" name="medida_id" value={m.id} />
          <button type="submit" className="mini borrar-medida">
            Borrar esta medida
          </button>
        </form>
      </details>
    </li>
  );
}

function MedidaForm({ insumoId, m }: { insumoId: number; m?: MedidaInsumo }) {
  return (
    <form action={guardarMedidaAction} className="medida-form">
      <input type="hidden" name="id" value={insumoId} />
      {m ? <input type="hidden" name="medida_id" value={m.id} /> : null}
      <label className="medida-campo ancho">
        <span>Qué se mide</span>
        <input name="nombre" defaultValue={m?.nombre ?? ''} placeholder="Diámetro" list="medidas-comunes" required />
      </label>
      <label className="medida-campo">
        <span>Mide</span>
        <input
          name="mide"
          defaultValue={m ? (m.valor_max !== null ? `${m.valor}-${m.valor_max}` : String(m.valor)) : ''}
          placeholder="12 o 20.8-21.5"
          pattern="\s*\d+([.,]\d+)?\s*(([\-–]|a|al)\s*\d+([.,]\d+)?)?\s*(mm|cm)?\s*"
          title="Un número (12) o, si varía, lo menos y lo más (20.8-21.5)"
          autoComplete="off"
          required
        />
      </label>
      <label className="medida-campo chico">
        <span>Unidad</span>
        <input name="unidad" defaultValue={m?.unidad ?? 'mm'} autoComplete="off" />
      </label>
      <label className="medida-campo">
        <span>Holgura</span>
        <input
          name="holgura"
          defaultValue={m?.holgura != null ? String(m.holgura) : ''}
          placeholder="-0.1"
          pattern="\s*[+\-−–]?\s*\d*([.,]\d+)?\s*(mm)?\s*"
          title="Lo que se suma para dibujar la pieza impresa: -0.1 (a presión), +0.3 (que pase). Vacío: no se sabe."
          autoComplete="off"
        />
      </label>
      <label className="medida-campo ancho">
        <span>Cómo se sabe</span>
        <select name="fuente" defaultValue={m?.fuente ?? 'Nominal'}>
          {FUENTES_MEDIDA.map((f) => (
            <option key={f} value={f}>
              {FUENTE_AYUDA[f]}
            </option>
          ))}
        </select>
      </label>
      <label className="medida-campo todo">
        <span>Nota</span>
        <input name="nota" defaultValue={m?.nota ?? ''} placeholder="Probeta del 30 nov: entra con fricción y no se sale" />
      </label>
      <button type="submit" className="medida-guardar">
        {m ? 'Guardar' : 'Agregar'}
      </button>
    </form>
  );
}

/** Nozzle temperature by speed, bed temperature and usage notes of a material. */
function Uso({ i, puntos }: { i: Insumo; puntos: PuntoTemp[] }) {
  const resumen = resumenUso(i, puntos);
  return (
    <section className="insumo-bloque">
      <h3 className="insumo-h">
        🌡️ Uso{resumen ? <span className="uso-resumen small"> · {resumen}</span> : null}
      </h3>
      <div className="stack" style={{ gap: 8 }}>
        <h4 className="small uso-titulo">Boquilla por velocidad</h4>
        {puntos.length ? (
          <ul className="puntos">
            {puntos.map((pt) => (
              <li key={pt.id}>
                <span>
                  {cantidad(pt.velocidad)} mm/s → <strong>{cantidad(pt.boquilla)} °C</strong>
                </span>
                <form action={borrarPuntoTempAction}>
                  <input type="hidden" name="punto_id" value={pt.id} />
                  <button type="submit" className="mini" aria-label={`Quitar ${pt.velocidad} mm/s`}>
                    ×
                  </button>
                </form>
              </li>
            ))}
          </ul>
        ) : null}
        <form action={puntoTempAction} className="row" style={{ margin: 0 }}>
          <input type="hidden" name="id" value={i.id} />
          <label className="row campo-num">
            <input name="velocidad" inputMode="decimal" placeholder="150" aria-label="Velocidad" required />
            <span className="muted small">mm/s →</span>
            <input name="boquilla" inputMode="decimal" placeholder="250" aria-label="Temperatura de boquilla" required />
            <span className="muted small">°C</span>
          </label>
          <button type="submit" className="mini">
            Agregar
          </button>
        </form>
        <EstimadorTemp puntos={puntos.map(({ velocidad, boquilla }) => ({ velocidad, boquilla }))} />
      </div>
      <form action={guardarUsoAction} className="stack" style={{ gap: 8 }}>
        <input type="hidden" name="id" value={i.id} />
        <label className="row campo-num">
          <span className="muted small">Cama</span>
          <input name="temp_cama" inputMode="decimal" defaultValue={i.temp_cama ?? ''} placeholder="?" aria-label="Temperatura de cama" />
          <span className="muted small">°C</span>
        </label>
        <textarea
          name="uso"
          rows={3}
          defaultValue={i.uso ?? ''}
          placeholder="Secado, ventilador, enclosure, adherencia, retracción…"
          aria-label="Notas de uso"
        />
        <button type="submit" className="mini" style={{ alignSelf: 'flex-start' }}>
          Guardar uso
        </button>
      </form>
    </section>
  );
}

export default function InsumosPage() {
  const insumos = listarInsumos();
  const usos = usosPorInsumo();
  const conStock = insumosConStock();
  const puntosPorInsumo = todosLosPuntosTemp();
  const medidas = medidasPorInsumo();
  const stock = stockPorInsumo();
  const usadoEn = productosPorInsumo();
  const nombres = new Map(listarProductos().flatMap((p) => (p.slug ? [[p.slug, p.nombre] as const] : [])));
  const sinPrecio = insumos.filter((i) => i.precio === null).length;
  const grupos = TIPOS_INSUMO.map((tipo) => ({ tipo, items: insumos.filter((i) => i.tipo === tipo) })).filter(
    (g) => g.items.length
  );

  return (
    <div className="stack sections">
      <header className="section-head">
        <h1 style={{ margin: 0 }}>Insumos</h1>
        <p className="muted" style={{ marginBottom: 0 }}>
          Toca un insumo para ver sus medidas para diseñar, su precio y su uso.
          {sinPrecio ? <span className="blocked"> · {sinPrecio} sin precio</span> : null}{' '}
          <a href="#nuevo" className="task-link">
            ＋ Nuevo insumo
          </a>
        </p>
      </header>

      {!insumos.length ? (
        <article className="card stack">
          <p style={{ margin: 0 }}>No hay insumos todavía.</p>
          <form action={crearBasicosAction} className="row" style={{ margin: 0 }}>
            <button type="submit">Crear los básicos</button>
            <span className="muted small">
              {INSUMOS_BASICOS.map((b) => `${b.nombre} (${b.unidad})`).join(' · ')} — sin precio, para que tú los pongas.
            </span>
          </form>
        </article>
      ) : (
        <>
          <FiltroInsumos tipos={grupos.map((g) => ({ tipo: g.tipo, n: g.items.length }))} />
          <datalist id="medidas-comunes">
            {MEDIDAS_COMUNES.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>

          {grupos.map((g) => (
            <section key={g.tipo} className="stack insumos-grupo" data-grupo>
              <h2 className="insumos-grupo-titulo">
                {GRUPO[g.tipo]} <span className="muted small">{g.items.length}</span>
              </h2>
              <div className="insumos-grid">
                {g.items.map((i) => {
                  const url = urlFotoInsumo(i);
                  const suyas = medidas.get(i.id) ?? [];
                  const ligas = ligasDe(i.notas);
                  const texto = notasSinLigas(i.notas);
                  const st = stock.get(i.id);
                  const productos = usadoEn.get(i.id) ?? [];
                  const conMedidas = !['Máquina', 'Mano de obra'].includes(i.tipo);
                  return (
                    <details
                      key={i.id}
                      id={`insumo-${i.id}`}
                      className="card insumo-card"
                      data-insumo
                      data-tipo={i.tipo}
                      data-buscar={`${nombreInsumo(i)} ${i.tipo} ${i.notas ?? ''}`}
                    >
                      <summary className="insumo-sum">
                        <span className="insumo-mini">
                          {url ? <img src={url} alt="" loading="lazy" /> : <span aria-hidden>{ICONO[i.tipo]}</span>}
                        </span>
                        <span className="insumo-titulo">
                          <span className="insumo-nombre">
                            {i.nombre}
                            {i.marca ? <span className="muted"> {i.marca}</span> : null}
                          </span>
                          {i.precio === null || suyas.length ? (
                            <span className="insumo-extra small">
                              {i.precio === null ? <span className="falta-precio">sin precio</span> : null}
                              {suyas.length ? (
                                <span className="muted">
                                  📏 {suyas.length} {suyas.length === 1 ? 'medida' : 'medidas'}
                                </span>
                              ) : null}
                            </span>
                          ) : null}
                        </span>
                        <Existencia i={i} stock={st} />
                      </summary>

                      <div className="insumo-cuerpo">
                        <section className="insumo-bloque insumo-resumen">
                          <FotoInsumo id={i.id} url={url} grande={urlFotoInsumo(i, 'grande')} nombre={nombreInsumo(i)} icono={ICONO[i.tipo]} />
                          <dl className="insumo-datos">
                            <div>
                              <dt>Precio</dt>
                              <dd className="precio-unitario">
                                {i.precio !== null ? `${pesoUnitario(i.precio)} / ${i.unidad}` : <span className="blocked">sin precio</span>}
                                {i.precio_real !== null ? <span className="muted"> · real {pesoUnitario(i.precio_real)}</span> : null}
                              </dd>
                            </div>
                            {tieneStock(i.tipo) ? (
                              <div>
                                <dt>En stock</dt>
                                <dd>
                                  {st ? (
                                    st.colores.map((c) => (
                                      <span key={c.color} className={c.minimo !== null && c.cantidad <= c.minimo ? 'margen-bajo' : undefined}>
                                        {c.color ? `${c.color} ` : ''}
                                        {conUnidad(c.cantidad, i.unidad)}
                                      </span>
                                    ))
                                  ) : (
                                    <span className="muted">sin stock</span>
                                  )}
                                  <Link href="/stock" className="task-link small">
                                    Stock →
                                  </Link>
                                </dd>
                              </div>
                            ) : null}
                            {productos.length ? (
                              <div>
                                <dt>Lo usan</dt>
                                <dd>
                                  {productos.map((slug) => {
                                    const nombre = nombres.get(slug) ?? slug;
                                    // Catalogue names carry a description in brackets: the card only needs the name.
                                    const corto = nombre.replace(/\s*\(.*$/, '') || nombre;
                                    return (
                                      <Link key={slug} href={`/productos/${slug}`} className="task-link" title={nombre}>
                                        {corto}
                                      </Link>
                                    );
                                  })}
                                </dd>
                              </div>
                            ) : null}
                            {ligas.length ? (
                              <div>
                                <dt>Dónde comprar</dt>
                                <dd>
                                  {ligas.map((u) => (
                                    <a key={u} href={u} target="_blank" rel="noreferrer" className="task-link" title={u}>
                                      {nombreLiga(u)} ↗
                                    </a>
                                  ))}
                                </dd>
                              </div>
                            ) : null}
                          </dl>
                          {texto ? <p className="small insumo-notas">{texto}</p> : null}
                        </section>

                        {conMedidas ? (
                          <section className="insumo-bloque">
                            <h3 className="insumo-h">📏 Medidas para diseñar</h3>
                            {suyas.length ? (
                              <ul className="medidas">
                                {suyas.map((m) => (
                                  <Medida key={m.id} m={m} insumoId={i.id} />
                                ))}
                              </ul>
                            ) : (
                              <p className="small muted" style={{ margin: 0 }}>
                                Todavía sin medidas.
                              </p>
                            )}
                            <details className="medida-nueva">
                              <summary className="small">＋ Agregar medida</summary>
                              <MedidaForm insumoId={i.id} />
                            </details>
                            <p className="small muted" style={{ margin: 0 }}>
                              → es lo que se dibuja en la pieza impresa: la medida más la holgura (− a presión, + que
                              pase). Si varía, la + se cuenta desde lo más grueso y la − desde lo más delgado.
                            </p>
                          </section>
                        ) : null}

                        <section className="insumo-bloque">
                          <h3 className="insumo-h">✏️ Datos y precio</h3>
                          <form action={actualizarInsumoAction} className="stack insumo-form">
                            <input type="hidden" name="id" value={i.id} />
                            <div className="row" style={{ margin: 0 }}>
                              <input name="nombre" defaultValue={i.nombre} aria-label="Nombre" required style={{ flex: '1 1 160px' }} />
                              <input name="marca" defaultValue={i.marca} placeholder="Marca" aria-label="Marca" style={{ flex: '0 1 120px' }} />
                              <TipoSelect valor={i.tipo} />
                            </div>
                            <Compra precioCompra={i.precio_compra} presentacion={i.presentacion} unidad={i.unidad} />
                            <div className="row" style={{ margin: 0 }}>
                              {i.tipo === 'Empaque' ? (
                                <label className="row campo-num">
                                  <span className="muted small">Pesa</span>
                                  <input name="peso_g" inputMode="decimal" defaultValue={i.peso_g ?? ''} placeholder="?" aria-label="Peso de una unidad en gramos" />
                                  <span className="muted small">g</span>
                                </label>
                              ) : null}
                              <label className="row campo-num">
                                <span className="muted small">Real $</span>
                                <input
                                  name="precio_real"
                                  inputMode="decimal"
                                  defaultValue={i.precio_real ?? ''}
                                  placeholder="="
                                  aria-label="Lo que de verdad cuesta una unidad"
                                  title="Si de verdad te cuesta menos que el precio de negocio (filamento base: $1/m de negocio, $0.70 real). Vacío: el mismo."
                                />
                                <span className="muted small">/ {i.unidad}</span>
                              </label>
                            </div>
                            <textarea
                              name="notas"
                              rows={3}
                              defaultValue={i.notas ?? ''}
                              placeholder="Notas (proveedor, presentación, ligas de dónde comprar…)"
                              aria-label="Notas"
                            />
                            <div className="row" style={{ margin: 0 }}>
                              <button type="submit">Guardar</button>
                              <span className="small muted">
                                {usos.get(i.id) ? `En ${usos.get(i.id)} línea${usos.get(i.id) === 1 ? '' : 's'} de costeo` : ''}
                              </span>
                              {!usos.get(i.id) && !conStock.has(i.id) ? (
                                <button
                                  type="submit"
                                  formAction={borrarInsumoAction}
                                  className="mini borrar-medida"
                                  style={{ marginLeft: 'auto' }}
                                  aria-label={`Borrar ${nombreInsumo(i)}`}
                                >
                                  Borrar insumo
                                </button>
                              ) : null}
                            </div>
                          </form>
                        </section>

                        {i.tipo === 'Material' ? <Uso i={i} puntos={puntosPorInsumo.get(i.id) ?? []} /> : null}
                      </div>
                    </details>
                  );
                })}
              </div>
            </section>
          ))}
        </>
      )}

      <section className="card stack" id="nuevo">
        <h2>Nuevo insumo</h2>
        <form action={crearInsumoAction} className="row form" style={{ marginTop: 0 }}>
          <input name="nombre" placeholder="Material (ej. PETG, PLA, MDF 6 mm, caja kraft)" required />
          <input name="marca" placeholder="Marca (ej. Jayo)" style={{ flex: '0 1 140px' }} />
          <TipoSelect />
          <Compra />
          <button type="submit">Agregar</button>
        </form>
        <span className="muted small">
          Pon lo que pagas y lo que trae cada compra, en la unidad en que lo vas a usar en cada producto. Filamento:
          $350 por 1000 g (carrete de 1 kg) → $0.35 / g. MDF: $45 por 1 hoja 30×30 cm. El color va en el stock y en
          cada producto, no aquí: un PLA sirve para todos los colores que compres al mismo precio. Las cajas (Empaque)
          llevan cuánto pesa cada una: se suma al peso de cada producto para el peso de su paquete. “Real $” es lo que
          de verdad te cuesta cuando es menos que el precio de negocio (filamento base: $1/m de negocio, $0.70 real):
          los precios se calculan con el de negocio para no abaratar de más, y el real se muestra al lado. Ya creado,
          ábrelo para ponerle foto y medidas (diámetro, alto, agujero…) con su holgura.
        </span>
      </section>
    </div>
  );
}
