import { beforeEach, describe, expect, it } from 'vitest';
import { agregarLinea, costeoDe, costoDeVariante, crearInsumo, todosLosCosteos } from '@/lib/micho/costos';
import { crearCanal, fijarPrecio, listasDePrecios, preciosDe, preciosPorCanal, borrarCanal } from '@/lib/micho/precios';
import { ponerPieza } from '@/lib/micho/sets';
import { fabricar, listarStockMateriales, moverMaterial, stockPorProducto, VarianteFaltante } from '@/lib/micho/stock';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

const SLUG = '3d-porta-bolsas';

/** The dog-poop bag holder: 10 printed pieces and a box in every pack, then velcro or carabiners. */
function portaBolsas() {
  const pla = crearInsumo({ nombre: 'Filamento 3D', unidad: 'm', precio: 1 });
  const caja = crearInsumo({ nombre: 'Caja 15×10×5 cm', tipo: 'Empaque', unidad: 'caja', precio: 18 });
  const velcro = crearInsumo({ nombre: 'Cinta de velcro', tipo: 'Componente', unidad: 'pz', precio: 3 });
  const mosqueton = crearInsumo({ nombre: 'Mosquetón redondo', tipo: 'Componente', unidad: 'pz', precio: 2 });
  agregarLinea(SLUG, { insumoId: pla.id, cantidad: 15 });
  agregarLinea(SLUG, { insumoId: caja.id, cantidad: 1 });
  agregarLinea(SLUG, { insumoId: velcro.id, cantidad: 10, variante: 'Velcro' });
  agregarLinea(SLUG, { insumoId: mosqueton.id, cantidad: 3, variante: 'Mosquetón redondo' });
  return { pla, caja, velcro, mosqueton };
}

describe('variantes de un producto', () => {
  it('cada variante cuesta lo común más lo suyo; el total es el de la más barata', () => {
    portaBolsas();
    const c = costeoDe(SLUG)!;
    expect(c.variantes.map((v) => [v.nombre, v.total])).toEqual([
      ['Velcro', 63],
      ['Mosquetón redondo', 39]
    ]);
    expect(c.total).toBe(39);
    expect(c.hasta).toBe(63);
    expect(costoDeVariante(c, 'mosquetón redondo ')?.lineas.map((l) => l.insumo)).toEqual([
      'Filamento 3D',
      'Caja 15×10×5 cm',
      'Mosquetón redondo'
    ]);
    expect(costoDeVariante(c, null)).toBeNull();
  });

  it('sin variantes, todo es una sola cuenta', () => {
    const pla = crearInsumo({ nombre: 'PLA', unidad: 'g', precio: 0.35 });
    agregarLinea('3d-gato', { insumoId: pla.id, cantidad: 100 });
    const c = costeoDe('3d-gato')!;
    expect(c.variantes).toEqual([]);
    expect(c.total).toBeCloseTo(35);
    expect(c.hasta).toBeCloseTo(35);
    expect(costoDeVariante(c, 'lo que sea')?.total).toBeCloseTo(35);
  });

  it('fabricar una variante descuenta solo sus componentes y usa su nombre', () => {
    const { velcro, mosqueton } = portaBolsas();
    moverMaterial(velcro.id, null, 100, 'entrada');
    moverMaterial(mosqueton.id, null, 300, 'entrada');

    fabricar(SLUG, 'MOSQUETÓN REDONDO', 2, true);

    const porNombre = Object.fromEntries(listarStockMateriales().map((f) => [f.insumo, f.cantidad]));
    expect(porNombre['Cinta de velcro']).toBe(100);
    expect(porNombre['Mosquetón redondo']).toBe(294);
    expect(stockPorProducto().get(SLUG)?.variantes).toEqual([{ slug: SLUG, variante: 'Mosquetón redondo', cantidad: 2 }]);
  });

  it('fabricar sin elegir variante no registra nada', () => {
    portaBolsas();
    expect(() => fabricar(SLUG, null, 1, true)).toThrow(VarianteFaltante);
    expect(() => fabricar(SLUG, 'Gancho', 1, false)).toThrow(/Velcro, Mosquetón redondo/);
    expect(stockPorProducto().get(SLUG)).toBeUndefined();
  });

  it('cada variante tiene su precio por canal y cuenta en las listas', () => {
    portaBolsas();
    const ml = crearCanal({ nombre: 'Mercado Libre Premium' });
    fijarPrecio(SLUG, ml.id, 229, 'Velcro');
    fijarPrecio(SLUG, ml.id, 199, 'mosquetón redondo');
    fijarPrecio(SLUG, ml.id, 249, 'Ya no existe');
    expect(preciosDe(SLUG, 'Mosquetón redondo').get(ml.id)).toBe(199);
    expect(preciosDe(SLUG).size).toBe(0);
    const variantes = (slug: string) => todosLosCosteos().get(slug)?.variantes.map((v) => v.nombre) ?? [];
    expect(listasDePrecios(variantes).get(SLUG)?.sort()).toEqual([199, 229]);
    expect(preciosPorCanal().get(ml.id)).toBe(3);

    fijarPrecio(SLUG, ml.id, null, 'Velcro');
    expect(preciosDe(SLUG, 'Velcro').size).toBe(0);
    expect(borrarCanal(ml.id)).toBe(2);
  });

  it('una pieza de set con variante fija cuesta esa variante', () => {
    portaBolsas();
    ponerPieza('3d-kit-paseo', { slug: SLUG, cantidad: 1, variante: 'Velcro' });
    ponerPieza('3d-kit-paseo-barato', { slug: SLUG, cantidad: 1 });
    expect(costeoDe('3d-kit-paseo')?.total).toBe(63);
    // Picked at sale: its cheapest variant.
    expect(costeoDe('3d-kit-paseo-barato')?.total).toBe(39);
  });
});
