import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configPath, resetConfigCache } from '@/lib/hartask/config';
import { type Archivo, carpetaSugerida, crearProducto, listarProductos, nombreCarpeta } from '@/lib/micho/catalogo';
import { agrupar, marcarArchivo, marcasDe } from '@/lib/micho/modelos';
import {
  borrarCanal,
  crearCanal,
  enviosDe,
  envioDe,
  fijarEnvio,
  guardarPaquete,
  paqueteDe
} from '@/lib/micho/precios';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

const PRODUCTOS = [
  '# Catálogo',
  '',
  '## 1 Listos',
  '',
  '| Producto | Estado | Téc. | Carpeta | Canales | Notas |',
  '|---|---|---|---|---|---|',
  '| Huacal | Fotos | Láser | `1 Listos/Laser/Huacal` | ML | |',
  '',
  '## 2 Por validar',
  '',
  '| Producto | Téc. | Carpeta | Qué falta |',
  '|---|---|---|---|',
  '',
  '## 3 Prototipos',
  '',
  '| Producto | Téc. | Carpeta |',
  '|---|---|---|',
  '| Imanes de cactus | 3D | `3 Prototipos/3D/Imanes de cactus` |',
  '',
  '## 4 Ideas',
  'Ver IDEAS.md.',
  ''
].join('\r\n');

describe('producto nuevo', () => {
  let raiz: string;

  beforeAll(() => {
    raiz = mkdtempSync(join(tmpdir(), 'micho-'));
    mkdirSync(join(raiz, '_docs'));
    mkdirSync(join(raiz, '3 Prototipos', '3D'), { recursive: true });
    writeFileSync(configPath(), JSON.stringify({ projectRoot: raiz }), 'utf8');
    resetConfigCache();
  });

  afterAll(() => {
    rmSync(configPath(), { force: true });
    resetConfigCache();
    rmSync(raiz, { recursive: true, force: true });
  });

  beforeEach(() => writeFileSync(join(raiz, '_docs', 'PRODUCTOS.md'), PRODUCTOS, 'utf8'));

  it('agrega la fila al final de la tabla de su estado, con sus columnas, y crea la carpeta con Fotos', () => {
    const { producto, notasSinLugar } = crearProducto({
      nombre: 'Lámpara | Luna',
      estado: 'Listo',
      tecnica: 'Lámparas, 3D',
      notas: 'Lleva\nfoco LED'
    });
    expect(producto.carpeta).toBe('1 Listos/Lamparas/Lampara Luna');
    expect(producto.slug).toBe('lamparas-lampara-luna');
    expect(notasSinLugar).toBe(false);
    expect(existsSync(join(raiz, '1 Listos', 'Lamparas', 'Lampara Luna', 'Fotos'))).toBe(true);

    const md = readFileSync(join(raiz, '_docs', 'PRODUCTOS.md'), 'utf8');
    expect(md).toContain(
      '| Huacal | Fotos | Láser | `1 Listos/Laser/Huacal` | ML | |\r\n| Lámpara / Luna | Listo | Lámparas, 3D | `1 Listos/Lamparas/Lampara Luna` |  | Lleva foco LED |\r\n\r\n## 2 Por validar'
    );
    // The file keeps its CRLF line endings: no bare LF slipped in.
    expect(md.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('en una tabla sin columna de notas avisa que no cupieron', () => {
    const { producto, notasSinLugar } = crearProducto({
      nombre: 'Posavasos',
      estado: 'Prototipo',
      tecnica: 'Láser',
      notas: 'probar MDF 3 mm'
    });
    expect(producto.estado).toBe('Prototipo');
    expect(producto.carpeta).toBe('3 Prototipos/Laser/Posavasos');
    expect(notasSinLugar).toBe(true);
    expect(listarProductos().map((p) => p.nombre)).toEqual(['Huacal', 'Imanes de cactus', 'Posavasos']);
  });

  it('respeta la carpeta de categoría elegida y una tabla vacía', () => {
    const { producto } = crearProducto({ nombre: 'Gato', estado: 'Por validar', tecnica: 'Figuras decorativas', categoria: '3D' });
    expect(producto.carpeta).toBe('2 Por validar/3D/Gato');
    expect(readFileSync(join(raiz, '_docs', 'PRODUCTOS.md'), 'utf8')).toContain(
      '|---|---|---|---|\r\n| Gato | Figuras decorativas | `2 Por validar/3D/Gato` |  |\r\n'
    );
  });

  it('no repite nombre ni carpeta, y sin escribir nada', () => {
    mkdirSync(join(raiz, '3 Prototipos', '3D', 'Imanes de cactus'), { recursive: true });
    expect(() => crearProducto({ nombre: 'imanes de cactus', estado: 'Listo', tecnica: '3D' })).toThrow(/Ya hay un producto/);
    expect(() => crearProducto({ nombre: 'Imanes de cactus', estado: 'Prototipo', tecnica: '3D' })).toThrow(/Ya existe la carpeta/);
    expect(() => crearProducto({ nombre: '???', estado: 'Prototipo', tecnica: '3D' })).toThrow(/no sirve/);
    expect(() => crearProducto({ nombre: 'Algo', estado: 'Prototipo', tecnica: '' })).toThrow(/técnica/);
    expect(readFileSync(join(raiz, '_docs', 'PRODUCTOS.md'), 'utf8')).toBe(PRODUCTOS);
  });

  it('sugiere la carpeta por la técnica principal y limpia el nombre de carpeta', () => {
    expect(carpetaSugerida('Fibra')).toBe('Laser Fibra');
    expect(carpetaSugerida('Figuras decorativas, Rellenables')).toBe('Decoracion');
    expect(carpetaSugerida('3D multicolor')).toBe('3D');
    expect(carpetaSugerida('Electrónica, 3D')).toBe('Electronica');
    expect(carpetaSugerida('Rellenables, Láser')).toBe('3D');
    expect(nombreCarpeta('Diseños: **sol/luna**?')).toBe('Disenos sol luna');
  });
});

describe('archivos del producto', () => {
  const archivo = (subcarpeta: string, nombre: string, ext: string): Archivo => ({
    ruta: `1 Listos/X/${subcarpeta ? `${subcarpeta}/` : ''}${nombre}`,
    nombre,
    ext,
    bytes: 1,
    subcarpeta
  });

  it('marca qué es cada archivo y lo borra al quedar vacío', () => {
    marcarArchivo('gato', 'Modelos/Gato.stl', { rol: 'Se fabrica', nota: ' hueco con tapón ' });
    marcarArchivo('gato', 'Modelos/Viejo.stl', { rol: 'Inventado', nota: null });
    expect(marcasDe('gato').get('Modelos/Gato.stl')).toEqual({
      rol: 'Se fabrica',
      nota: 'hueco con tapón',
      pieza: null,
      cantidad: null,
      material: null,
      color: null
    });
    expect(marcasDe('gato').has('Modelos/Viejo.stl')).toBe(false);
    marcarArchivo('gato', 'Modelos/Gato.stl', { rol: null, nota: '' });
    expect(marcasDe('gato').size).toBe(0);
  });

  it('agrupa por tipo y pone primero lo que se fabrica', () => {
    marcarArchivo('gato', 'Modelos/Gato.stl', { rol: 'Se fabrica', nota: null });
    marcarArchivo('gato', 'Modelos/Alta.stl', { rol: 'Original', nota: null });
    const grupos = agrupar(
      [
        archivo('', 'corte.lbrn2', '.lbrn2'),
        archivo('Modelos', 'Alta.stl', '.stl'),
        archivo('Modelos', 'Gato.stl', '.stl'),
        archivo('Modelos', 'Borrador.3mf', '.3mf'),
        archivo('', 'logo.svg', '.svg')
      ],
      marcasDe('gato')
    );
    expect(grupos.map(([g, l]) => [g, l.map((a) => a.clave)])).toEqual([
      ['Modelos 3D', ['Modelos/Gato.stl', 'Modelos/Alta.stl', 'Modelos/Borrador.3mf']],
      ['Para la máquina', ['corte.lbrn2']],
      ['Vectores', ['logo.svg']]
    ]);
  });

  it('pone hasta arriba el 3mf listo para producción, aunque otro también se fabrique', () => {
    marcarArchivo('gato', 'Modelos/Gato.stl', { rol: 'Se fabrica', nota: null });
    marcarArchivo('gato', 'Produccion/Gato final.3mf', { rol: 'Se fabrica', nota: null });
    const [[, modelos]] = agrupar(
      [
        archivo('Modelos', 'Gato.stl', '.stl'),
        archivo('Produccion', 'Gato final.3mf', '.3mf'),
        archivo('Modelos', 'Borrador.3mf', '.3mf')
      ],
      marcasDe('gato')
    );
    expect(modelos.map((a) => [a.clave, a.produccion])).toEqual([
      ['Produccion/Gato final.3mf', true],
      ['Modelos/Gato.stl', false],
      ['Modelos/Borrador.3mf', false]
    ]);
  });
});

describe('envío y paquete por producto', () => {
  it('el envío del producto manda sobre el del canal; vacío regresa al del canal', () => {
    const ml = crearCanal({ nombre: 'ML', envio: 67.6 });
    expect(envioDe(ml, enviosDe('gato'))).toBe(67.6);
    fijarEnvio('gato', ml.id, 95);
    expect(envioDe(ml, enviosDe('gato'))).toBe(95);
    fijarEnvio('gato', ml.id, null);
    expect(enviosDe('gato').size).toBe(0);

    fijarEnvio('gato', ml.id, 95);
    borrarCanal(ml.id);
    expect(enviosDe('gato').size).toBe(0);
  });

  it('guarda el paquete, cambia solo lo que se manda y lo quita al quedar vacío', () => {
    const vacio = { peso_g: null, medidas: null, peso_producto_g: null };
    expect(paqueteDe('gato')).toEqual(vacio);
    guardarPaquete('gato', { peso_g: 1450, medidas: ' 25×20×20 cm ' });
    expect(paqueteDe('gato')).toEqual({ peso_g: 1450, medidas: '25×20×20 cm', peso_producto_g: null });
    guardarPaquete('gato', { peso_producto_g: 612 });
    expect(paqueteDe('gato')).toEqual({ peso_g: 1450, medidas: '25×20×20 cm', peso_producto_g: 612 });
    guardarPaquete('gato', { peso_g: null, medidas: '  ' });
    expect(paqueteDe('gato')).toEqual({ ...vacio, peso_producto_g: 612 });
    guardarPaquete('gato', { peso_producto_g: null });
    expect(paqueteDe('gato')).toEqual(vacio);
  });
});
