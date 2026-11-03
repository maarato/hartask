import { beforeEach, describe, expect, it } from 'vitest';
import {
  actualizarInsumo,
  agregarLinea,
  borrarInsumo,
  costeoDe,
  crearInsumo,
  crearInsumosBasicos,
  listarInsumos,
  resumenMateriales,
  todosLosCosteos
} from '@/lib/micho/costos';
import { ponerPieza } from '@/lib/micho/sets';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

describe('costeo de productos', () => {
  it('sin líneas no hay costeo, que no es lo mismo que costar $0', () => {
    expect(costeoDe('laser-huacal')).toBeNull();
  });

  it('suma material, máquina y empaque por pieza', () => {
    const mdf = crearInsumo({ nombre: 'MDF 3 mm', unidad: 'hoja', precio: 40 });
    const laser = crearInsumo({ nombre: 'Láser diodo', tipo: 'Máquina', unidad: 'hora', precio: 20 });
    const caja = crearInsumo({ nombre: 'Caja', tipo: 'Empaque', unidad: 'pieza', precio: 5 });
    agregarLinea('laser-huacal', { insumoId: mdf.id, cantidad: 0.5 });
    agregarLinea('laser-huacal', { insumoId: laser.id, cantidad: 0.75 });
    agregarLinea('laser-huacal', { insumoId: caja.id, cantidad: 1 });

    const c = costeoDe('laser-huacal')!;
    expect(c.total).toBeCloseTo(20 + 15 + 5);
    expect(c.completo).toBe(true);
    expect(todosLosCosteos().get('laser-huacal')?.total).toBeCloseTo(40);
  });

  it('un insumo sin precio deja el costeo incompleto', () => {
    const pla = crearInsumo({ nombre: 'PLA', unidad: 'g' });
    agregarLinea('3d-gato', { insumoId: pla.id, cantidad: 40, color: 'negro' });
    const c = costeoDe('3d-gato')!;
    expect(c.completo).toBe(false);
    expect(c.total).toBe(0);
    expect(resumenMateriales(c)).toBe('PLA 40 g negro');

    actualizarInsumo(pla.id, { nombre: 'PLA', unidad: 'g', precio: 0.35 });
    expect(costeoDe('3d-gato')!.total).toBeCloseTo(14);
  });

  it('lleva aparte el costo real, que no cambia el de negocio', () => {
    const fil = crearInsumo({ nombre: 'Filamento 3D', unidad: 'm', precio: 1, precioReal: 0.7 });
    const hora = crearInsumo({ nombre: 'Hora de impresión 3D', tipo: 'Máquina', unidad: 'h', precio: 10 });
    const caja = crearInsumo({ nombre: 'Caja', tipo: 'Empaque', unidad: 'caja', precio: 18 });
    agregarLinea('mario', { insumoId: fil.id, cantidad: 40 });
    agregarLinea('mario', { insumoId: hora.id, cantidad: 4 });
    agregarLinea('mario', { insumoId: caja.id, cantidad: 1 });

    const c = costeoDe('mario')!;
    expect(c.total).toBeCloseTo(98);
    expect(c.total_real).toBeCloseTo(28 + 40 + 18);
    expect(c.lineas.map((l) => [l.precio, l.precio_real])).toEqual([
      [1, 0.7],
      [10, 10],
      [18, 18]
    ]);

    // Saving the supply without the field keeps its real price; a blank one clears it.
    actualizarInsumo(fil.id, { nombre: 'Filamento 3D', unidad: 'm', precio: 1 });
    expect(costeoDe('mario')!.total_real).toBeCloseTo(86);
    actualizarInsumo(fil.id, { nombre: 'Filamento 3D', unidad: 'm', precio: 1, precioReal: null });
    expect(costeoDe('mario')!.total_real).toBeCloseTo(98);
  });

  it('un set suma el costo real de sus piezas, sin su caja si lleva la suya', () => {
    const fil = crearInsumo({ nombre: 'Filamento 3D', unidad: 'm', precio: 1, precioReal: 0.7 });
    const caja = crearInsumo({ nombre: 'Caja', tipo: 'Empaque', unidad: 'caja', precio: 18 });
    agregarLinea('gato', { insumoId: fil.id, cantidad: 100 });
    agregarLinea('gato', { insumoId: caja.id, cantidad: 1 });
    ponerPieza('pareja', { slug: 'gato', cantidad: 2 });
    agregarLinea('pareja', { insumoId: caja.id, cantidad: 1 });

    const c = costeoDe('pareja')!;
    expect(c.total).toBeCloseTo(2 * 100 + 18);
    expect(c.total_real).toBeCloseTo(2 * 70 + 18);
    expect(c.piezas[0].unitario_real).toBeCloseTo(70);
  });

  it('no borra un insumo que algún producto usa', () => {
    const pla = crearInsumo({ nombre: 'PLA', unidad: 'g' });
    const petg = crearInsumo({ nombre: 'PETG', unidad: 'g' });
    agregarLinea('3d-gato', { insumoId: pla.id, cantidad: 40 });
    expect(borrarInsumo(pla.id)).toBe(false);
    expect(borrarInsumo(petg.id)).toBe(true);
    expect(listarInsumos().map((i) => i.nombre)).toEqual(['PLA']);
  });

  it('crear los básicos no duplica ni pone precios', () => {
    crearInsumo({ nombre: 'pla', unidad: 'g', precio: 0.3 });
    crearInsumosBasicos();
    crearInsumosBasicos();
    const insumos = listarInsumos();
    expect(insumos.filter((i) => i.nombre.toLowerCase() === 'pla')).toHaveLength(1);
    expect(insumos.find((i) => i.nombre === 'MDF 3 mm')?.precio).toBeNull();
  });
});
