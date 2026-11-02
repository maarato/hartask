import { pesos } from '@/lib/micho/costos';
import {
  type Canal,
  canalCompleto,
  CANALES_BASICOS,
  cuenta,
  gananciaObjetivo,
  gananciaPara,
  listarCanales,
  preciosPorCanal
} from '@/lib/micho/precios';
import {
  actualizarCanalAction,
  borrarCanalAction,
  crearCanalAction,
  crearCanalesBasicosAction,
  gananciaAction,
  moverCanalAction
} from './actions';

export const dynamic = 'force-dynamic';

function Campos({ c }: { c?: Canal }) {
  return (
    <>
      <label className="row campo-num">
        <span className="muted small">Comisión</span>
        <input name="comision_pct" inputMode="decimal" defaultValue={c?.comision_pct ?? ''} placeholder="?" aria-label="Comisión en porcentaje" />
        <span className="muted small">%</span>
      </label>
      <label className="row campo-num">
        <span className="muted small">Cargo fijo $</span>
        <input name="cargo_fijo" inputMode="decimal" defaultValue={c?.cargo_fijo ?? ''} placeholder="?" aria-label="Cargo fijo por venta" />
      </label>
      <label className="row campo-num">
        <span className="muted small">Envío que pagas $</span>
        <input name="envio" inputMode="decimal" defaultValue={c?.envio ?? ''} placeholder="?" aria-label="Envío por venta" />
      </label>
      <label className="row campo-num">
        <span className="muted small">Retiene ISR</span>
        <input name="retencion_isr_pct" inputMode="decimal" defaultValue={c?.retencion_isr_pct ?? ''} placeholder="?" aria-label="Retención de ISR en porcentaje" />
        <span className="muted small">%</span>
      </label>
      <label className="row campo-num">
        <span className="muted small">Retiene IVA</span>
        <input name="retencion_iva_pct" inputMode="decimal" defaultValue={c?.retencion_iva_pct ?? ''} placeholder="?" aria-label="Retención de IVA en porcentaje" />
        <span className="muted small">%</span>
      </label>
      <input name="simulador_url" type="url" defaultValue={c?.simulador_url ?? ''} placeholder="Liga a su simulador de costos (opcional)" aria-label="Liga al simulador de costos del canal" />
    </>
  );
}

export default function CanalesPage() {
  const canales = listarCanales();
  const ganancia = gananciaObjetivo();
  const usos = preciosPorCanal();

  return (
    <div className="stack sections">
      <header className="section-head">
        <h1 style={{ margin: 0 }}>Canales</h1>
        <p className="muted">Lo que cobra cada canal por venta. Con esto y el costeo sale el precio de cada producto.</p>
      </header>

      <section className="card stack">
        <h2>Ganancia objetivo</h2>
        <form action={gananciaAction} className="row" style={{ margin: 0 }}>
          <label className="row campo-num">
            <span className="muted small">$</span>
            <input name="fija" inputMode="decimal" defaultValue={ganancia.fija} required aria-label="Ganancia fija por venta" />
          </label>
          <label className="row campo-num">
            <span className="muted small">+</span>
            <input name="pct_costo" inputMode="decimal" defaultValue={ganancia.pctCosto} required aria-label="Ganancia en porcentaje del costo" />
            <span className="muted small">% del costo</span>
          </label>
          <button type="submit">Guardar</button>
        </form>
        <span className="muted small">
          Lo que quieres que te quede de cada venta después de pagar el costo de producción y lo que se lleva el canal
          (comisión, cargo fijo, envío e impuestos). Con esto se calcula el precio sugerido: un producto de $150 de
          costo tiene que dejar {pesos(gananciaPara(150, ganancia))}. $45 + 20% es lo que dan los precios que ya
          pusiste a mano (7 productos de ML, nov 2026).
        </span>
      </section>

      {!canales.length ? (
        <article className="card stack">
          <p style={{ margin: 0 }}>No hay canales todavía.</p>
          <form action={crearCanalesBasicosAction} className="row" style={{ margin: 0 }}>
            <button type="submit">Crear {CANALES_BASICOS.join(', ')}</button>
            <span className="muted small">vacíos, para que pongas sus tarifas reales.</span>
          </form>
        </article>
      ) : (
        <div className="stack">
          {canales.map((c, i) => {
            // Without shipping: it is per parcel, and $100 with a $67 parcel says nothing about the rates.
            const de100 = cuenta(100, 0, c, 0);
            return (
            <article key={c.id} className="card stack canal">
              <form action={actualizarCanalAction} className="row" style={{ margin: 0 }}>
                <input type="hidden" name="id" value={c.id} />
                <input name="nombre" defaultValue={c.nombre} required aria-label="Nombre" style={{ flex: '1 1 160px', fontWeight: 600 }} />
                <Campos c={c} />
                <input name="notas" defaultValue={c.notas ?? ''} placeholder="Notas (de qué depende la comisión, tipo de publicación…)" />
                <button type="submit">Guardar</button>
              </form>
              <div className="row small" style={{ margin: 0 }}>
                {canalCompleto(c) ? (
                  <span className="muted">
                    De cada $100 recibes {pesos(de100.recibes)}
                    {c.envio ? `, menos ${pesos(c.envio)} de envío` : ''}.
                  </span>
                ) : (
                  <span className="blocked">Faltan datos: se cuentan como 0 hasta que los pongas.</span>
                )}
                {usos.get(c.id) ? <span className="muted">· precio puesto en {usos.get(c.id)} productos</span> : null}
                {c.simulador_url ? (
                  <a href={c.simulador_url} target="_blank" rel="noreferrer" className="task-link">
                    Simulador ↗
                  </a>
                ) : null}
                <span className="row" style={{ margin: 0, gap: 4 }}>
                  {[-1, 1].map((d) =>
                    (d < 0 ? i > 0 : i < canales.length - 1) ? (
                      <form key={d} action={moverCanalAction}>
                        <input type="hidden" name="id" value={c.id} />
                        <input type="hidden" name="direccion" value={d} />
                        <button type="submit" className="mini" aria-label={d < 0 ? 'Subir' : 'Bajar'}>
                          {d < 0 ? '↑' : '↓'}
                        </button>
                      </form>
                    ) : null
                  )}
                </span>
                <details className="borrar-canal">
                  <summary className="muted">Borrar</summary>
                  <form action={borrarCanalAction} className="row" style={{ margin: 0 }}>
                    <input type="hidden" name="id" value={c.id} />
                    <label className="row checkbox" style={{ margin: 0, alignItems: 'center' }}>
                      <input type="checkbox" name="confirmar" required /> Sí, borrar
                      {usos.get(c.id) ? ` y sus ${usos.get(c.id)} precios` : ''}
                    </label>
                    <button type="submit" className="mini">
                      Borrar canal
                    </button>
                  </form>
                </details>
              </div>
            </article>
            );
          })}
        </div>
      )}

      <section className="card stack">
        <h2>Nuevo canal</h2>
        <form action={crearCanalAction} className="row form" style={{ marginTop: 0 }}>
          <input name="nombre" placeholder="Nombre (ej. Facebook Marketplace, venta directa, feria)" required style={{ flex: '1 1 220px' }} />
          <Campos />
          <button type="submit">Agregar</button>
        </form>
        <span className="muted small">
          Comisión: lo que es porcentaje del precio (comisión, cobro con tarjeta). Cargo fijo: lo que cobran por venta
          sin importar el precio. Envío: lo que tú pagas si el envío va por tu cuenta. Retenciones: el ISR y el IVA que
          el canal te retiene, en % del precio sin IVA (Mercado Libre: 2.5 y 8); 0 si no retiene. Cada variante de un
          canal (Clásica, Premium, un plan de Tiendanube…) es un canal aparte; con ↑ ↓ los dejas juntos. Deja vacío lo
          que no sepas.
        </span>
      </section>
    </div>
  );
}
