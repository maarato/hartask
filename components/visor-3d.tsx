'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * The third client component, after the nav and the Mermaid renderer: a 3D
 * model is drawn by WebGL in the browser, which the server cannot do. Used on
 * the product page for every STL and OBJ. three.js and the file load only when
 * asked for, since a model can run to tens of MB.
 */
/**
 * What was drawn, at most 480 px, as the model's card picture. Read in the
 * same frame it was drawn: WebGL clears the canvas once it is on screen.
 */
function guardarFoto(lienzo: HTMLCanvasElement, ruta: string): void {
  const escala = Math.min(1, 480 / Math.max(lienzo.width, lienzo.height));
  const chico = document.createElement('canvas');
  chico.width = Math.round(lienzo.width * escala);
  chico.height = Math.round(lienzo.height * escala);
  chico.getContext('2d')?.drawImage(lienzo, 0, 0, chico.width, chico.height);
  void fetch('/api/micho/modelos/miniatura', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ruta, png: chico.toDataURL('image/png') })
  }).catch(() => {});
}

export function Visor3D({
  url,
  ext,
  bytes,
  conTarjeta = false,
  ruta
}: {
  url: string;
  ext: string;
  bytes: number;
  /** Inside a model card: opens by itself when the card does. */
  conTarjeta?: boolean;
  /** Given: the first view drawn is kept as the model's card picture. */
  ruta?: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [medidas, setMedidas] = useState<string | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  const ancla = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const tarjeta = conTarjeta ? ancla.current?.closest('details') : null;
    if (!tarjeta) return;
    const alAbrir = () => {
      if (tarjeta.open) setAbierto(true);
    };
    alAbrir();
    tarjeta.addEventListener('toggle', alAbrir);
    return () => tarjeta.removeEventListener('toggle', alAbrir);
  }, [conTarjeta]);

  useEffect(() => {
    const contenedor = caja.current;
    if (!abierto || !contenedor) return;
    let cancelado = false;
    let limpiar = () => {};
    setAviso('Cargando…');
    setMedidas(null);

    (async () => {
      const THREE = await import('three');
      const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
      const respuesta = await fetch(url);
      if (!respuesta.ok) throw new Error(`no se pudo leer el archivo (${respuesta.status})`);

      let objeto: import('three').Object3D;
      const material = new THREE.MeshStandardMaterial({ color: 0x9dbaff, metalness: 0.1, roughness: 0.6 });
      if (ext === '.obj') {
        const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
        objeto = new OBJLoader().parse(await respuesta.text());
        objeto.traverse((o) => {
          if (o instanceof THREE.Mesh) o.material = material;
        });
      } else {
        const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
        const geometria = new STLLoader().parse(await respuesta.arrayBuffer());
        geometria.computeVertexNormals();
        objeto = new THREE.Mesh(geometria, material);
        // Printing files are Z-up; three.js is Y-up.
        objeto.rotation.x = -Math.PI / 2;
      }
      if (cancelado) return;

      // Size as the file has it (X × Y × Z), before turning it upright.
      const original = new THREE.Box3().setFromObject(objeto.clone().rotateX(ext === '.obj' ? 0 : Math.PI / 2));
      const tam = original.getSize(new THREE.Vector3());
      setMedidas(`${tam.x.toFixed(1)} × ${tam.y.toFixed(1)} × ${tam.z.toFixed(1)}`);

      const marco = new THREE.Box3().setFromObject(objeto);
      objeto.position.sub(marco.getCenter(new THREE.Vector3()));
      const radio = marco.getSize(new THREE.Vector3()).length() / 2 || 1;

      const ancho = contenedor.clientWidth;
      const alto = Math.min(360, Math.max(240, ancho * 0.75));
      const escena = new THREE.Scene();
      escena.background = new THREE.Color(0x0e1216);
      escena.add(objeto);
      escena.add(new THREE.HemisphereLight(0xffffff, 0x334455, 1.2));
      const camara = new THREE.PerspectiveCamera(40, ancho / alto, radio / 100, radio * 50);
      const luz = new THREE.DirectionalLight(0xffffff, 1.6);
      luz.position.set(1, 1, 2);
      camara.add(luz);
      escena.add(camara);
      camara.position.set(radio * 1.6, radio * 1.1, radio * 2.2);

      const render = new THREE.WebGLRenderer({ antialias: true });
      render.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      render.setSize(ancho, alto);
      contenedor.appendChild(render.domElement);

      const controles = new OrbitControls(camara, render.domElement);
      controles.enableDamping = true;
      controles.autoRotate = true;
      controles.autoRotateSpeed = 1.5;
      controles.addEventListener('start', () => (controles.autoRotate = false));
      let cuadros = 0;
      render.setAnimationLoop(() => {
        controles.update();
        render.render(escena, camara);
        if (ruta && ++cuadros === 4) guardarFoto(render.domElement, ruta);
      });

      const observador = new ResizeObserver(() => {
        const w = contenedor.clientWidth;
        if (!w) return;
        camara.aspect = w / alto;
        camara.updateProjectionMatrix();
        render.setSize(w, alto);
      });
      observador.observe(contenedor);
      setAviso(null);

      limpiar = () => {
        observador.disconnect();
        render.setAnimationLoop(null);
        controles.dispose();
        objeto.traverse((o) => {
          if (o instanceof THREE.Mesh) o.geometry.dispose();
        });
        material.dispose();
        render.dispose();
        render.domElement.remove();
      };
    })().catch((e: unknown) => {
      if (!cancelado) setAviso(`No se pudo mostrar: ${e instanceof Error ? e.message : String(e)}`);
    });

    return () => {
      cancelado = true;
      limpiar();
    };
  }, [abierto, url, ext, ruta]);

  if (!abierto) {
    return (
      <span ref={ancla}>
        <button type="button" className="mini" onClick={() => setAbierto(true)}>
          Ver en 3D{bytes > 20 * 1024 * 1024 ? ` (${(bytes / 1024 / 1024).toFixed(0)} MB)` : ''}
        </button>
      </span>
    );
  }
  return (
    <div className="visor-3d">
      <div ref={caja} className="visor-3d-lienzo" />
      <div className="row small" style={{ margin: 0 }}>
        {aviso ? <span className="muted">{aviso}</span> : null}
        {medidas ? <span className="muted">{medidas} (unidades del archivo, casi siempre mm) · arrastra para girar</span> : null}
        <button type="button" className="mini" onClick={() => setAbierto(false)} style={{ marginLeft: 'auto' }}>
          Cerrar
        </button>
      </div>
    </div>
  );
}
