import Link from 'next/link';
import { ESTADOS, listarProductos } from '@/lib/micho/catalogo';
import { aNumero } from '@/lib/micho/calculadora';
import { cantidad, costoDeVariante, costeoDe, pesos, todosLosCosteos } from '@/lib/micho/costos';
import {
  type Canal,
  canalCompleto,
  claseGanancia,
  cuenta,
  type GananciaObjetivo,
  gananciaObjetivo,
  gananciaPara,
  listarCanales,
  precioSugerido,
  textoGanancia,
  preciosDe,
  envioDe,
  enviosDe
} from '@/lib/micho/precios';
import { guardarPrecioAction } from './actions';

/** The form the cards' shipping inputs belong to, though they sit inside the cards. */
const FORM = 'calc-utilidad';

function Fila({ etiqueta, detalle, monto, clase }: { etiqueta: string; detalle?: string; monto: string; clase?: string }) {
  return (
    <tr className={clase}>
      <td>
        {etiqueta}
        {detalle ? <div className="muted small">{detalle}</div> : null}
      </td>
      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{monto}</td>
    </tr>
  );
}

const menos = (n: number) => `−${pesos(n)}`;

function Tarjeta({
  c,
  precio,
  precioDePrueba,
  costo,
  costoReal,
  envio,
  envioTexto,
  ganancia,
  slug,
  variante
}: {
  c: Canal;
  precio: number | null;
  precioDePrueba: boolean;
  costo: number | null;
  /** The product's cost at real prices, when it is less than `costo`: shown beside it, never priced from. */
  costoReal: number | null;
  envio: number;
  envioTexto: string;
  ganancia: GananciaObjetivo;
  slug: string | null;
  /** The product's variant being priced, when its variants take different things. */
  variante: string | null;
}) {
  const r = precio !== null ? cuenta(precio, costo ?? 0, c, envio) : null;
  const sugerido = costo !== null ? precioSugerido(costo, c, ganancia, envio) : null;
  return (
    <article className="card stack utilidad-canal">
      <header className="section-head">
        <h3 style={{ margin: 0 }}>{c.nombre}</h3>
        {c.simulador_url ? (
          <a href={c.simulador_url} target="_blank" rel="noreferrer" className="task-link small" style={{ marginLeft: 'auto' }}>
            Simulador ↗
          </a>
        ) : null}
      </header>

      {r ? (
        <div className="utilidad-recibes">
          <span className="muted small">Recibes</span>
          <strong>{pesos(r.recibes)}</strong>
          <span className="badge">{r.precio > 0 ? ((r.recibes / r.precio) * 100).toFixed(1) : '0'}%</span>
        </div>
      ) : (
        <p className="muted small" style={{ margin: 0 }}>
          Pon un precio arriba{slug ? ' o guárdale uno al producto en este canal' : ''} para ver cuánto queda.
        </p>
      )}

      <table className="tabla desglose">
        <tbody>
          {r ? (
            <>
              <Fila etiqueta="Precio" detalle={precioDePrueba ? 'el que pusiste arriba' : 'lo que cobras hoy'} monto={pesos(r.precio)} />
              <Fila etiqueta="Cargo por venta" detalle={`${cantidad(c.comision_pct ?? 0)}% del precio`} monto={menos(r.comision)} />
              {r.fijo ? <Fila etiqueta="Cargo fijo" monto={menos(r.fijo)} /> : null}
              <tr>
                <td>
                  Envío que pagas
                  <div className="muted small">{envioTexto}</div>
                </td>
                <td style={{ textAlign: 'right' }}>
                  <label className="row campo-num" style={{ justifyContent: 'flex-end' }}>
                    <span className="muted small" style={{ whiteSpace: 'nowrap' }}>
                      −$
                    </span>
                    <input form={FORM} name={`env${c.id}`} inputMode="decimal" defaultValue={cantidad(envio)} aria-label={`Envío en ${c.nombre}`} />
                  </label>
                </td>
              </tr>
              {r.impuestos ? (
                <Fila
                  etiqueta="Impuestos retenidos"
                  detalle={`ISR ${cantidad(c.retencion_isr_pct ?? 0)}% ${pesos(r.isr)} · IVA ${cantidad(c.retencion_iva_pct ?? 0)}% ${pesos(r.iva)}, sobre el precio sin IVA`}
                  monto={menos(r.impuestos)}
                />
              ) : null}
              <Fila etiqueta="Recibes" monto={pesos(r.recibes)} clase="desglose-total" />
              <Fila
                etiqueta="Costo de producción"
                detalle={
                  costo === null
                    ? 'falta: elige un producto con costeo o escríbelo arriba'
                    : costoReal !== null
                      ? `real ${pesos(costoReal)}`
                      : undefined
                }
                monto={costo === null ? '—' : menos(costo)}
              />
              <tr className="desglose-total">
                <td>
                  <strong>Utilidad</strong>
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }} className={costo === null ? 'muted' : claseGanancia(r.ganancia, costo, ganancia)}>
                  <strong>{costo === null ? '—' : pesos(r.ganancia)}</strong>
                  {costo === null ? null : <div className="small">margen {r.margen.toFixed(1)}%</div>}
                  {costo !== null && costoReal !== null ? (
                    <div className="small muted">real {pesos(r.ganancia + costo - costoReal)}</div>
                  ) : null}
                </td>
              </tr>
            </>
          ) : null}
          <Fila
            etiqueta="Precio sugerido"
            detalle={
              costo === null
                ? undefined
                : sugerido === null
                  ? 'con estas tarifas ningún precio alcanza'
                  : `para ganar ${pesos(gananciaPara(costo, ganancia))}`
            }
            monto={sugerido === null ? '—' : pesos(sugerido)}
          />
        </tbody>
      </table>

      {!canalCompleto(c) ? (
        <Link href="/canales" className="blocked small">
          Faltan tarifas de este canal: cuentan como 0.
        </Link>
      ) : null}
      {c.notas ? <span className="muted small">{c.notas}</span> : null}

      {slug && precioDePrueba && precio !== null ? (
        <form action={guardarPrecioAction} className="row" style={{ margin: 0 }}>
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="canal_id" value={c.id} />
          {variante ? <input type="hidden" name="variante" value={variante} /> : null}
          <input type="hidden" name="precio" value={precio} />
          <button type="submit" className="mini">
            Guardar {pesos(precio)} como su precio aquí{variante ? ` (${variante})` : ''}
          </button>
        </form>
      ) : null}
    </article>
  );
}

/**
 * Utility per channel, side by side: what a price leaves on each one after its
 * fees, shipping, withholdings and the production cost. The cost comes from a
 * product's costing or is typed in; the price is the one typed in, or each
 * channel's saved price for that product.
 */
export function Utilidad({ v }: { v: (k: string) => string }) {
  const canales = listarCanales();
  const ganancia = gananciaObjetivo();
  const productos = listarProductos().filter((p) => p.slug);
  const costeos = todosLosCosteos();
  const slug = productos.some((p) => p.slug === v('prod')) ? v('prod') : null;
  const costeo = slug ? costeoDe(slug) : null;
  // Variants that take different things: one at a time, its cost and its prices.
  const variantes = costeo?.variantes ?? [];
  const elegida = costeo ? (costoDeVariante(costeo, v('var')) ?? variantes[0]) : null;
  const variante = elegida?.nombre || null;
  const costoEscrito = aNumero(v('costo'));
  const costo = costoEscrito ?? elegida?.total ?? null;
  // Only the product's own costing has a real cost; a cost written by hand is taken as it is.
  const costoReal =
    costoEscrito === null && elegida && elegida.total - elegida.total_real >= 0.005 ? elegida.total_real : null;
  const pv = aNumero(v('pv'));
  const precios = slug ? preciosDe(slug, variante) : new Map<number, number>();
  const envios = slug ? enviosDe(slug) : new Map<number, number>();

  return (
    <>
      <form id={FORM} method="get" action="/calculadora" className="card stack calc">
        <input type="hidden" name="t" value="utilidad" />
        <div className="calc-campos">
          <label className="stack field">
            <span>Producto (opcional)</span>
            <select name="prod" defaultValue={slug ?? ''}>
              <option value="">Ninguno: escribo el costo</option>
              {ESTADOS.map((estado) => (
                <optgroup key={estado} label={estado}>
                  {productos
                    .filter((p) => p.estado === estado)
                    .map((p) => {
                      const c = costeos.get(p.slug!);
                      return (
                        <option key={p.slug} value={p.slug!}>
                          {p.nombre} —{' '}
                          {c
                            ? `${pesos(c.total)}${c.hasta !== c.total ? `–${pesos(c.hasta)}` : ''}${c.completo ? '' : ' (incompleto)'}`
                            : 'sin costeo'}
                        </option>
                      );
                    })}
                </optgroup>
              ))}
            </select>
          </label>
          {variantes.length ? (
            <label className="stack field">
              <span>Variante</span>
              <select name="var" defaultValue={variante ?? ''}>
                {variantes.map((x) => (
                  <option key={x.nombre} value={x.nombre}>
                    {x.nombre} — {pesos(x.total)}
                    {x.completo ? '' : ' (incompleto)'}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="stack field">
            <span>Costo por pieza</span>
            <label className="row campo-num">
              <span className="muted small">$</span>
              <input
                name="costo"
                inputMode="decimal"
                defaultValue={v('costo')}
                placeholder={elegida ? cantidad(elegida.total) : '0'}
                aria-label="Costo por pieza"
              />
            </label>
          </div>
          <div className="stack field">
            <span>Precio de venta</span>
            <label className="row campo-num">
              <span className="muted small">$</span>
              <input name="pv" inputMode="decimal" defaultValue={v('pv')} placeholder="?" aria-label="Precio de venta" />
            </label>
          </div>
        </div>
        <div className="row" style={{ margin: 0 }}>
          <span className="muted small" style={{ flex: '1 1 260px' }}>
            Con un producto toma su costeo y el precio que ya tiene en cada canal; lo que escribas aquí manda. El envío
            depende del paquete: cámbialo en cada canal.
          </span>
          <button type="submit">Calcular</button>
        </div>
        {slug && elegida && !elegida.completo && costoEscrito === null ? (
          <span className="small margen-bajo">El costeo de este producto está incompleto: la utilidad real es menor.</span>
        ) : null}
        {slug && !costeo && costoEscrito === null ? (
          <span className="small margen-bajo">
            Este producto no tiene costeo: hazlo en las pestañas 3D o Láser y guárdalo, o escribe el costo.
          </span>
        ) : null}
      </form>

      {canales.length ? (
        <div className="utilidad-canales">
          {canales.map((c) => {
            const envioEscrito = aNumero(v(`env${c.id}`));
            // The product's own shipping, when it has one, before the channel's usual one.
            const envioBase = envioDe(c, envios);
            return (
              <Tarjeta
                key={c.id}
                c={c}
                precio={pv ?? precios.get(c.id) ?? null}
                precioDePrueba={pv !== null}
                costo={costo}
                costoReal={costoReal}
                envio={envioEscrito ?? envioBase}
                envioTexto={
                  envioEscrito !== null && envioEscrito !== envioBase
                    ? 'el que pusiste aquí'
                    : envios.has(c.id)
                      ? 'el de este producto'
                      : 'el de siempre del canal'
                }
                ganancia={ganancia}
                slug={slug}
                variante={variante}
              />
            );
          })}
        </div>
      ) : (
        <p className="card small">
          No hay canales todavía: dalos de alta en <Link href="/canales" className="task-link">Canales</Link>.
        </p>
      )}
      <span className="muted small">
        Margen = utilidad ÷ precio. El sugerido deja la ganancia objetivo ({textoGanancia(ganancia)}), que se cambia en{' '}
        <Link href="/canales" className="task-link">
          Canales
        </Link>
        , igual que las tarifas de cada canal. Mercado Libre redondea a su manera: puede salir un centavo distinto.
      </span>
    </>
  );
}
