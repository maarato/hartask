import { beforeEach, describe, expect, it } from 'vitest';
import {
  anotarQuedan,
  cargarCarrete,
  carreteEn,
  ErrorCarrete,
  fijarGramos,
  gastar,
  gastoPorTrabajo,
  listarCarretes,
  movimientosCarretes,
  nuevoEnRanura,
  quitarDeRanura,
  ranuraDe,
  terminarCarrete
} from '@/lib/micho/carretes';
import { crearInsumo } from '@/lib/micho/costos';
import { actualizarMaquina, cargarConsumible, colaDe, consumiblesDe, crearMaquina, encolar } from '@/lib/micho/maquinas';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

describe('carretes de filamento', () => {
  it('carga un carrete nuevo y descuenta lo que gasta cada impresión', () => {
    const pla = crearInsumo({ nombre: 'PLA', unidad: 'g' });
    const k1 = crearMaquina({ nombre: 'Creality K1 Max' });
    const { carrete, anterior } = nuevoEnRanura(k1.id, 1, { insumoId: pla.id, color: 'Verde', gramos: 900 });
    expect(anterior).toBeNull();
    expect([carrete.maquina_slug, carrete.ranura, carrete.gramos, carrete.gramos_inicial]).toEqual([k1.slug, 1, 900, 900]);

    const slot = consumiblesDe(k1)[0];
    expect([slot.color, slot.insumo, slot.gramos, slot.carrete_id]).toEqual(['Verde', 'PLA', 900, carrete.id]);

    gastar(k1.id, 1, { gramos: 120.5, descripcion: 'gato' });
    expect(gastar(k1.id, 1, { gramos: 30 }).gramos).toBe(749.5);
    const movs = movimientosCarretes({ maquinaId: k1.id });
    expect(movs.map((m) => [m.motivo, m.delta])).toEqual([
      ['impresión', -30],
      ['impresión', -120.5],
      ['carga', 0]
    ]);
    expect(movs[1].descripcion).toBe('gato');
  });

  it('al cambiar de filamento el anterior va a la repisa y se puede volver a cargar con lo que le quedaba', () => {
    const k1 = crearMaquina({ nombre: 'K1C' });
    const verde = nuevoEnRanura(k1.id, 1, { color: 'Verde', gramos: 900 }).carrete;
    gastar(k1.id, 1, { gramos: 400 });
    const { anterior } = nuevoEnRanura(k1.id, 1, { color: 'Negro', gramos: 1000 });
    expect(anterior?.id).toBe(verde.id);
    expect(anterior?.maquina_id).toBeNull();
    expect(listarCarretes('repisa').map((c) => [c.color, c.gramos])).toEqual([['Verde', 500]]);

    const sale = cargarCarrete(k1.id, 1, verde.id);
    expect(sale?.color).toBe('Negro');
    expect(carreteEn(k1.id, 1)?.gramos).toBe(500);
    expect(listarCarretes('repisa').map((c) => c.color)).toEqual(['Negro']);
  });

  it('un carrete cargado en otra máquina se mueve y deja vacía su ranura', () => {
    const a = crearMaquina({ nombre: 'A' });
    const b = crearMaquina({ nombre: 'B' });
    const c = nuevoEnRanura(a.id, 1, { color: 'Rojo', gramos: 300 }).carrete;
    cargarCarrete(b.id, 1, c.id);
    expect(consumiblesDe(a)[0].color).toBeNull();
    expect(carreteEn(b.id, 1)?.id).toBe(c.id);
  });

  it('se acabó: sale de la ranura, queda en cero y ya no se puede cargar', () => {
    const k1 = crearMaquina({ nombre: 'K1C' });
    const c = nuevoEnRanura(k1.id, 1, { color: 'Blanco', gramos: 80 }).carrete;
    quitarDeRanura(k1.id, 1, true);
    expect(consumiblesDe(k1)[0].color).toBeNull();
    expect(listarCarretes('terminados').map((x) => [x.id, x.gramos])).toEqual([[c.id, 0]]);
    expect(movimientosCarretes({ carreteId: c.id })[0]).toMatchObject({ motivo: 'se acabó', delta: -80 });
    expect(() => cargarCarrete(k1.id, 1, c.id)).toThrow(ErrorCarrete);

    // One left on the shelf can also be finished.
    const d = nuevoEnRanura(k1.id, 1, { color: 'Gris', gramos: 200 }).carrete;
    quitarDeRanura(k1.id, 1);
    expect(terminarCarrete(d.id)?.terminado_at).not.toBeNull();
    expect(listarCarretes('vivos')).toEqual([]);
  });

  it('un carrete sin nada se marca como acabado al quitarlo, aunque no se pida', () => {
    const k1 = crearMaquina({ nombre: 'K1C' });
    nuevoEnRanura(k1.id, 1, { color: 'Azul', gramos: 50 });
    gastar(k1.id, 1, { gramos: 60 });
    expect(carreteEn(k1.id, 1)?.gramos).toBe(-10);
    quitarDeRanura(k1.id, 1);
    expect(listarCarretes('terminados')).toHaveLength(1);
  });

  it('anotar lo que queda ajusta el carrete, o lo crea para una ranura que solo tenía color', () => {
    const pla = crearInsumo({ nombre: 'PLA', unidad: 'g' });
    const ams = crearMaquina({ nombre: 'A1 AMS', ranuras: 4 });
    cargarConsumible(ams.id, 2, { insumoId: pla.id, color: 'Amarillo' });
    const c = anotarQuedan(ams.id, 2, 640);
    expect([c.color, c.insumo, c.gramos, c.ranura]).toEqual(['Amarillo', 'PLA', 640, 2]);
    expect(anotarQuedan(ams.id, 2, 600).gramos).toBe(600);
    expect(movimientosCarretes({ carreteId: c.id })[0]).toMatchObject({ motivo: 'ajuste', delta: -40 });
    // Weighing more than it started with raises the start, so the bar never passes 100 %.
    expect(fijarGramos(c.id, 700).gramos_inicial).toBe(700);
    expect(() => anotarQuedan(ams.id, 3, 100)).toThrow('vacía');
  });

  it('corregir el color de la ranura corrige su carrete; vaciarla lo regresa a la repisa', () => {
    const k1 = crearMaquina({ nombre: 'K1C' });
    const c = nuevoEnRanura(k1.id, 1, { color: 'Verd', gramos: 900 }).carrete;
    cargarConsumible(k1.id, 1, { insumoId: null, color: 'Verde' });
    expect(carreteEn(k1.id, 1)).toMatchObject({ id: c.id, color: 'Verde', gramos: 900 });
    cargarConsumible(k1.id, 1, { insumoId: null });
    expect(listarCarretes('repisa').map((x) => x.id)).toEqual([c.id]);
  });

  it('quitar ranuras a la máquina regresa sus carretes a la repisa', () => {
    const ams = crearMaquina({ nombre: 'A1 AMS', ranuras: 4 });
    nuevoEnRanura(ams.id, 4, { color: 'Negro', gramos: 1000 });
    actualizarMaquina(ams.id, { nombre: ams.nombre, tipo: ams.tipo, ranuras: 2 });
    expect(listarCarretes('repisa').map((c) => c.color)).toEqual(['Negro']);
  });

  it('encuentra la ranura por su número, por ser la única o por su color', () => {
    const k1 = crearMaquina({ nombre: 'K1 Max' });
    expect(ranuraDe(k1, {})).toBe(1);
    const ams = crearMaquina({ nombre: 'A1 AMS', ranuras: 4 });
    cargarConsumible(ams.id, 3, { insumoId: null, color: 'Rojo' });
    expect(ranuraDe(ams, { color: 'rojo' })).toBe(3);
    expect(ranuraDe(ams, { ranura: 2 })).toBe(2);
    expect(() => ranuraDe(ams, {})).toThrow('¿Qué ranura');
    expect(() => ranuraDe(ams, { ranura: 5 })).toThrow('ranuras 1 a 4');
  });

  it('junta los gramos que gastó cada trabajo de la cola', () => {
    const k1 = crearMaquina({ nombre: 'K1C' });
    encolar(k1.id, { descripcion: 'tanda' });
    const t = colaDe(k1.id)[0];
    nuevoEnRanura(k1.id, 1, { color: 'Verde', gramos: 900 });
    gastar(k1.id, 1, { gramos: 100, trabajoId: t.id });
    gastar(k1.id, 1, { gramos: 25, trabajoId: t.id });
    expect(gastoPorTrabajo([t.id]).get(t.id)).toBe(125);
  });

  it('no acepta gramos negativos ni gastar en una ranura sin carrete', () => {
    const k1 = crearMaquina({ nombre: 'K1C' });
    expect(() => nuevoEnRanura(k1.id, 1, { color: 'Verde', gramos: -5 })).toThrow(ErrorCarrete);
    expect(() => gastar(k1.id, 1, { gramos: 10 })).toThrow('anota primero');
    nuevoEnRanura(k1.id, 1, { color: 'Verde', gramos: 100 });
    expect(() => gastar(k1.id, 1, { gramos: 0 })).toThrow('¿Cuántos gramos');
  });
});
