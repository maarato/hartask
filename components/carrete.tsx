import { esPoco, porcentaje } from '@/lib/micho/carretes';
import { colorCss } from '@/lib/micho/colores';

/** What a spool has left: a bar against what it started with, and the grams. Yellow when low, red at none. */
export function Gramos({ gramos, inicial }: { gramos: number; inicial: number }) {
  const pct = porcentaje({ gramos, gramos_inicial: inicial });
  const estado = gramos <= 0 ? 'vacio' : esPoco({ gramos }) ? 'poco' : 'ok';
  return (
    <span className="gramos" data-estado={estado} title={`Quedan ${Math.round(gramos)} de ${Math.round(inicial)} g`}>
      <span className="gramos-barra" aria-hidden>
        <span style={{ width: `${pct}%` }} />
      </span>
      <span className="gramos-num">{Math.round(gramos)} g</span>
    </span>
  );
}

/** Just the colour's swatch, for tight places like a grams field per AMS slot. */
export function Muestra({ nombre }: { nombre: string | null | undefined }) {
  const css = nombre ? colorCss(nombre) : null;
  if (!css) return null;
  return (
    <span
      className={`muestra${css === 'transparent' ? ' muestra-transparente' : ''}`}
      style={css === 'transparent' ? undefined : { background: css }}
      title={nombre ?? undefined}
      aria-hidden
    />
  );
}
