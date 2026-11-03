import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configPath, resetConfigCache } from '@/lib/hartask/config';
import { actualizarInsumo, agregarLinea, costeoDe, crearInsumo, listarInsumos } from '@/lib/micho/costos';
import {
  apiladas,
  cajaSugerida,
  cajasQueQuedan,
  fijarHolguraCaja,
  formatoMedidas,
  guardarMedidasEscritas,
  holguraCaja,
  leerMedidas,
  listarCajas,
  medidasDeModelo,
  medidasDelProducto,
  medidasEscritas,
  medidasObj,
  medidasStl,
  pesoPaquete,
  usarCaja
} from '@/lib/micho/medidas';
import { guardarPaquete, paqueteDe } from '@/lib/micho/precios';
import { ponerPieza } from '@/lib/micho/sets';
import { fijarMaterial } from '@/lib/micho/stock';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

/** A binary STL of one triangle per corner pair, spanning the given box in mm. */
function stlBinario(x: number, y: number, z: number): Buffer {
  const tris = [
    [
      [0, 0, 0],
      [x, 0, 0],
      [0, y, z]
    ],
    [
      [x, y, z],
      [0, y, 0],
      [x, 0, z]
    ]
  ];
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => {
    t.forEach((v, j) => v.forEach((n, k) => buf.writeFloatLE(n, 84 + i * 50 + 12 + j * 12 + k * 4)));
  });
  return buf;
}

describe('medidas escritas', () => {
  it('lee tres números con x, × o *, en cm salvo que digan mm', () => {
    expect(leerMedidas('Caja 30×30×15 cm')).toEqual([30, 30, 15]);
    expect(leerMedidas('Caja 22 x 16.5 x 5.5')).toEqual([22, 16.5, 5.5]);
    expect(leerMedidas('Huacal 12x12x7cm')).toEqual([12, 12, 7]);
    expect(leerMedidas('base 150*100*50 mm')).toEqual([15, 10, 5]);
    expect(leerMedidas('pieza 8,5×4×2')).toEqual([8.5, 4, 2]);
    expect(leerMedidas('Figura Romana 22.8 cm')).toBeNull();
    expect(leerMedidas(null)).toBeNull();
  });

  it('las escribe con un decimal a lo más', () => {
    expect(formatoMedidas([8, 7.99, 12.04])).toBe('8 × 8 × 12 cm');
  });

  it('guarda las del producto y las quita al quedar vacías', () => {
    guardarMedidasEscritas('mario', ' 8×8×12 cm ');
    expect(medidasEscritas('mario')).toBe('8×8×12 cm');
    guardarMedidasEscritas('mario', '  ');
    expect(medidasEscritas('mario')).toBeNull();
  });
});

describe('medidas de un modelo', () => {
  it('saca el tamaño de un STL binario y de uno de texto, en cm', () => {
    expect(medidasStl(stlBinario(80, 79.98, 100))).toEqual([8, 7.998, 10].map((n) => expect.closeTo(n, 4)));
    const ascii = [
      'solid prueba',
      'facet normal 0 0 1',
      'outer loop',
      'vertex -10 0 0',
      'vertex 30 5 0',
      'vertex 0 -5 20',
      'endloop',
      'endfacet',
      'endsolid prueba'
    ].join('\n');
    expect(medidasStl(Buffer.from(ascii))).toEqual([4, 1, 2]);
  });

  it('saca el tamaño de un OBJ', () => {
    expect(medidasObj('# obj\nv 0 0 0\nv 50 20 10\nvn 0 0 1\nf 1 2 1\n')).toEqual([5, 2, 1]);
  });

  it('un archivo vacío o raro no tiene medidas', () => {
    expect(medidasStl(Buffer.alloc(10))).toBeNull();
    expect(medidasObj('nada')).toBeNull();
  });
});

describe('medidas del producto', () => {
  const base = { nombre: 'Base', medidas: [8, 8, 4] as [number, number, number] };
  const tubo = { nombre: 'Tubo', medidas: [8, 8, 9.9] as [number, number, number] };

  it('las piezas van acostadas una sobre otra: lo largo y ancho de la mayor, lo alto de todas', () => {
    // Base 8×8×4 and tube 9.9×8×8, each lying on its thinnest side: 9.9 × 8, and 4 + 8 high.
    expect(apiladas([base.medidas, tubo.medidas])).toEqual([12, 9.9, 8]);
  });

  it('mandan las escritas, luego las del nombre, luego el modelo y al final las piezas', () => {
    const piezas = [base, tubo];
    expect(medidasDelProducto({ escritas: '8×8×12', nombre: 'Tubo 1x1x1', piezas })).toEqual({
      medidas: [8, 8, 12],
      origen: 'escritas'
    });
    expect(medidasDelProducto({ escritas: 'grande', nombre: 'Huacal 12x12x7 cm', piezas })?.origen).toBe('nombre');
    expect(medidasDelProducto({ escritas: null, nombre: 'Base', piezas: [base] })).toEqual({
      medidas: [8, 8, 4],
      origen: 'modelo'
    });
    expect(medidasDelProducto({ escritas: null, nombre: 'Tubería', piezas })?.origen).toBe('piezas');
    expect(medidasDelProducto({ escritas: null, nombre: 'Tubería', piezas: [] })).toBeNull();
  });
});

describe('cajas', () => {
  function caja(nombre: string, stock: number | null) {
    const i = crearInsumo({ nombre, tipo: 'Empaque', unidad: 'caja' });
    if (stock !== null) fijarMaterial(i.id, null, stock, null);
    return i;
  }

  it('solo cuentan los empaques con medidas en el nombre o las notas', () => {
    caja('Caja 30×30×15 cm', 90);
    crearInsumo({ nombre: 'Cinta canela', tipo: 'Empaque', unidad: 'rollo' });
    crearInsumo({ nombre: 'Caja kraft', tipo: 'Empaque', unidad: 'caja', notas: 'mide 20x20x15' });
    crearInsumo({ nombre: 'MDF 3 mm 30x30x0.3', tipo: 'Material', unidad: 'hoja' });
    expect(listarCajas().map((c) => [c.nombre, c.medidas, c.stock])).toEqual([
      ['Caja 30×30×15 cm', [30, 30, 15], 90],
      ['Caja kraft', [20, 20, 15], null]
    ]);
  });

  it('el producto cabe girado como sea, con la holgura de cada lado, y va primero la más justa', () => {
    caja('Caja 30×30×15 cm', 90);
    caja('Caja 30×15×15 cm', 90);
    caja('Caja 15×10×5 cm', 50);
    caja('Caja 22×16.5×5.5 cm', 50);
    const cajas = listarCajas();
    // 8×12×8 acostado entra en 30×15×15 (necesita 14×10×10); no en 15×10×5.
    expect(cajasQueQuedan([8, 12, 8], cajas, 1).map((c) => c.nombre)).toEqual([
      'Caja 30×15×15 cm',
      'Caja 30×30×15 cm'
    ]);
    // Justo a la medida también cabe.
    expect(cajasQueQuedan([13, 8, 3], cajas, 1).map((c) => c.nombre)[0]).toBe('Caja 15×10×5 cm');
    expect(cajasQueQuedan([40, 10, 10], cajas, 1)).toEqual([]);
  });

  it('sugiere la más justa que tenga stock', () => {
    caja('Caja 20×20×15 cm', 0);
    caja('Caja 26×25×15 cm', 40);
    const quedan = cajasQueQuedan([15, 15, 10], listarCajas(), 1);
    expect(quedan.map((c) => c.nombre)).toEqual(['Caja 20×20×15 cm', 'Caja 26×25×15 cm']);
    expect(cajaSugerida(quedan)?.nombre).toBe('Caja 26×25×15 cm');
    expect(cajaSugerida(quedan.slice(0, 1))?.nombre).toBe('Caja 20×20×15 cm');
    expect(cajaSugerida([])).toBeNull();
  });

  it('la holgura es de 1 cm por lado hasta que se cambia', () => {
    expect(holguraCaja()).toBe(1);
    fijarHolguraCaja(0.5);
    expect(holguraCaja()).toBe(0.5);
  });

  it('usar una caja la pone en lo que lleva en lugar de otra, deja la cinta y pone sus medidas al paquete', () => {
    const grande = caja('Caja 30×30×15 cm', 90);
    const chica = caja('Caja 15×10×5 cm', 50);
    const cinta = crearInsumo({ nombre: 'Cinta canela', tipo: 'Empaque', unidad: 'cm' });
    agregarLinea('mario', { insumoId: grande.id, cantidad: 1 });
    agregarLinea('mario', { insumoId: cinta.id, cantidad: 60 });
    guardarPaquete('mario', { peso_g: 250, medidas: null });

    expect(usarCaja('mario', chica.id)).toBe(true);
    expect(costeoDe('mario')?.lineas.map((l) => [l.insumo, l.cantidad])).toEqual([
      ['Cinta canela', 60],
      ['Caja 15×10×5 cm', 1]
    ]);
    expect(paqueteDe('mario')).toEqual({ peso_g: 250, medidas: '15 × 10 × 5 cm', peso_producto_g: null });

    // Twice is the same as once.
    usarCaja('mario', chica.id);
    expect(costeoDe('mario')?.lineas).toHaveLength(2);
    expect(usarCaja('mario', cinta.id)).toBe(false);
  });
});

describe('peso del paquete', () => {
  function caja(nombre: string, pesoG?: number) {
    return crearInsumo({ nombre, tipo: 'Empaque', unidad: 'caja', pesoG });
  }

  it('suma el producto y su caja; la cinta sin peso no cuenta y lo pesado ya empacado manda', () => {
    const c = caja('Caja 30×15×15 cm');
    const cinta = crearInsumo({ nombre: 'Cinta canela', tipo: 'Empaque', unidad: 'cm' });
    agregarLinea('gato', { insumoId: c.id, cantidad: 1 });
    agregarLinea('gato', { insumoId: cinta.id, cantidad: 60 });
    expect(pesoPaquete('gato')).toMatchObject({ total: null, suma: null, faltan: ['el producto', 'Caja 30×15×15 cm'] });

    guardarPaquete('gato', { peso_producto_g: 612 });
    actualizarInsumo(c.id, { nombre: c.nombre, tipo: 'Empaque', unidad: 'caja', pesoG: 180 });
    expect(pesoPaquete('gato')).toMatchObject({
      total: 792,
      origen: 'suma',
      producto: 612,
      empaque: [{ nombre: 'Caja 30×15×15 cm', cantidad: 1, peso_g: 180 }],
      faltan: []
    });
    // Saving the box without the field keeps its weight.
    actualizarInsumo(c.id, { nombre: c.nombre, tipo: 'Empaque', unidad: 'caja', precio: 18 });
    expect(listarInsumos().find((i) => i.id === c.id)?.peso_g).toBe(180);

    guardarPaquete('gato', { peso_g: 800 });
    expect(pesoPaquete('gato')).toMatchObject({ total: 800, origen: 'pesado', suma: 792 });
  });

  it('un set sin peso propio pesa sus piezas: sin su caja si el set lleva la suya, con ella si no', () => {
    const chica = caja('Caja 30×15×15 cm', 180);
    const grande = caja('Caja 26×25×15 cm', 200);
    agregarLinea('gato', { insumoId: chica.id, cantidad: 1 });
    agregarLinea('gato-f', { insumoId: chica.id, cantidad: 1 });
    guardarPaquete('gato', { peso_producto_g: 612 });
    ponerPieza('pareja', { slug: 'gato' });
    ponerPieza('pareja', { slug: 'gato-f' });
    expect(pesoPaquete('pareja')).toMatchObject({ total: null, dePiezas: true, faltan: ['gato-f'] });

    guardarPaquete('gato-f', { peso_producto_g: 378 });
    expect(pesoPaquete('pareja')).toMatchObject({ total: 612 + 180 + 378 + 180, empaque: [] });

    agregarLinea('pareja', { insumoId: grande.id, cantidad: 1 });
    expect(pesoPaquete('pareja')).toMatchObject({ total: 612 + 378 + 200, producto: 990, faltan: [] });

    guardarPaquete('pareja', { peso_producto_g: 1000 });
    expect(pesoPaquete('pareja')).toMatchObject({ total: 1200, dePiezas: false });
  });
});

describe('medidas de un modelo en la carpeta del producto', () => {
  let raiz: string;
  const ruta = '2 Por validar/Oficina/Tuberia/Modelos/tubo.stl';

  beforeAll(() => {
    raiz = mkdtempSync(join(tmpdir(), 'micho-'));
    mkdirSync(join(raiz, '2 Por validar', 'Oficina', 'Tuberia', 'Modelos'), { recursive: true });
    writeFileSync(configPath(), JSON.stringify({ projectRoot: raiz }), 'utf8');
    resetConfigCache();
  });

  afterAll(() => {
    rmSync(configPath(), { force: true });
    resetConfigCache();
    rmSync(raiz, { recursive: true, force: true });
  });

  it('lee el archivo una vez y lo vuelve a leer cuando cambia', () => {
    const abs = join(raiz, ...ruta.split('/'));
    writeFileSync(abs, stlBinario(80, 80, 100));
    utimesSync(abs, new Date(2026, 0, 1), new Date(2026, 0, 1));
    expect(medidasDeModelo({ ruta, ext: '.stl' })).toEqual([8, 8, 10]);

    // Same size and date: the remembered answer, even if the bytes changed.
    const otro = stlBinario(10, 10, 10);
    writeFileSync(abs, otro);
    utimesSync(abs, new Date(2026, 0, 1), new Date(2026, 0, 1));
    expect(medidasDeModelo({ ruta, ext: '.stl' })).toEqual([8, 8, 10]);

    utimesSync(abs, new Date(2026, 0, 2), new Date(2026, 0, 2));
    expect(medidasDeModelo({ ruta, ext: '.stl' })).toEqual([1, 1, 1]);
  });

  it('fuera de las carpetas de producto o sin ser STL/OBJ no lee nada', () => {
    expect(medidasDeModelo({ ruta: 'hartask/data/hartask.sqlite', ext: '.stl' })).toBeNull();
    expect(medidasDeModelo({ ruta, ext: '.3mf' })).toBeNull();
    expect(medidasDeModelo({ ruta: '2 Por validar/Oficina/Tuberia/Modelos/no-existe.stl', ext: '.stl' })).toBeNull();
  });
});
