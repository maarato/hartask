import { beforeEach, describe, expect, it } from 'vitest';
import { agregarLinea, costeoDe, crearInsumo } from '@/lib/micho/costos';
import { ponerPieza } from '@/lib/micho/sets';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

/** Two cats, each with its own box, and a bigger box for the pair. */
function gatosConCaja(precioCaja: number | null = 15) {
  const pla = crearInsumo({ nombre: 'PLA', unidad: 'g', precio: 0.3 });
  const caja = crearInsumo({ nombre: 'Caja 30×15×15 cm', tipo: 'Empaque', unidad: 'caja', precio: precioCaja });
  const grande = crearInsumo({ nombre: 'Caja 26×25×15 cm', tipo: 'Empaque', unidad: 'caja', precio: 20 });
  agregarLinea('gato', { insumoId: pla.id, cantidad: 200 });
  agregarLinea('gato', { insumoId: caja.id, cantidad: 1 });
  agregarLinea('gato-f', { insumoId: pla.id, cantidad: 150 });
  agregarLinea('gato-f', { insumoId: caja.id, cantidad: 1 });
  ponerPieza('pareja', { slug: 'gato' });
  ponerPieza('pareja', { slug: 'gato-f' });
  return { grande };
}

describe('caja de un set', () => {
  it('sin caja propia, cada pieza cuenta con su caja', () => {
    gatosConCaja();
    const c = costeoDe('pareja')!;
    expect(c.total).toBeCloseTo(60 + 15 + 45 + 15);
    expect(c.piezas.map((p) => [p.slug, p.sinEmpaque, p.unitario])).toEqual([
      ['gato', false, expect.closeTo(75)],
      ['gato-f', false, expect.closeTo(60)]
    ]);
  });

  it('con caja propia, las piezas van en ella y no cuentan la suya', () => {
    const { grande } = gatosConCaja();
    agregarLinea('pareja', { insumoId: grande.id, cantidad: 1 });
    const c = costeoDe('pareja')!;
    expect(c.total).toBeCloseTo(60 + 45 + 20);
    expect(c.piezas.map((p) => [p.slug, p.sinEmpaque, p.unitario, p.subtotal])).toEqual([
      ['gato', true, expect.closeTo(60), expect.closeTo(60)],
      ['gato-f', true, expect.closeTo(45), expect.closeTo(45)]
    ]);
    // Each cat sold alone still counts its own box.
    expect(costeoDe('gato')!.total).toBeCloseTo(75);
  });

  it('una caja de pieza sin precio no deja incompleto un set que lleva la suya', () => {
    const { grande } = gatosConCaja(null);
    expect(costeoDe('pareja')!.completo).toBe(false);
    agregarLinea('pareja', { insumoId: grande.id, cantidad: 1 });
    const c = costeoDe('pareja')!;
    expect(c.completo).toBe(true);
    expect(c.piezas.every((p) => p.completo)).toBe(true);
    expect(costeoDe('gato')!.completo).toBe(false);
  });
});
