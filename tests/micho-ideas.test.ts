import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configPath, resetConfigCache } from '@/lib/hartask/config';
import {
  agregarIdea,
  anotarIdea,
  categoriasDe,
  cerrarIdea,
  editarIdea,
  familiasDe,
  ideaHechaProducto,
  listarIdeas,
  olvidarIndiceImagenes
} from '@/lib/micho/ideas';

const IDEAS = [
  '# Ideas de productos',
  '',
  'Ideas sin validar.',
  'Formato: `- [ ] Idea — técnica — referencia — nota`',
  '',
  '## Referencias (`4 Ideas/Referencias 3D/` y `Referencias Laser/`)',
  '- [ ] Lámparas colgantes — 3D (vase) — `Referencias 3D/Lamparas/Colgantes/` (2 imgs)',
  '- [ ] Llaveros signos — 3D multicolor o fibra — `Referencias 3D/Llaveros signos*.jpg`',
  '- [x] Placas para mascotas — `Referencias 3D/Placas mascotas.jpg`',
  '- [ ] Idea láser — `Referencias Laser/il_794xN...webp`',
  '',
  '## Ideas agregadas el 2026-10-22 (de `Documents/IdeasProductos/`)',
  'Imágenes copiadas con nombre descriptivo.',
  '',
  '**Gaming** (`Referencias 3D/Gaming/`)',
  '- [ ] Dock para Switch — 3D multicolor — `Dock Switch.jpg`',
  '',
  '**Lámparas**',
  '- [ ] **Lámpara portátil con asa** (2026-10-25) — 3D multicolor — domo blanco',
  '',
  '> La carpeta del cactus ya es producto.',
  '',
  '## Ideas agregadas el 2026-11-05',
  '- [ ] **Línea para eventos** (en espera) — 3D (+ láser diodo en MDF) — sin referencia — Una categoría con recompra:',
  '  - **Toppers**: lo genérico ya es de China.',
  '  - **Cortadores**: aquí la 3D gana.',
  '- [ ] Juguetes para gatos — de la lista "Productos Chidos"',
  '',
  '## De la biblioteca',
  '- [ ] Platos para gato',
  '',
  '## Otras',
  '- **StoreCollector** — no es del taller.',
  ''
].join('\n');

describe('ideas', () => {
  let raiz: string;
  const ideasMd = () => join(raiz, '_docs', 'IDEAS.md');
  const leer = () => readFileSync(ideasMd(), 'utf8');
  const todas = () => listarIdeas().flatMap((s) => s.grupos.flatMap((g) => g.ideas));
  const idea = (titulo: string) => todas().find((i) => i.titulo === titulo)!;

  beforeAll(() => {
    raiz = mkdtempSync(join(tmpdir(), 'micho-ideas-'));
    mkdirSync(join(raiz, '_docs'));
    const refs = join(raiz, '4 Ideas', 'Referencias 3D');
    mkdirSync(join(refs, 'Lamparas', 'Colgantes'), { recursive: true });
    mkdirSync(join(refs, 'Gaming'), { recursive: true });
    mkdirSync(join(raiz, '4 Ideas', 'Referencias Laser'), { recursive: true });
    for (const f of [
      'Lamparas/Colgantes/a.jpg',
      'Lamparas/Colgantes/b.PNG',
      'Lamparas/Colgantes/notas.txt',
      'Llaveros signos.jpg',
      'Llaveros signos 2.jpg',
      'Placas mascotas.jpg',
      'Gaming/Dock Switch.jpg',
      'Dock Switch.jpg'
    ]) {
      writeFileSync(join(refs, f), '');
    }
    writeFileSync(join(raiz, '4 Ideas', 'Referencias Laser', 'il_794xN.12345.webp'), '');
    writeFileSync(configPath(), JSON.stringify({ projectRoot: raiz }), 'utf8');
    resetConfigCache();
  });

  afterAll(() => {
    rmSync(configPath(), { force: true });
    resetConfigCache();
    rmSync(raiz, { recursive: true, force: true });
  });

  beforeEach(() => {
    writeFileSync(ideasMd(), IDEAS, 'utf8');
    olvidarIndiceImagenes();
  });

  it('lee secciones, grupos, técnica, fecha y lo que no es idea', () => {
    const secciones = listarIdeas();
    expect(secciones.map((s) => s.titulo)).toEqual([
      'Referencias (4 Ideas/Referencias 3D/ y Referencias Laser/)',
      'Ideas agregadas el 2026-10-22 (de Documents/IdeasProductos/)',
      'Ideas agregadas el 2026-11-05',
      'De la biblioteca',
      'Otras'
    ]);
    expect(secciones.map((s) => s.nombre)).toEqual([
      'Referencias',
      'Ideas agregadas el 2026-10-22',
      'Ideas agregadas el 2026-11-05',
      'De la biblioteca',
      'Otras'
    ]);
    const agregadas = secciones[1];
    expect(agregadas.fecha).toBe('2026-10-22');
    expect(agregadas.grupos.map((g) => [g.titulo, g.nota, g.ideas.length])).toEqual([
      ['Gaming', 'Referencias 3D/Gaming/', 1],
      ['Lámparas', null, 1]
    ]);
    expect(agregadas.notas).toContain('Imágenes copiadas');
    expect(agregadas.notas).toContain('> La carpeta del cactus');
    expect(secciones[4].grupos).toEqual([]);
    expect(secciones[4].notas).toContain('StoreCollector');

    expect(idea('Lámparas colgantes').tecnica).toBe('3D (vase)');
    expect(idea('Placas para mascotas').tecnica).toBeNull();
    expect(idea('Placas para mascotas').cerrada).toBe(true);
    expect(idea('Juguetes para gatos').tecnica).toBeNull();
    expect(idea('Juguetes para gatos').resto).toBe('de la lista "Productos Chidos"');

    const asa = idea('Lámpara portátil con asa');
    expect(asa.fecha).toBe('2026-10-25');
    expect(asa.subtitulo).toBeNull();
    expect(asa.resto).toBe('domo blanco');
    expect(asa.grupo).toBe('Lámparas');
    expect(idea('Dock para Switch').fecha).toBe('2026-10-22');
  });

  it('junta las sublistas debajo de una idea y respeta su subtítulo', () => {
    const eventos = idea('Línea para eventos');
    expect(eventos.subtitulo).toBe('en espera');
    expect(eventos.tecnica).toBe('3D (+ láser diodo en MDF)');
    expect(eventos.resto).toBe('sin referencia — Una categoría con recompra:');
    expect(eventos.detalle).toBe('- **Toppers**: lo genérico ya es de China.\n- **Cortadores**: aquí la 3D gana.');
  });

  it('encuentra las fotos de referencia: carpetas, comodines y la carpeta del grupo primero', () => {
    expect(idea('Lámparas colgantes').imagenes).toEqual([
      '4 Ideas/Referencias 3D/Lamparas/Colgantes/a.jpg',
      '4 Ideas/Referencias 3D/Lamparas/Colgantes/b.PNG'
    ]);
    expect(idea('Llaveros signos').imagenes).toEqual([
      '4 Ideas/Referencias 3D/Llaveros signos 2.jpg',
      '4 Ideas/Referencias 3D/Llaveros signos.jpg'
    ]);
    expect(idea('Dock para Switch').imagenes).toEqual(['4 Ideas/Referencias 3D/Gaming/Dock Switch.jpg']);
    expect(idea('Idea láser').imagenes).toEqual(['4 Ideas/Referencias Laser/il_794xN.12345.webp']);
    expect(idea('Platos para gato').imagenes).toEqual([]);
  });

  it('agrega una idea a la sección de hoy, abriéndola después de la última fechada', () => {
    const id = agregarIdea({ titulo: 'Maceta — hongo', tecnica: '', nota: 'vista en\nPinterest' }, '2026-11-17');
    expect(leer()).toContain(
      [
        '- [ ] Juguetes para gatos — de la lista "Productos Chidos"',
        '',
        '## Ideas agregadas el 2026-11-17',
        '- [ ] Maceta - hongo — por definir — vista en Pinterest',
        '',
        '## De la biblioteca'
      ].join('\n')
    );
    const nueva = todas().find((i) => i.id === id)!;
    expect(nueva.titulo).toBe('Maceta - hongo');
    expect(nueva.tecnica).toBe('por definir');
    expect(nueva.fecha).toBe('2026-11-17');

    agregarIdea({ titulo: 'Segunda', tecnica: 'Láser' }, '2026-11-17');
    expect(leer()).toContain(
      ['- [ ] Maceta - hongo — por definir — vista en Pinterest', '- [ ] Segunda — Láser', '', '## De la biblioteca'].join('\n')
    );
    expect(() => agregarIdea({ titulo: '  ' })).toThrow('Falta la idea');
  });

  it('respeta los fines de línea CRLF al escribir', () => {
    writeFileSync(ideasMd(), IDEAS.replace(/\n/g, '\r\n'), 'utf8');
    agregarIdea({ titulo: 'Con CRLF', tecnica: '3D' }, '2026-11-17');
    const texto = leer();
    expect(texto).toContain('## Ideas agregadas el 2026-11-17\r\n- [ ] Con CRLF — 3D\r\n');
    expect(texto.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('cierra, reabre, anota y marca como producto por id', () => {
    const platos = idea('Platos para gato');
    const cerrada = cerrarIdea(platos.id, true);
    expect(leer()).toContain('- [x] Platos para gato');
    cerrarIdea(cerrada, false);
    expect(leer()).toContain('- [ ] Platos para gato');

    const anotada = anotarIdea(idea('Platos para gato').id, 'el voronoi — se ve bien');
    expect(leer()).toContain('- [ ] Platos para gato — el voronoi - se ve bien');
    expect(() => cerrarIdea(platos.id, true)).toThrow('recarga la página');

    ideaHechaProducto(anotada, '3 Prototipos/Mascotas/Platos para gato');
    expect(leer()).toContain(
      '- [x] Platos para gato — el voronoi - se ve bien — **ya es producto**: `3 Prototipos/Mascotas/Platos para gato`'
    );
  });

  it('cambia nombre y técnica sin tocar la referencia ni las notas', () => {
    // Plain title, technique kept, reference and note kept.
    editarIdea(idea('Dock para Switch').id, { titulo: 'Dock **Mario**', tecnica: '3D multicolor' });
    expect(leer()).toContain('- [ ] Dock Mario — 3D multicolor — `Dock Switch.jpg`');
    expect(idea('Dock Mario').imagenes).toEqual(['4 Ideas/Referencias 3D/Gaming/Dock Switch.jpg']);

    // Bold title keeps its remark; a closed idea stays closed; a technique can be added.
    editarIdea(idea('Línea para eventos').id, { titulo: 'Eventos B2B', tecnica: 'Láser' });
    expect(leer()).toContain('- [ ] **Eventos B2B** (en espera) — Láser — sin referencia — Una categoría con recompra:');
    expect(idea('Eventos B2B').detalle).toContain('**Toppers**');
    editarIdea(idea('Placas para mascotas').id, { titulo: 'Placas', tecnica: 'fibra' });
    expect(leer()).toContain('- [x] Placas — fibra — `Referencias 3D/Placas mascotas.jpg`');

    // A date beside a plain title stays; an empty technique takes the part out.
    writeFileSync(ideasMd(), IDEAS.replace('Juguetes para gatos —', 'Juguetes para gatos (2026-11-01) — 3D —'), 'utf8');
    editarIdea(idea('Juguetes para gatos').id, { titulo: 'Juguetes', tecnica: '' });
    expect(leer()).toContain('- [ ] Juguetes (2026-11-01) — de la lista "Productos Chidos"');
    expect(idea('Juguetes').fecha).toBe('2026-11-01');

    expect(() => editarIdea(idea('Juguetes').id, { titulo: ' ** ' })).toThrow('Falta el nombre');
  });

  it('sugiere categorías de producto desde la técnica y el nombre', () => {
    expect(familiasDe(idea('Llaveros signos'))).toEqual(['3D', 'Fibra']);
    expect(categoriasDe(idea('Lámpara portátil con asa'))).toEqual(['Lámparas', '3D']);
    expect(categoriasDe(idea('Línea para eventos'))).toEqual(['3D', 'Láser']);
    expect(categoriasDe(idea('Platos para gato'))).toEqual(['3D']);
  });
});
