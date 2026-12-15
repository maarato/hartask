import { urlArchivo } from '@/components/producto-card';
import { Visor3D } from '@/components/visor-3d';
import {
  ADHERENCIAS,
  type Impresion,
  minutosTexto,
  type Parametros3mf,
  parametrosDe3mf,
  PATRONES,
  PLACAS,
  resumenImpresion,
  SOPORTES,
  tieneMiniatura
} from '@/lib/micho/impresion';
import { formatoMedidas, type Medidas } from '@/lib/micho/medidas';
import { type ArchivoMarcado, nombrePieza, ROLES, seVeEn3D } from '@/lib/micho/modelos';
import { borrarImpresionAction, guardarFichaModeloAction, guardarImpresionAction, usarParametros3mfAction } from './actions';

/**
 * A product's 3D models as cards, one per model: its picture, the piece it is
 * and how many the product takes; open, the 3D view, the piece's sheet and how
 * it prints on each kind of machine (with what a 3mf project already says).
 */

const TIPO: Record<string, string> = {
  '.stl': 'STL',
  '.obj': 'OBJ',
  '.3mf': 'Proyecto 3MF',
  '.step': 'STEP',
  '.stp': 'STEP',
  '.f3d': 'Fusion 360',
  '.blend': 'Blender'
};

function tamano(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** "Bambu Lab A1" → "A1", "Creality K1C" → "K1C": machine chips on a closed card. */
function maquinaCorta(n: string): string {
  return n.replace(/^(Bambu Lab|Bambu|Creality|Flashforge|Anycubic|Aibecy|Elegoo|Prusa|Sovol)\s+/i, '') || n;
}

function num(v: number | null | undefined): string {
  return v == null ? '' : String(Number(v.toFixed(3)));
}

/** Every field of how it prints, in a grid; the same form adds one and changes one. */
function ImpresionForm({
  slug,
  archivo,
  listos,
  i,
  boton
}: {
  slug: string;
  archivo: string;
  listos: string[];
  i?: Impresion;
  boton: string;
}) {
  const campo = (nombre: string, etiqueta: string, valor: string, extra: Record<string, string> = {}, clase = '') => (
    <label className={`medida-campo ${clase}`}>
      <span>{etiqueta}</span>
      <input name={nombre} defaultValue={valor} autoComplete="off" {...extra} />
    </label>
  );
  return (
    <form action={guardarImpresionAction} className="medida-form impresion-form">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="archivo" value={archivo} />
      {i ? <input type="hidden" name="impresion_id" value={i.id} /> : null}
      {campo('maquina', 'Máquina', i?.maquina ?? '', { list: 'modelos-maquina', required: '', placeholder: 'Bambu Lab A1' }, 'ancho')}
      <label className="medida-campo ancho">
        <span>Archivo listo</span>
        <select name="archivo_listo" defaultValue={i?.archivo_listo ?? ''}>
          <option value="">—</option>
          {listos.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
      </label>
      {campo('material', 'Material', i?.material ?? '', { placeholder: 'PLA, PETG Jayo', list: 'materiales-impresion' }, 'ancho')}
      {campo('capa', 'Capa (mm)', num(i?.capa), { inputMode: 'decimal', placeholder: '0.2' })}
      {campo('paredes', 'Paredes', num(i?.paredes), { inputMode: 'numeric', placeholder: '3' })}
      {campo('relleno', 'Relleno (%)', num(i?.relleno), { inputMode: 'decimal', placeholder: '15' })}
      {campo('patron', 'Patrón', i?.patron ?? '', { list: 'patrones-relleno', placeholder: 'Giroide' })}
      {campo('soportes', 'Soportes', i?.soportes ?? '', { list: 'soportes-impresion', placeholder: 'Sin soportes' }, 'ancho')}
      {campo('adherencia', 'Adherencia', i?.adherencia ?? '', { list: 'adherencias-impresion', placeholder: 'Brim' })}
      {campo('boquilla', 'Boquilla (°C)', num(i?.boquilla), { inputMode: 'decimal', placeholder: '220' })}
      {campo('cama', 'Cama (°C)', num(i?.cama), { inputMode: 'decimal', placeholder: '65' })}
      {campo('placa', 'Placa', i?.placa ?? '', { list: 'placas-impresion', placeholder: 'PEI texturizada' })}
      {campo('tiempo', 'Tiempo', i?.minutos != null ? minutosTexto(i.minutos).replace(' min', '') : '', {
        placeholder: '1:30',
        title: 'Horas y minutos: 1:30, 2 h, 45 min'
      })}
      {campo('metros', 'Filamento (m)', num(i?.metros), { inputMode: 'decimal' })}
      {campo('gramos', 'Filamento (g)', num(i?.gramos), { inputMode: 'decimal' })}
      {campo('perfil', 'Perfil del slicer', i?.perfil ?? '', { placeholder: '0.20mm Standard @BBL A1' }, 'todo')}
      {campo('nota', 'Notas', i?.nota ?? '', { placeholder: 'Con la cara contra la cama, alisado arriba…' }, 'todo')}
      <button type="submit" className="medida-guardar">
        {boton}
      </button>
    </form>
  );
}

/** What a 3mf project carries, read from the file, with the button that saves it as this model's row. */
function Del3mf({ slug, archivo, p, guardada }: { slug: string; archivo: string; p: Parametros3mf; guardada: boolean }) {
  return (
    <div className="impresion del-3mf">
      <div className="medida-linea">
        <strong>{p.maquina ?? p.impresora ?? 'Sin impresora'}</strong>
        <span className="badge" data-fuente="Medido">
          lo dice el 3mf
        </span>
      </div>
      <span className="small">{resumenImpresion(p)}</span>
      <span className="small muted">
        {[
          p.impresora,
          p.perfil,
          p.material,
          p.placa,
          p.placas > 1 ? `${p.placas} placas` : null,
          p.minutos == null ? 'sin rebanar (tiempo y filamento salen al guardarlo rebanado)' : null
        ]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {p.ajustesPorPieza ? (
        <span className="small margen-bajo">Ojo: alguna pieza dentro del 3mf tiene ajustes propios distintos a estos.</span>
      ) : null}
      {p.maquina || p.impresora ? (
        <form action={usarParametros3mfAction} style={{ margin: 0 }}>
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="archivo" value={archivo} />
          <button type="submit" className="mini">
            {guardada ? 'Actualizar con lo del 3mf' : `Guardar como parámetros de ${p.maquina ?? p.impresora}`}
          </button>
        </form>
      ) : null}
    </div>
  );
}

export function ModelosImpresion({
  slug,
  modelos,
  impresiones,
  medidas,
  listos,
  maquinas
}: {
  slug: string;
  modelos: ArchivoMarcado[];
  impresiones: Map<string, Impresion[]>;
  medidas: Map<string, Medidas | null>;
  /** The product's 3mf and gcode files, offered as "file ready" for a machine. */
  listos: string[];
  /** Kinds of 3D printer in /maquinas, offered while typing the machine. */
  maquinas: string[];
}) {
  return (
    <>
      <datalist id="modelos-maquina">
        {maquinas.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <datalist id="soportes-impresion">
        {SOPORTES.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      <datalist id="adherencias-impresion">
        {ADHERENCIAS.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      <datalist id="placas-impresion">
        {PLACAS.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      <datalist id="patrones-relleno">
        {PATRONES.map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>
      <datalist id="materiales-impresion">
        {['PLA', 'PLA+', 'PETG', 'PLA mármol', 'PLA silk', 'TPU', 'ABS', 'ASA'].map((v) => (
          <option key={v} value={v} />
        ))}
      </datalist>

      <div className="modelos-grid">
        {modelos.map((a) => {
          const p3mf = a.ext.toLowerCase() === '.3mf' ? parametrosDe3mf(a.ruta) : null;
          const filas = impresiones.get(a.clave) ?? [];
          const foto = tieneMiniatura(a.ruta) ? `/api/micho/modelos/miniatura?ruta=${encodeURIComponent(a.ruta)}&v=${a.bytes}` : null;
          const pieza = nombrePieza(a, a);
          const m = medidas.get(a.clave);
          const del3mfGuardada = !!p3mf?.maquina && filas.some((f) => f.maquina.toLowerCase() === p3mf.maquina!.toLowerCase());
          return (
            <details key={a.clave} className="card insumo-card modelo-card" id={`modelo-${encodeURIComponent(a.clave)}`}>
              <summary className="insumo-sum">
                <span className={`insumo-mini modelo-mini${p3mf || a.ext.toLowerCase() === '.3mf' ? ' placa' : ''}`}>
                  {foto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={foto} alt="" loading="lazy" />
                  ) : (
                    <span aria-hidden>🧊</span>
                  )}
                </span>
                <span className="insumo-titulo">
                  <span className="insumo-nombre">
                    {pieza}
                    {a.cantidad && a.cantidad > 1 ? <span className="modelo-cantidad"> ×{a.cantidad}</span> : null}
                  </span>
                  <span className="insumo-extra small">
                    {a.produccion ? <span className="badge produccion">Producción</span> : null}
                    {a.rol ? (
                      <span className="badge" data-rol={a.rol}>
                        {a.rol}
                      </span>
                    ) : null}
                    <span className="muted">
                      {TIPO[a.ext.toLowerCase()] ?? a.ext.replace('.', '').toUpperCase()}
                      {a.pieza ? ` · ${a.nombre}` : ''}
                    </span>
                  </span>
                </span>
                {filas.length || p3mf?.maquina ? (
                  <span className="modelo-maquinas small">
                    {[...new Set([...filas.map((f) => f.maquina), ...(p3mf?.maquina && !del3mfGuardada ? [p3mf.maquina] : [])])].map(
                      (n) => (
                        <span key={n} className="badge">
                          {maquinaCorta(n)}
                        </span>
                      )
                    )}
                  </span>
                ) : null}
              </summary>

              <div className="insumo-cuerpo">
                <section className="insumo-bloque">
                  <h3 className="insumo-h">🧊 Modelo</h3>
                  {seVeEn3D(a.ext) ? (
                    <Visor3D url={urlArchivo(a.ruta)} ext={a.ext.toLowerCase()} bytes={a.bytes} conTarjeta ruta={foto ? undefined : a.ruta} />
                  ) : foto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={foto} alt={pieza} className="modelo-placa" />
                  ) : null}
                  <span className="small muted">
                    <a href={urlArchivo(a.ruta)} className="task-link">
                      {a.clave}
                    </a>{' '}
                    · {tamano(a.bytes)}
                    {m ? ` · ${formatoMedidas(m)}` : ''}
                  </span>
                </section>

                <section className="insumo-bloque">
                  <h3 className="insumo-h">✏️ Ficha de la pieza</h3>
                  <form action={guardarFichaModeloAction} className="medida-form">
                    <input type="hidden" name="slug" value={slug} />
                    <input type="hidden" name="archivo" value={a.clave} />
                    <label className="medida-campo ancho">
                      <span>Pieza</span>
                      <input name="pieza" defaultValue={a.pieza ?? ''} placeholder={nombrePieza(a)} autoComplete="off" />
                    </label>
                    <label className="medida-campo">
                      <span>Cuántas lleva</span>
                      <input name="cantidad" defaultValue={a.cantidad ?? ''} inputMode="numeric" placeholder="1" />
                    </label>
                    <label className="medida-campo">
                      <span>Qué es</span>
                      <select name="rol" defaultValue={a.rol ?? ''}>
                        <option value="">Sin marcar</option>
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="medida-campo ancho">
                      <span>Material</span>
                      <input name="material" defaultValue={a.material ?? ''} list="materiales-impresion" placeholder="PLA" />
                    </label>
                    <label className="medida-campo ancho">
                      <span>Color</span>
                      <input name="color" defaultValue={a.color ?? ''} placeholder="Verde" />
                    </label>
                    <label className="medida-campo todo">
                      <span>Notas</span>
                      <textarea name="nota" rows={2} defaultValue={a.nota ?? ''} placeholder="Cómo va en la cama, qué lleva adentro, versión…" />
                    </label>
                    <button type="submit" className="medida-guardar">
                      Guardar
                    </button>
                  </form>
                </section>

                <section className="insumo-bloque">
                  <h3 className="insumo-h">🖨️ Cómo se imprime</h3>
                  {p3mf ? <Del3mf slug={slug} archivo={a.clave} p={p3mf} guardada={del3mfGuardada} /> : null}
                  {filas.length ? (
                    <ul className="medidas">
                      {filas.map((f) => (
                        <li key={f.id} className="medida impresion">
                          <div className="medida-linea">
                            <strong>{f.maquina}</strong>
                            {f.archivo_listo ? (
                              <span className="small muted">listo: {f.archivo_listo === a.clave ? 'este archivo' : f.archivo_listo}</span>
                            ) : null}
                          </div>
                          {resumenImpresion(f) ? <span className="small">{resumenImpresion(f)}</span> : null}
                          {f.material || f.placa || f.perfil ? (
                            <span className="small muted">{[f.material, f.placa, f.perfil].filter(Boolean).join(' · ')}</span>
                          ) : null}
                          {f.nota ? <p className="small muted medida-nota">{f.nota}</p> : null}
                          <details className="medida-editar">
                            <summary className="small muted">Editar</summary>
                            <ImpresionForm slug={slug} archivo={a.clave} listos={listos} i={f} boton="Guardar" />
                            <form action={borrarImpresionAction} style={{ margin: '6px 0 0' }}>
                              <input type="hidden" name="slug" value={slug} />
                              <input type="hidden" name="archivo" value={a.clave} />
                              <input type="hidden" name="impresion_id" value={f.id} />
                              <button type="submit" className="mini borrar-medida">
                                Quitar los de {maquinaCorta(f.maquina)}
                              </button>
                            </form>
                          </details>
                        </li>
                      ))}
                    </ul>
                  ) : !p3mf ? (
                    <p className="small muted" style={{ margin: 0 }}>
                      Todavía sin parámetros.
                    </p>
                  ) : null}
                  <details className="medida-nueva">
                    <summary className="small">＋ Agregar parámetros de una máquina</summary>
                    <ImpresionForm slug={slug} archivo={a.clave} listos={listos} boton="Agregar" />
                  </details>
                </section>
              </div>
            </details>
          );
        })}
      </div>
    </>
  );
}
