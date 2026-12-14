'use client';

import { useEffect, useState } from 'react';

function sinAcentos(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/** Opens the card the address points at (/insumos#insumo-25) and brings it into view. */
function abrirDelHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  const el = id ? document.getElementById(id) : null;
  if (el instanceof HTMLDetailsElement) {
    el.open = true;
    el.scrollIntoView({ block: 'start' });
  }
}

/**
 * Search and type filter for the supplies page. The cards are server-rendered;
 * this only hides the ones that do not match (and a group left empty), so the
 * forms inside them keep working as they are.
 */
export function FiltroInsumos({ tipos }: { tipos: { tipo: string; n: number }[] }) {
  const [q, setQ] = useState('');
  const [tipo, setTipo] = useState('');

  useEffect(() => {
    const nq = sinAcentos(q.trim());
    document.querySelectorAll<HTMLElement>('[data-insumo]').forEach((el) => {
      const ok = (!tipo || el.dataset.tipo === tipo) && (!nq || sinAcentos(el.dataset.buscar ?? '').includes(nq));
      el.hidden = !ok;
    });
    document.querySelectorAll<HTMLElement>('[data-grupo]').forEach((g) => {
      g.hidden = !g.querySelector('[data-insumo]:not([hidden])');
    });
  }, [q, tipo]);

  useEffect(() => {
    abrirDelHash();
    window.addEventListener('hashchange', abrirDelHash);
    // An opened card puts itself in the address, so the link can be sent; closing it takes it out.
    const alAbrir = (e: Event) => {
      const el = e.target;
      if (!(el instanceof HTMLDetailsElement) || !el.dataset.insumo || !el.id) return;
      if (el.open) history.replaceState(null, '', `#${el.id}`);
      else if (location.hash === `#${el.id}`) history.replaceState(null, '', location.pathname + location.search);
    };
    document.addEventListener('toggle', alAbrir, true);
    return () => {
      window.removeEventListener('hashchange', abrirDelHash);
      document.removeEventListener('toggle', alAbrir, true);
    };
  }, []);

  return (
    <div className="insumos-filtro">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Buscar insumo (imán, socket, caja…)"
        aria-label="Buscar insumo"
      />
      <div className="segmentos" role="radiogroup" aria-label="Tipo de insumo">
        {[{ tipo: '', n: tipos.reduce((s, t) => s + t.n, 0) }, ...tipos].map((t) => (
          <label key={t.tipo || 'todos'} className="segmento">
            <input type="radio" name="filtro-tipo" checked={tipo === t.tipo} onChange={() => setTipo(t.tipo)} />
            <span>
              {t.tipo || 'Todos'} <small className="muted">{t.n}</small>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
