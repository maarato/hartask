'use client';

import { useState } from 'react';

/**
 * A folder path with a copy button, to paste it into the Explorer: the files
 * themselves only download from the browser. Over the home network (plain
 * http) there is no `navigator.clipboard`, so it falls back to a selection.
 * `abrir` opens the folder in the Explorer of the PC itself.
 */
export function CopiarRuta({ ruta, abrir }: { ruta: string; abrir?: () => Promise<boolean> }) {
  const [copiada, setCopiada] = useState(false);
  const [abierta, setAbierta] = useState<'abriendo' | 'si' | 'no' | null>(null);

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(ruta);
    } catch {
      const t = document.createElement('textarea');
      t.value = ruta;
      document.body.appendChild(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    setCopiada(true);
    setTimeout(() => setCopiada(false), 1500);
  };

  const abrirEnPc = async () => {
    if (!abrir) return;
    setAbierta('abriendo');
    const ok = await abrir().catch(() => false);
    setAbierta(ok ? 'si' : 'no');
    setTimeout(() => setAbierta(null), 2500);
  };

  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row copiar-ruta">
        <code>{ruta}</code>
        <button type="button" className="mini" onClick={copiar}>
          {copiada ? 'Copiada' : 'Copiar'}
        </button>
      </div>
      {abrir ? (
        <div className="row" style={{ margin: 0, gap: 8 }}>
          <button type="button" className="mini" onClick={abrirEnPc} disabled={abierta === 'abriendo'}>
            Abrir carpeta en la PC
          </button>
          {abierta === 'si' ? <span className="muted small">Abierta en el Explorador de la PC</span> : null}
          {abierta === 'no' ? <span className="blocked small">No se pudo abrir</span> : null}
        </div>
      ) : null}
    </div>
  );
}
