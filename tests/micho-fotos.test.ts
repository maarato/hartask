import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configPath, resetConfigCache } from '@/lib/hartask/config';
import { listarProductos } from '@/lib/micho/catalogo';

const PRODUCTOS = [
  '# Catálogo',
  '',
  '## 1 Listos',
  '',
  '| Producto | Estado | Téc. | Carpeta | Canales | Notas |',
  '|---|---|---|---|---|---|',
  '| Busto | Fotos | 3D | `1 Listos/3D/Busto` | | |',
  '| Gato | Fotos | 3D | `1 Listos/3D/Gato` | | |',
  ''
].join('\n');

describe('fotos de un producto', () => {
  let raiz: string;

  beforeAll(() => {
    raiz = mkdtempSync(join(tmpdir(), 'micho-fotos-'));
    mkdirSync(join(raiz, '_docs'));
    writeFileSync(join(raiz, '_docs', 'PRODUCTOS.md'), PRODUCTOS, 'utf8');
    const fotos = (producto: string, nombres: string[]) => {
      const dir = join(raiz, '1 Listos', '3D', producto, 'Fotos');
      mkdirSync(dir, { recursive: true });
      for (const n of nombres) writeFileSync(join(dir, n), '');
    };
    fotos('Busto', ['Busto aparador (escena).jpg', 'Busto espalda.webp', 'Busto frente (portada ML).jpg', 'Busto frente.jpg']);
    fotos('Gato', ['Gato espalda.jpg', 'Gato frente.jpg']);
    writeFileSync(configPath(), JSON.stringify({ projectRoot: raiz }), 'utf8');
    resetConfigCache();
  });

  afterAll(() => {
    rmSync(configPath(), { force: true });
    resetConfigCache();
    rmSync(raiz, { recursive: true, force: true });
  });

  it('pone primero la portada y deja las demás en orden', () => {
    const busto = listarProductos().find((p) => p.nombre === 'Busto')!;
    const nombres = busto.fotos.map((f) => f.split('/').pop());
    expect(busto.foto).toBe('1 Listos/3D/Busto/Fotos/Busto frente (portada ML).jpg');
    expect(nombres).toEqual(['Busto frente (portada ML).jpg', 'Busto aparador (escena).jpg', 'Busto espalda.webp', 'Busto frente.jpg']);
  });

  it('sin portada, la primera en orden alfabético', () => {
    const gato = listarProductos().find((p) => p.nombre === 'Gato')!;
    expect(gato.foto).toBe('1 Listos/3D/Gato/Fotos/Gato espalda.jpg');
  });
});
