import Link from 'next/link';
import { urlArchivo } from '@/components/producto-card';
import { CLOSED_STATUSES, type Task } from '@/lib/hartask/types';
import type { Producto } from '@/lib/micho/catalogo';
import type { Ficha } from '@/lib/micho/fichas';

/** Open subtasks, with whatever is already being worked on first; the rest keep the board order. */
export function tareasPendientes(ficha: Ficha | null | undefined): Task[] {
  const abiertas = ficha?.subtareas.filter((t) => !CLOSED_STATUSES.includes(t.status)) ?? [];
  return [...abiertas.filter((t) => t.status === 'IN_PROGRESS'), ...abiertas.filter((t) => t.status !== 'IN_PROGRESS')];
}

/** Has something left to do: an open subtask, or at least the ficha's own next step. */
export function tienePendiente(ficha: Ficha | null | undefined): boolean {
  return tareasPendientes(ficha).length > 0 || Boolean(ficha?.tarea.next_action);
}

/**
 * One compact line per unfinished product: what it is, and the task that comes
 * next. A ficha without subtasks shows its own next step in that place.
 */
export function ProductoPendiente({ p, ficha }: { p: Producto; ficha: Ficha }) {
  const pendientes = tareasPendientes(ficha);
  const [siguiente, ...resto] = pendientes;

  return (
    <article className="card pendiente">
      {p.foto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={urlArchivo(p.foto)} alt={p.nombre} loading="lazy" className="pendiente-foto" />
      ) : (
        <div className="pendiente-foto sin-foto" />
      )}

      <div className="stack pendiente-producto">
        <Link href={`/productos/${p.slug}`} className="fila-nombre">
          {p.nombre}
        </Link>
        <span className="row" style={{ margin: 0 }}>
          <span className="badge" data-estado={p.estado}>
            {p.detalle ?? p.estado}
          </span>
          <span className="category">{p.tecnica}</span>
        </span>
      </div>

      <div className="stack pendiente-sigue">
        {siguiente ? (
          <>
            <span className="row" style={{ margin: 0, flexWrap: 'nowrap', alignItems: 'baseline' }}>
              <span className="badge" data-status={siguiente.status}>
                {siguiente.status}
              </span>
              <Link href={`/tasks/${siguiente.public_id}`} className="pendiente-tarea">
                {siguiente.title}
              </Link>
            </span>
            {siguiente.next_action ? <span className="muted small">{siguiente.next_action}</span> : null}
          </>
        ) : (
          <span className="pendiente-tarea pendiente-solo">Sigue: {ficha.tarea.next_action}</span>
        )}
        {siguiente && ficha.tarea.next_action ? (
          <span className="producto-avance">Producto: {ficha.tarea.next_action}</span>
        ) : null}
      </div>

      <Link href={`/productos/${p.slug}`} className="muted small pendiente-mas">
        {resto.length ? `+${resto.length} ${resto.length === 1 ? 'tarea' : 'tareas'}` : siguiente ? 'Única tarea' : 'Sin subtareas'}
      </Link>
    </article>
  );
}
