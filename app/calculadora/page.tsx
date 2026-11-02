import Link from 'next/link';
import { Color, ListaColores } from '@/components/color';
import { ESTADOS, listarProductos } from '@/lib/micho/catalogo';
import {
  ajustes as leerAjustes,
  calcular,
  costoHora,
  datosCalculo,
  duracion,
  FILAS_EXTRA,
  FILAS_MATERIAL,
  hayAlgo,
  insumoManoObra,
  leerEntrada,
  medidaHoja,
  type Params,
  type Pestana,
  PESTANAS,
  tiposDe
} from '@/lib/micho/calculadora';
import { cantidad, type Insumo, listarInsumos, nombreInsumo, pesos, tieneStock, TIPOS_INSUMO } from '@/lib/micho/costos';
import { listarMaquinas } from '@/lib/micho/maquinas';
import { canalCompleto, gananciaObjetivo, gananciaPara, listarCanales, precioSugerido, textoGanancia } from '@/lib/micho/precios';
import { ajustesAction, guardarEnProductoAction } from './actions';
import { Utilidad } from './utilidad';

export const dynamic = 'force-dynamic';

/** Supplies grouped by type, each with its unit and whether it has a price. */
function SelectInsumo({
  name,
  insumos,
  valor,
  vacio
}: {
  name: string;
  insumos: Insumo[];
  valor: string;
  vacio: string;
}) {
  const grupos = TIPOS_INSUMO.map((t) => [t, insumos.filter((i) => i.tipo === t)] as const).filter(([, l]) => l.length);
  return (
    <select name={name} defaultValue={valor} aria-label={vacio}>
      <option value="">{vacio}</option>
      {grupos.map(([tipo, lista]) => (
        <optgroup key={tipo} label={tipo}>
          {lista.map((i) => (
            <option key={i.id} value={i.id}>
              {nombreInsumo(i)} ({i.unidad}){i.precio === null ? ' — sin precio' : ''}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function Num({ name, valor, etiqueta, unidad }: { name: string; valor: string; etiqueta: string; unidad?: string }) {
  return (
    <label className="row campo-num">
      <input name={name} inputMode="decimal" defaultValue={valor} placeholder="0" aria-label={etiqueta} />
      {unidad ? <span className="muted small">{unidad}</span> : null}
    </label>
  );
}

const TEXTOS: Record<Pestana, { tiempo: string; material: string; tanda: string }> = {
  '3d': {
    tiempo: 'El tiempo que da el laminador (Bambu Studio, Orca, Cura) para toda la placa.',
    material: 'Lo que usa toda la placa, en la unidad del insumo (gramos del laminador, purga incluida).',
    tanda: 'Cuántas piezas buenas salen de esa placa.'
  },
  laser: {
    tiempo: 'El tiempo que estima LightBurn (o MR Carve) para todo el trabajo.',
    material: 'Lo que usa todo el trabajo: 1 = una hoja entera, 0.5 = media.',
    tanda: 'Cuántas piezas salen de ese trabajo.'
  }
};

export default async function CalculadoraPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const a = leerAjustes();
  const e = leerEntrada(params, a);
  const p = e.pestana;
  const v = (k: string) => {
    const x = params[k];
    return (Array.isArray(x) ? x[0] : x) ?? '';
  };

  const insumos = listarInsumos().filter((i) => tieneStock(i.tipo));
  const maquinas = listarMaquinas().filter((m) => tiposDe(p).includes(m.tipo));
  const mano = insumoManoObra();
  const r = hayAlgo(e) ? calcular(e, datosCalculo(e)) : null;
  const canales = listarCanales();
  const ganancia = gananciaObjetivo();
  const productos = listarProductos().filter((x) => x.slug);
  const q = new URLSearchParams(
    Object.entries(params).flatMap(([k, x]) => (x === undefined ? [] : (Array.isArray(x) ? x : [x]).map((y) => [k, y])))
  ).toString();
  const hojaDelInsumo = (() => {
    const i = insumos.find((x) => String(x.id) === v('am'));
    return i ? medidaHoja(i.unidad) : null;
  })();

  const utilidad = v('t') === 'utilidad';

  return (
    <div className="stack sections">
      <ListaColores />
      <header className="section-head">
        <h1 style={{ margin: 0 }}>Calculadora</h1>
        <p className="muted">
          {utilidad
            ? 'Cuánto te queda de cada venta en cada canal, después de comisiones, envío, impuestos y el costo.'
            : 'Cuánto cuesta una pieza: material, tiempo de máquina, fallas, empaque y tu trabajo.'}
        </p>
        <nav className="vista-toggle" aria-label="Calculadora">
          {(Object.keys(PESTANAS) as Pestana[]).map((t) => (
            <Link key={t} href={`/calculadora?t=${t}`} aria-current={!utilidad && p === t ? 'page' : undefined}>
              {PESTANAS[t]}
            </Link>
          ))}
          <Link href="/calculadora?t=utilidad" aria-current={utilidad ? 'page' : undefined}>
            Utilidad
          </Link>
        </nav>
      </header>

      {utilidad ? (
        <Utilidad v={v} />
      ) : (
      <>
      <form method="get" action="/calculadora" className="stack calc">
        <input type="hidden" name="t" value={p} />

        <section className="card stack">
          <h2>La tanda</h2>
          <div className="calc-campos">
            <label className="stack field">
              <span>Máquina</span>
              <select name="m" defaultValue={v('m')}>
                <option value="">Elige…</option>
                {maquinas.map((m) => {
                  const c = costoHora(m, a.precioKwh).total;
                  return (
                    <option key={m.id} value={m.slug}>
                      {m.apodo ?? m.nombre} — {c === null ? 'sin costo por hora' : `${pesos(c)}/h`}
                      {m.estado === 'Fuera de servicio' ? ' (fuera de servicio)' : ''}
                    </option>
                  );
                })}
              </select>
            </label>
            <div className="stack field">
              <span>Tiempo</span>
              <div className="row" style={{ margin: 0 }}>
                {p === '3d' ? (
                  <>
                    <Num name="h" valor={v('h')} etiqueta="Horas" unidad="h" />
                    <Num name="min" valor={v('min')} etiqueta="Minutos" unidad="min" />
                  </>
                ) : (
                  <>
                    <Num name="min" valor={v('min')} etiqueta="Minutos" unidad="min" />
                    <Num name="s" valor={v('s')} etiqueta="Segundos" unidad="s" />
                  </>
                )}
              </div>
            </div>
            <div className="stack field">
              <span>Piezas que salen</span>
              <Num name="n" valor={v('n')} etiqueta="Piezas que salen" unidad="pz" />
            </div>
          </div>
          <span className="muted small">
            {TEXTOS[p].tiempo} {TEXTOS[p].tanda}
          </span>

          <h3 className="calc-sub">Material de la tanda</h3>
          <div className="stack" style={{ gap: 8 }}>
            {Array.from({ length: FILAS_MATERIAL[p] }, (_, k) => k + 1).map((i) => (
              <div key={i} className="calc-linea">
                <SelectInsumo name={`mat${i}`} insumos={insumos} valor={v(`mat${i}`)} vacio="Material…" />
                <input name={`cant${i}`} inputMode="decimal" defaultValue={v(`cant${i}`)} placeholder="Cantidad" aria-label="Cantidad" />
                <input name={`col${i}`} list="colores" defaultValue={v(`col${i}`)} placeholder="Color (opcional)" aria-label="Color" />
              </div>
            ))}
          </div>
          <span className="muted small">{TEXTOS[p].material}</span>

          {p === 'laser' ? (
            <details className="stack" open={Boolean(v('am'))}>
              <summary className="small muted">O por tamaño de pieza (piezas sueltas, retazos)</summary>
              <div className="stack" style={{ gap: 8, marginTop: 8 }}>
                <div className="calc-linea">
                  <SelectInsumo name="am" insumos={insumos} valor={v('am')} vacio="Material en hoja…" />
                  <input name="ac" list="colores" defaultValue={v('ac')} placeholder="Color (opcional)" aria-label="Color" />
                </div>
                <div className="row" style={{ margin: 0 }}>
                  <span className="muted small">Pieza</span>
                  <Num name="pa" valor={v('pa')} etiqueta="Ancho de la pieza" />
                  <span className="muted small">×</span>
                  <Num name="pb" valor={v('pb')} etiqueta="Alto de la pieza" unidad="cm" />
                  <span className="muted small" style={{ marginLeft: 12 }}>
                    Hoja
                  </span>
                  <Num name="ha" valor={v('ha')} etiqueta="Ancho de la hoja" />
                  <span className="muted small">×</span>
                  <Num name="hb" valor={v('hb')} etiqueta="Alto de la hoja" unidad="cm" />
                  <span className="muted small" style={{ marginLeft: 12 }}>
                    Merma
                  </span>
                  <Num name="mm" valor={params.mm === undefined ? String(a.mermaLaser ?? '') : v('mm')} etiqueta="Merma" unidad="%" />
                </div>
                <span className="muted small">
                  Se cobra la parte de la hoja que ocupa la pieza, más la merma. La hoja vacía toma la medida de la unidad
                  del insumo (“hoja 30×30 cm”){hojaDelInsumo ? `: ${cantidad(hojaDelInsumo[0])}×${cantidad(hojaDelInsumo[1])} cm` : ''}.
                  Usa esto o las líneas de arriba para el mismo material, no los dos.
                </span>
              </div>
            </details>
          ) : null}
        </section>

        <section className="card stack">
          <h2>Por pieza</h2>
          <div className="stack" style={{ gap: 8 }}>
            {Array.from({ length: FILAS_EXTRA }, (_, k) => k + 1).map((i) => (
              <div key={i} className="calc-linea sin-color">
                <SelectInsumo name={`ex${i}`} insumos={insumos} valor={v(`ex${i}`)} vacio="Empaque, componente…" />
                <input name={`exc${i}`} inputMode="decimal" defaultValue={v(`exc${i}`)} placeholder="Cantidad" aria-label="Cantidad por pieza" />
              </div>
            ))}
          </div>
          <div className="row" style={{ margin: 0, gap: 16 }}>
            <span className="row" style={{ margin: 0 }}>
              <span className="muted small">Mano de obra</span>
              <Num name="mo" valor={v('mo')} etiqueta="Minutos de mano de obra por pieza" unidad="min" />
            </span>
            <span className="row" style={{ margin: 0 }}>
              <span className="muted small">Fallas</span>
              <Num
                name="f"
                valor={params.f === undefined ? String((p === '3d' ? a.fallas3d : a.fallasLaser) ?? '') : v('f')}
                etiqueta="Porcentaje de fallas"
                unidad="%"
              />
            </span>
            <button type="submit" style={{ marginLeft: 'auto' }}>
              Calcular
            </button>
          </div>
          <span className="muted small">
            Mano de obra: minutos de tu trabajo por pieza (quitar soportes, lijar, armar, empacar). Fallas: de cada 100
            tandas, cuántas se tiran; se cobra sobre material y máquina.
          </span>
        </section>
      </form>

      {r ? (
        <section className="card stack">
          <header className="section-head">
            <h2>Costo por pieza</h2>
            <span className={`badge ${r.completo ? 'costo' : 'costo-incompleto'}`}>
              {pesos(r.porPieza)}
              {r.completo ? '' : ' (incompleto)'}
            </span>
            {e.piezas > 1 ? (
              <span className="muted small">
                tanda de {e.piezas} pz: {pesos(r.tanda)}
              </span>
            ) : null}
            {e.horas > 0 ? <span className="muted small">· {duracion(e.horas)} de máquina</span> : null}
          </header>
          <div className="tabla-wrap">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Concepto</th>
                  <th>Cómo</th>
                  <th style={{ textAlign: 'right' }}>Por pieza</th>
                </tr>
              </thead>
              <tbody>
                {r.renglones.map((x, i) => (
                  <tr key={i}>
                    <td>
                      {x.concepto}
                      {x.color ? (
                        <>
                          {' '}
                          <Color nombre={x.color} />
                        </>
                      ) : null}
                    </td>
                    <td className="muted">{x.detalle}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {x.porPieza === null ? <span className="blocked small">sin precio</span> : pesos(x.porPieza)}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={2} style={{ textAlign: 'right' }}>
                    <strong>Costo por pieza{r.completo ? '' : ' (incompleto)'}</strong>
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <strong>{pesos(r.porPieza)}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {r.faltan.length ? (
            <span className="small margen-bajo">
              Falta para el costo completo: {r.faltan.join(', ')}. Los precios van en{' '}
              <Link href="/insumos" className="task-link">
                Insumos
              </Link>
              , el costo por hora en la{' '}
              {e.maquina ? (
                <Link href={`/maquinas/${e.maquina}#costo`} className="task-link">
                  máquina
                </Link>
              ) : (
                'máquina'
              )}{' '}
              y el kWh y la mano de obra en <a href="#ajustes" className="task-link">Ajustes</a>.
            </span>
          ) : null}

          {canales.length ? (
            <>
              <h3 className="calc-sub">
                Precio sugerido{' '}
                <span className="muted small">
                  para ganar {pesos(gananciaPara(r.porPieza, ganancia))} ({textoGanancia(ganancia)})
                </span>
              </h3>
              <div className="row" style={{ margin: 0, gap: 16 }}>
                {canales.map((c) => {
                  const s = precioSugerido(r.porPieza, c, ganancia);
                  return (
                    <span key={c.id} className="stack" style={{ gap: 2 }}>
                      <span className="muted small">{c.nombre}</span>
                      <strong>{s === null ? 'no alcanza' : pesos(s)}</strong>
                      {!canalCompleto(c) ? (
                        <Link href="/canales" className="blocked small">
                          faltan sus tarifas
                        </Link>
                      ) : null}
                    </span>
                  );
                })}
              </div>
              {!r.completo ? (
                <span className="small margen-bajo">Con el costo incompleto el sugerido sale bajo.</span>
              ) : null}
              <Link href={`/calculadora?t=utilidad&costo=${r.porPieza.toFixed(2)}`} className="task-link small">
                Ver la utilidad por canal con este costo →
              </Link>
            </>
          ) : null}

          <h3 className="calc-sub">Guardar como costeo de un producto</h3>
          <form action={guardarEnProductoAction} className="row" style={{ margin: 0 }}>
            <input type="hidden" name="q" value={q} />
            <select name="slug" required defaultValue="" style={{ flex: '1 1 260px' }} aria-label="Producto">
              <option value="" disabled>
                Producto…
              </option>
              {ESTADOS.map((estado) => (
                <optgroup key={estado} label={estado}>
                  {productos
                    .filter((x) => x.estado === estado)
                    .map((x) => (
                      <option key={x.slug} value={x.slug!}>
                        {x.nombre}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <label className="row checkbox" style={{ margin: 0, alignItems: 'center', flex: '0 0 auto' }}>
              <input type="checkbox" name="reemplazar" defaultChecked /> Reemplazar el costeo que ya tenga
            </label>
            <button type="submit">Guardar</button>
          </form>
          <span className="muted small">
            Queda por pieza en “Producción y costo”: material y máquina con las fallas ya sumadas, empaque y mano de
            obra. El tiempo de máquina se guarda como el insumo “Hora &lt;máquina&gt;”, que sigue solo al costo de la
            máquina.
          </span>
        </section>
      ) : null}

      <section className="card stack" id="ajustes">
        <h2>Ajustes</h2>
        <form action={ajustesAction} className="row" style={{ margin: 0 }}>
          <label className="row campo-num">
            <span className="muted small">Luz $</span>
            <input name="precio_kwh" inputMode="decimal" defaultValue={a.precioKwh ?? ''} placeholder="?" aria-label="Precio del kWh" />
            <span className="muted small">/kWh</span>
          </label>
          <label className="row campo-num">
            <span className="muted small">Mano de obra $</span>
            <input name="mano_obra" inputMode="decimal" defaultValue={mano?.precio ?? ''} placeholder="?" aria-label="Mano de obra por hora" />
            <span className="muted small">/h</span>
          </label>
          <label className="row campo-num">
            <span className="muted small">Fallas 3D</span>
            <input name="fallas_3d" inputMode="decimal" defaultValue={a.fallas3d ?? ''} placeholder="0" aria-label="Fallas en 3D" />
            <span className="muted small">%</span>
          </label>
          <label className="row campo-num">
            <span className="muted small">Fallas láser</span>
            <input name="fallas_laser" inputMode="decimal" defaultValue={a.fallasLaser ?? ''} placeholder="0" aria-label="Fallas en láser" />
            <span className="muted small">%</span>
          </label>
          <label className="row campo-num">
            <span className="muted small">Merma láser</span>
            <input name="merma_laser" inputMode="decimal" defaultValue={a.mermaLaser ?? ''} placeholder="0" aria-label="Merma en láser" />
            <span className="muted small">%</span>
          </label>
          <button type="submit">Guardar</button>
        </form>
        <span className="muted small">
          Luz: lo que pagas por kWh (total del recibo ÷ kWh consumidos). Mano de obra: lo que vale una hora de tu
          trabajo. Fallas y merma son los valores con que arranca la calculadora; en cada cálculo los puedes cambiar.
        </span>

        <h3 className="calc-sub">Costo por hora de las máquinas ({PESTANAS[p]})</h3>
        <ul className="sin-vinetas stack" style={{ gap: 4 }}>
          {maquinas.map((m) => {
            const c = costoHora(m, a.precioKwh);
            return (
              <li key={m.id} className="row small" style={{ margin: 0 }}>
                <Link href={`/maquinas/${m.slug}#costo`} className="task-link">
                  {m.apodo ?? m.nombre}
                </Link>
                {c.total === null ? (
                  <span className="muted">sin costo por hora</span>
                ) : (
                  <span className={c.faltan.length ? 'margen-bajo' : 'margen-ok'}>
                    {pesos(c.total)}/h{c.faltan.length ? ' (incompleto)' : ''}
                  </span>
                )}
                {m.estado === 'Fuera de servicio' ? <span className="muted">· fuera de servicio</span> : null}
              </li>
            );
          })}
        </ul>
      </section>
      </>
      )}
    </div>
  );
}
