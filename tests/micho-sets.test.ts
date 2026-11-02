import { beforeEach, describe, expect, it } from 'vitest';
import { agregarLinea, costeoDe, crearInsumo, todosLosCosteos } from '@/lib/micho/costos';
import { piezasDe, ponerPieza, quitarPieza } from '@/lib/micho/sets';
import {
  disponiblesSet,
  fijarMaterial,
  listarStockMateriales,
  moverProducto,
  movimientos,
  stockPorProducto,
  venderSet
} from '@/lib/micho/stock';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

function gatos() {
  const marmolina = crearInsumo({ nombre: 'Marmolina', unidad: 'kg', precio: 2 });
  const pla = crearInsumo({ nombre: 'PLA', unidad: 'g', precio: 0.3 });
  const caja = crearInsumo({ nombre: 'Caja', tipo: 'Empaque', unidad: 'caja', precio: 15 });
  agregarLinea('gato', { insumoId: pla.id, cantidad: 200 });
  agregarLinea('gato', { insumoId: marmolina.id, cantidad: 0.5 });
  agregarLinea('gato-f', { insumoId: pla.id, cantidad: 150 });
  return { caja, pla };
}

describe('costo de un set', () => {
  it('suma el costo de cada pieza por cuántas lleva, más lo propio del set', () => {
    const { caja } = gatos();
    ponerPieza('pareja', { slug: 'gato' });
    ponerPieza('pareja', { slug: 'gato-f' });
    // Only pieces: still a costing.
    expect(costeoDe('pareja')?.total).toBeCloseTo(61 + 45);

    agregarLinea('pareja', { insumoId: caja.id, cantidad: 1 });
    const c = costeoDe('pareja')!;
    expect(c.total).toBeCloseTo(61 + 45 + 15);
    expect(c.piezas.map((p) => [p.slug, p.subtotal])).toEqual([
      ['gato', expect.closeTo(61)],
      ['gato-f', expect.closeTo(45)]
    ]);
    expect(c.completo).toBe(true);
    expect(todosLosCosteos().get('pareja')?.total).toBeCloseTo(121);

    ponerPieza('pareja', { slug: 'gato', cantidad: 2 });
    expect(costeoDe('pareja')!.total).toBeCloseTo(122 + 45 + 15);
  });

  it('una pieza sin costeo o incompleta deja el set incompleto', () => {
    gatos();
    ponerPieza('pareja', { slug: 'gato' });
    ponerPieza('pareja', { slug: 'sin-costeo' });
    const c = costeoDe('pareja')!;
    expect(c.total).toBeCloseTo(61);
    expect(c.completo).toBe(false);
    expect(c.piezas[1]).toMatchObject({ slug: 'sin-costeo', costeo: null, subtotal: null });
  });

  it('un set puede ser pieza de otro, pero nunca de sí mismo', () => {
    gatos();
    ponerPieza('pareja', { slug: 'gato' });
    ponerPieza('trio', { slug: 'pareja' });
    ponerPieza('trio', { slug: 'gato-f' });
    expect(costeoDe('trio')!.total).toBeCloseTo(61 + 45);
    expect(() => ponerPieza('pareja', { slug: 'pareja' })).toThrow(/sí mismo/);
    expect(() => ponerPieza('gato', { slug: 'trio' })).toThrow(/sí mismo/);
    expect(piezasDe('gato')).toEqual([]);
  });

  it('quitar la última pieza deja al producto sin costeo', () => {
    gatos();
    ponerPieza('pareja', { slug: 'gato', variante: ' negro ' });
    expect(piezasDe('pareja')).toEqual([{ slug: 'gato', cantidad: 1, variante: 'negro' }]);
    quitarPieza('pareja', 'gato');
    expect(costeoDe('pareja')).toBeNull();
  });
});

describe('stock de un set', () => {
  it('se arman tantos como alcance la pieza que menos hay, contando su variante fija', () => {
    ponerPieza('pareja', { slug: 'gato', variante: 'negro' });
    ponerPieza('pareja', { slug: 'gato-f', cantidad: 2 });
    moverProducto('gato', 'negro', 3, 'fabricación');
    moverProducto('gato', 'blanco', 5, 'fabricación');
    moverProducto('gato-f', 'blanco', 3, 'fabricación');
    moverProducto('gato-f', '', 2, 'fabricación');
    const d = disponiblesSet(piezasDe('pareja'))!;
    expect(d.porPieza).toEqual([
      { slug: 'gato', hay: 3, alcanzan: 3 },
      { slug: 'gato-f', hay: 5, alcanzan: 2 }
    ]);
    expect(d.total).toBe(2);
    expect(disponiblesSet(piezasDe('gato'))).toBeNull();
  });

  it('vender un set descuenta cada pieza de su variante y avisa lo que quedó en negativo', () => {
    ponerPieza('pareja', { slug: 'gato', variante: 'negro' });
    ponerPieza('pareja', { slug: 'gato-f' });
    moverProducto('gato', 'negro', 1, 'fabricación');
    moverProducto('gato-f', 'blanco', 2, 'fabricación');

    const negativos = venderSet('pareja', 'Pareja de gatos', 1, new Map([['gato-f', 'blanco']]), 'ML');
    expect(negativos).toEqual([]);
    const stock = stockPorProducto();
    expect(stock.get('gato')?.variantes).toEqual([{ slug: 'gato', variante: 'negro', cantidad: 0 }]);
    expect(stock.get('gato-f')?.variantes).toEqual([{ slug: 'gato-f', variante: 'blanco', cantidad: 1 }]);
    expect(movimientos({ slug: 'gato-f' })[0]).toMatchObject({ motivo: 'venta', delta: -1, nota: 'set: Pareja de gatos · ML' });
    // The set itself has no stock of its own.
    expect(stock.has('pareja')).toBe(false);

    const otra = venderSet('pareja', 'Pareja de gatos', 1, new Map([['gato-f', 'blanco']]));
    expect(otra.map((s) => [s.slug, s.variante, s.cantidad])).toEqual([['gato', 'negro', -1]]);
  });

  it('vender un set descuenta también lo suyo que lleva stock, como la caja, y no las horas de máquina', () => {
    const { caja } = gatos();
    const horas = crearInsumo({ nombre: 'Bambu A1', tipo: 'Máquina', unidad: 'h', precio: 4 });
    ponerPieza('pareja', { slug: 'gato' });
    agregarLinea('pareja', { insumoId: caja.id, cantidad: 1 });
    agregarLinea('pareja', { insumoId: horas.id, cantidad: 0.2 });
    fijarMaterial(caja.id, null, 90, null);

    venderSet('pareja', 'Pareja de gatos', 2, new Map());
    expect(listarStockMateriales().map((s) => [s.insumo, s.cantidad])).toEqual([['Caja', 88]]);
    expect(movimientos({ slug: 'pareja' })[0]).toMatchObject({ insumo: 'Caja', motivo: 'venta', delta: -2, nota: '2 pz' });
  });

  it('no vende un producto que no se forma de otros', () => {
    expect(() => venderSet('gato', 'Gato', 1, new Map())).toThrow(/no se forma/);
  });
});
