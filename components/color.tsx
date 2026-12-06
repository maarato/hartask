import { colorCss, esCualquiera, mismoNombre, NOMBRES_COLOR } from '@/lib/micho/colores';

/**
 * Colour name with its swatch. Unknown names show the name alone; `css` gives
 * the exact shade (a filament's hex) when the name is only its nearest one.
 */
export function Color({ nombre, css: exacto }: { nombre: string | null | undefined; css?: string | null }) {
  if (!nombre) return <span className="muted">—</span>;
  const cualquiera = esCualquiera(nombre);
  const css = exacto ?? colorCss(nombre);
  return (
    <span className="color">
      {cualquiera ? (
        <span className="muestra muestra-cualquiera" aria-hidden />
      ) : css ? (
        <span
          className={`muestra${css === 'transparent' ? ' muestra-transparente' : ''}`}
          style={css === 'transparent' ? undefined : { background: css }}
          aria-hidden
        />
      ) : null}
      {nombre}
    </span>
  );
}

/**
 * The colours one way of printing a product takes, side by side; the ones not
 * loaded (`faltan`) marked in yellow, and what a "Cualquiera" can be (`libres`).
 */
export function ColoresForma({
  colores,
  faltan = [],
  libres
}: {
  colores: string[];
  faltan?: string[];
  libres?: string[];
}) {
  const falta = (c: string) => faltan.some((f) => f === c || (!esCualquiera(c) && mismoNombre(f, c)));
  const comodinFalta = faltan.includes('Otro color');
  return (
    <span className="colores-forma">
      {colores.map((c, i) => {
        const marcado = esCualquiera(c) ? comodinFalta : falta(c);
        return (
          <span key={`${c}-${i}`} className={marcado ? 'color-falta' : undefined} title={marcado ? 'No está cargado' : undefined}>
            <Color nombre={c} />
            {esCualquiera(c) && libres?.length && !comodinFalta ? <span className="muted small"> ({libres.join(', ')})</span> : null}
          </span>
        );
      })}
    </span>
  );
}

/** One shared <datalist> for every colour input on a page (`list="colores"`). */
export function ListaColores() {
  return (
    <datalist id="colores">
      {NOMBRES_COLOR.map((n) => (
        <option key={n} value={n} />
      ))}
    </datalist>
  );
}

/**
 * A product's materials in one line, each colour with its swatch:
 * "MDF 3 mm 0.5 hoja natural · PLA 40 g ■ negro".
 */
export function Materiales({ lineas }: { lineas: { id: number; insumo: string; cantidad: number; unidad: string; color: string | null; tipo: string }[] }) {
  const materiales = lineas.filter((l) => l.tipo === 'Material');
  if (!materiales.length) return null;
  return (
    <span className="small materiales">
      {materiales.map((l, i) => (
        <span key={l.id}>
          {i ? ' · ' : ''}
          {l.insumo} {Number(l.cantidad.toFixed(2))} {l.unidad}
          {l.color ? (
            <>
              {' '}
              <Color nombre={l.color} />
            </>
          ) : null}
        </span>
      ))}
    </span>
  );
}
