'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

export type FotoGaleria = { src: string; nombre: string; ruta: string };

const ABRIR = 'galeria-fotos:abrir';

/** Ctrl/Cmd/Shift-click keeps the browser's own "open in a new tab". */
const conModificador = (e: MouseEvent) => e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0;

/**
 * Product photo grid. A plain click opens the photos big in a carousel on a
 * native <dialog> (Esc, focus and the backdrop come with it); the strip is
 * scroll-snap like the card carousel, so swiping on a phone needs no script.
 * Each thumb stays a link, so a modified click or a click before hydration
 * still opens the file in a new tab.
 */
export function GaleriaFotos({ fotos }: { fotos: FotoGaleria[] }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const pista = useRef<HTMLDivElement>(null);
  const tira = useRef<HTMLDivElement>(null);
  const cerrar = useRef<HTMLButtonElement>(null);
  const [actual, setActual] = useState(0);

  const ir = useCallback(
    (i: number, behavior: ScrollBehavior = 'smooth') => {
      const el = pista.current;
      if (!el) return;
      const destino = (i + fotos.length) % fotos.length;
      el.scrollTo({ left: destino * el.clientWidth, behavior });
    },
    [fotos.length]
  );

  const abrir = useCallback(
    (i: number) => {
      const d = dialogo.current;
      if (!d) return;
      if (!d.open) d.showModal();
      cerrar.current?.focus();
      setActual(i);
      ir(i, 'instant');
    },
    [ir]
  );

  // The summary photo at the top of the page opens this same dialog.
  useEffect(() => {
    const alAbrir = (e: Event) => abrir((e as CustomEvent<number>).detail ?? 0);
    window.addEventListener(ABRIR, alAbrir);
    return () => window.removeEventListener(ABRIR, alAbrir);
  }, [abrir]);

  // Keep the current thumb in view when there are more than fit.
  useEffect(() => {
    const cont = tira.current;
    const mini = cont?.children[actual] as HTMLElement | undefined;
    if (!cont || !mini) return;
    cont.scrollTo({ left: mini.offsetLeft - (cont.clientWidth - mini.offsetWidth) / 2, behavior: 'smooth' });
  }, [actual]);

  const foto = fotos[actual] ?? fotos[0];
  const varias = fotos.length > 1;

  return (
    <>
      <div className="galeria">
        {fotos.map((f, i) => (
          <a
            key={f.ruta}
            href={f.src}
            target="_blank"
            rel="noreferrer"
            title={f.ruta}
            onClick={(e) => {
              if (conModificador(e)) return;
              e.preventDefault();
              abrir(i);
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={f.src} alt={f.nombre} loading="lazy" />
          </a>
        ))}
      </div>

      <dialog
        ref={dialogo}
        className="visor"
        aria-label="Fotos del producto"
        onKeyDown={(e) => {
          if (!varias || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
          e.preventDefault();
          ir(actual + (e.key === 'ArrowLeft' ? -1 : 1));
        }}
        onClick={(e) => {
          // The backdrop and the empty space around a photo close it; the photo does not.
          const t = e.target as HTMLElement;
          if (t === e.currentTarget || t.classList.contains('visor-foto')) e.currentTarget.close();
        }}
      >
        <header className="visor-barra">
          <span className="visor-cuenta">
            {actual + 1}/{fotos.length}
          </span>
          <span className="visor-nombre muted small" title={foto?.ruta}>
            {foto?.nombre}
          </span>
          {foto ? (
            <a href={foto.src} target="_blank" rel="noreferrer" className="task-link small">
              Original ↗
            </a>
          ) : null}
          <button ref={cerrar} type="button" className="visor-cerrar" aria-label="Cerrar" onClick={() => dialogo.current?.close()}>
            ✕
          </button>
        </header>

        <div className="visor-cuerpo">
          <div
            ref={pista}
            className="visor-pista"
            onScroll={(e) => {
              const el = e.currentTarget;
              setActual(Math.round(el.scrollLeft / Math.max(el.clientWidth, 1)));
            }}
          >
            {fotos.map((f) => (
              <div key={f.ruta} className="visor-foto">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.src} alt={f.nombre} loading="lazy" draggable={false} />
              </div>
            ))}
          </div>
          {varias ? (
            <>
              <button type="button" className="carrusel-flecha izq" aria-label="Foto anterior" onClick={() => ir(actual - 1)}>
                ‹
              </button>
              <button type="button" className="carrusel-flecha der" aria-label="Foto siguiente" onClick={() => ir(actual + 1)}>
                ›
              </button>
            </>
          ) : null}
        </div>

        {varias ? (
          <div ref={tira} className="visor-miniaturas">
            {fotos.map((f, i) => (
              <button
                key={f.ruta}
                type="button"
                aria-label={`Foto ${i + 1}`}
                aria-current={i === actual}
                onClick={() => ir(i)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.src} alt="" loading="lazy" draggable={false} />
              </button>
            ))}
          </div>
        ) : null}
      </dialog>
    </>
  );
}

/** Wraps a photo elsewhere on the page so a click opens the gallery at `i`. */
export function AbrirGaleria({ i = 0, className, children }: { i?: number; className?: string; children: ReactNode }) {
  return (
    <a
      href="#fotos"
      className={className}
      onClick={(e) => {
        if (conModificador(e)) return;
        e.preventDefault();
        window.dispatchEvent(new CustomEvent(ABRIR, { detail: i }));
      }}
    >
      {children}
    </a>
  );
}
