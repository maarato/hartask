'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/** What the server keeps as it comes; anything bigger the page turns into a JPEG first. */
const MAXIMO = 25 * 1024 * 1024;
const TAL_CUAL = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/**
 * Draws a photo through an <img> (which already turns it upright) into a JPEG
 * of at most `max` px. Null when the browser cannot read the format.
 */
async function aJpeg(file: File, max: number): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = mal;
      i.src = url;
    });
    const escala = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * escala);
    canvas.height = Math.round(img.naturalHeight * escala);
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.92));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The photo goes up as it is, full resolution: it is the one opened big, and
 * the server makes the small one for the cards. Only a format the server keeps
 * as JPEG anyway (HEIC from some phones) or one over 25 MB is redrawn here,
 * at up to 4096 px.
 */
async function paraSubir(file: File): Promise<{ blob: Blob; nombre: string }> {
  if (TAL_CUAL.includes(file.type) && file.size <= MAXIMO) return { blob: file, nombre: file.name || 'pegada.png' };
  const jpeg = await aJpeg(file, 4096);
  return jpeg ? { blob: jpeg, nombre: 'foto.jpg' } : { blob: file, nombre: file.name || 'foto' };
}

/**
 * The card the next Ctrl+V goes to when more than one is open: the last one
 * opened, clicked or typed in.
 */
let activa: number | null = null;

/** The first image in a paste: a screenshot, "Copiar imagen" from a page, or an image file copied in the Explorer. */
function imagenPegada(datos: DataTransfer | null): File | null {
  for (const item of Array.from(datos?.items ?? [])) {
    if (item.kind === 'file' && item.type.startsWith('image/')) return item.getAsFile();
  }
  return null;
}

/**
 * The supply's photo inside its open card: the small one, which opens the
 * full-size one big when tapped. "Ponerle foto" opens the camera or the
 * gallery on a phone; on the PC an image copied to the clipboard is pasted
 * with Ctrl+V while the card is open (or with "Pegar"), without saving it
 * first. The new photo replaces the one shown.
 */
export function FotoInsumo({
  id,
  url,
  grande,
  nombre,
  icono
}: {
  id: number;
  /** The thumbnail. */
  url: string | null;
  /** The full-size photo, loaded only when opened. */
  grande: string | null;
  nombre: string;
  icono: string;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const visor = useRef<HTMLDialogElement>(null);
  const cerrar = useRef<HTMLButtonElement>(null);
  const [estado, setEstado] = useState<'' | 'subiendo' | 'quitando'>('');
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [abierta, setAbierta] = useState(false);
  const [medida, setMedida] = useState<{ w: number; h: number } | null>(null);
  // The Clipboard API only exists on localhost or https: from the phone (http://192.168…) there is no "Pegar".
  const [puedeLeer, setPuedeLeer] = useState(false);

  async function enviar(datos: FormData) {
    setError('');
    const r = await fetch('/api/micho/insumos/foto', { method: 'POST', body: datos }).catch(() => null);
    if (!r?.ok) {
      const cuerpo = (await r?.json().catch(() => null)) as { error?: string } | null;
      setError(cuerpo?.error ?? 'No se pudo guardar la foto');
      return;
    }
    setMedida(null);
    router.refresh();
  }

  async function subir(file: File | undefined | null) {
    if (!file) return;
    setEstado('subiendo');
    setAviso('');
    try {
      const { blob, nombre: archivo } = await paraSubir(file);
      const datos = new FormData();
      datos.set('id', String(id));
      datos.set('foto', blob, archivo);
      await enviar(datos);
    } finally {
      setEstado('');
      if (input.current) input.current.value = '';
    }
  }
  const subirRef = useRef(subir);
  subirRef.current = subir;

  useEffect(() => {
    setPuedeLeer(typeof navigator.clipboard?.read === 'function');
    const tarjeta = caja.current?.closest('details');
    if (!tarjeta) return;
    const marcar = () => {
      activa = id;
    };
    const alAbrir = () => {
      if (tarjeta.open) activa = id;
    };
    const alPegar = (e: ClipboardEvent) => {
      if (!tarjeta.open) return;
      if (document.querySelectorAll('details[data-insumo][open]').length > 1 && activa !== id) return;
      const archivo = imagenPegada(e.clipboardData);
      if (!archivo) return;
      // Text pasted into a field stays text; only an image becomes the photo.
      const campo = (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable]');
      if (campo && e.clipboardData?.types.includes('text/plain')) return;
      e.preventDefault();
      void subirRef.current(archivo);
    };
    tarjeta.addEventListener('pointerdown', marcar);
    tarjeta.addEventListener('focusin', marcar);
    tarjeta.addEventListener('toggle', alAbrir);
    document.addEventListener('paste', alPegar);
    return () => {
      tarjeta.removeEventListener('pointerdown', marcar);
      tarjeta.removeEventListener('focusin', marcar);
      tarjeta.removeEventListener('toggle', alAbrir);
      document.removeEventListener('paste', alPegar);
    };
  }, [id]);

  /** "Pegar": reads the clipboard (the browser asks permission the first time). */
  async function pegar() {
    setError('');
    setAviso('');
    try {
      for (const item of await navigator.clipboard.read()) {
        const tipo = item.types.find((t) => t.startsWith('image/'));
        if (!tipo) continue;
        const blob = await item.getType(tipo);
        await subir(new File([blob], `pegada.${tipo.split('/')[1] || 'png'}`, { type: tipo }));
        return;
      }
      setAviso('No hay una imagen copiada. Copia una (captura, "Copiar imagen" o el archivo) y vuelve a pegar.');
    } catch {
      setAviso('El navegador no dejó leer el portapapeles: con la tarjeta abierta, pega con Ctrl+V.');
    }
  }

  async function quitar() {
    if (!confirm(`¿Quitar la foto de ${nombre}? (El archivo se queda en la carpeta.)`)) return;
    setEstado('quitando');
    const datos = new FormData();
    datos.set('id', String(id));
    datos.set('quitar', '1');
    try {
      await enviar(datos);
    } finally {
      setEstado('');
    }
  }

  function verGrande() {
    setAbierta(true);
    visor.current?.showModal();
    cerrar.current?.focus();
  }

  return (
    <div className="insumo-foto" ref={caja}>
      {url ? (
        <button type="button" className="insumo-foto-grande" onClick={verGrande} title="Ver en grande">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={nombre} />
          <span className="insumo-foto-lupa" aria-hidden>
            ⤢
          </span>
        </button>
      ) : (
        <button
          type="button"
          className="insumo-foto-grande vacia"
          onClick={() => input.current?.click()}
          disabled={!!estado}
          title="Ponerle foto (o pega una imagen con Ctrl+V)"
        >
          <span className="insumo-foto-vacia" aria-hidden>
            {icono}
          </span>
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => subir(e.target.files?.[0])}
        disabled={!!estado}
        aria-label={url ? `Cambiar la foto de ${nombre}` : `Ponerle foto a ${nombre}`}
      />
      <span className="row small" style={{ margin: 0, gap: 6 }}>
        <button type="button" className="mini" onClick={() => input.current?.click()} disabled={!!estado}>
          {estado === 'subiendo' ? 'Subiendo…' : url ? '📷 Cambiar foto' : '📷 Ponerle foto'}
        </button>
        {puedeLeer ? (
          <button type="button" className="mini" onClick={pegar} disabled={!!estado} title="Pega la imagen que copiaste">
            📋 Pegar
          </button>
        ) : null}
        {url ? (
          <button type="button" className="mini" onClick={quitar} disabled={!!estado}>
            {estado === 'quitando' ? 'Quitando…' : 'Quitar'}
          </button>
        ) : null}
      </span>
      <span className="small muted insumo-foto-ayuda">o copia una imagen y pega con Ctrl+V</span>
      {aviso ? <span className="small margen-bajo">{aviso}</span> : null}
      {error ? <span className="small blocked">{error}</span> : null}

      {grande ? (
        <dialog
          ref={visor}
          className="visor"
          aria-label={`Foto de ${nombre}`}
          onClick={(e) => {
            // The backdrop and the empty space around the photo close it; the photo does not.
            const t = e.target as HTMLElement;
            if (t === e.currentTarget || t.classList.contains('visor-foto')) e.currentTarget.close();
          }}
        >
          <header className="visor-barra">
            <span className="visor-nombre muted small">{nombre}</span>
            {medida ? (
              <span className="muted small" title="Resolución de la foto guardada">
                {medida.w} × {medida.h} px
              </span>
            ) : null}
            <a href={grande} target="_blank" rel="noreferrer" className="task-link small">
              Original ↗
            </a>
            <button ref={cerrar} type="button" className="visor-cerrar" aria-label="Cerrar" onClick={() => visor.current?.close()}>
              ✕
            </button>
          </header>
          <div className="visor-cuerpo">
            <div className="visor-pista">
              <div className="visor-foto">
                {/* Loaded only once opened: the full-size photo can weigh megabytes. */}
                {abierta ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={grande}
                    alt={nombre}
                    draggable={false}
                    onLoad={(e) => setMedida({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </dialog>
      ) : null}
    </div>
  );
}
