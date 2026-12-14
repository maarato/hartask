import { beforeEach, describe, expect, it } from 'vitest';
import { crearInsumo } from '@/lib/micho/costos';
import {
  aplicarMedidas,
  borrarMedida,
  ErrorInsumo,
  guardarMedida,
  holguraTexto,
  leerHolgura,
  leerMide,
  medidasDe,
  medidasPorInsumo,
  medidaTexto,
  nombreArchivo,
  paraDisenar,
  stockPorInsumo
} from '@/lib/micho/insumos';
import { fijarMaterial } from '@/lib/micho/stock';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

const iman = () => crearInsumo({ nombre: 'Imán ferrita 12×3 mm', tipo: 'Componente', unidad: 'pz' });

describe('medidas de un insumo', () => {
  it('lee la medida como se escribe: número, coma o rango', () => {
    expect(leerMide('12')).toEqual({ valor: 12, valorMax: null });
    expect(leerMide(' 6,5 mm ')).toEqual({ valor: 6.5, valorMax: null });
    expect(leerMide('20.8-21.5')).toEqual({ valor: 20.8, valorMax: 21.5 });
    expect(leerMide('21.5 a 20.8')).toEqual({ valor: 20.8, valorMax: 21.5 });
    expect(leerMide('12 x 3')).toBeNull();
    expect(leerMide('')).toBeNull();
    expect(leerHolgura('-0.1')).toBe(-0.1);
    expect(leerHolgura('−0,1')).toBe(-0.1);
    expect(leerHolgura('+0.3')).toBe(0.3);
    expect(leerHolgura('')).toBeUndefined();
    expect(leerHolgura('mucho')).toBeNull();
  });

  it('la medida para diseñar suma la holgura: + desde lo más grueso, − desde lo más delgado', () => {
    expect(paraDisenar({ valor: 12, valor_max: null, holgura: -0.1 })).toBe(11.9);
    expect(paraDisenar({ valor: 20.8, valor_max: 21.5, holgura: 0.4 })).toBe(21.9);
    expect(paraDisenar({ valor: 20.8, valor_max: 21.5, holgura: -0.2 })).toBe(20.6);
    expect(paraDisenar({ valor: 12, valor_max: null, holgura: null })).toBeNull();
    expect(holguraTexto(-0.1)).toBe('−0.1');
    expect(holguraTexto(0.3)).toBe('+0.3');
    expect(medidaTexto({ valor: 20.8, valor_max: 21.5, unidad: 'mm' })).toBe('20.8–21.5 mm');
  });

  it('guarda por nombre: la misma medida otra vez la reemplaza, una nueva va al final', () => {
    const i = iman();
    guardarMedida(i.id, { nombre: 'Diámetro', valor: 12, holgura: -0.1, fuente: 'probado', nota: 'probeta' });
    guardarMedida(i.id, { nombre: 'Alto', valor: 3 });
    guardarMedida(i.id, { nombre: 'diámetro', valor: 12, holgura: -0.2, fuente: 'Probado' });
    const ms = medidasDe(i.id);
    expect(ms.map((m) => [m.nombre, m.holgura, m.fuente, m.para_disenar])).toEqual([
      ['Diámetro', -0.2, 'Probado', 11.8],
      ['Alto', null, 'Nominal', null]
    ]);
    expect(ms[1].unidad).toBe('mm');
    // Renaming onto a measure it already has is refused.
    expect(() => guardarMedida(i.id, { id: ms[1].id, nombre: 'Diámetro', valor: 3 })).toThrow(ErrorInsumo);
    expect(() => guardarMedida(i.id, { nombre: '', valor: 3 })).toThrow(ErrorInsumo);
    expect(() => guardarMedida(i.id, { nombre: 'Rango', valor: 5, valorMax: 4 })).toThrow(ErrorInsumo);
    borrarMedida(ms[1].id);
    expect(medidasPorInsumo().get(i.id)?.map((m) => m.nombre)).toEqual(['Diámetro']);
  });

  it('por API solo cambia lo que se manda, y la medida para diseñar da la holgura', () => {
    const i = iman();
    aplicarMedidas(i.id, [{ nombre: 'Diámetro', valor: 12, holgura: '+0.3', nota: 'nominal' }]);
    const cambios = aplicarMedidas(i.id, [{ nombre: 'Diámetro', holgura: -0.1, fuente: 'Probado' }]);
    expect(cambios[0]).toContain('11.9');
    expect(medidasDe(i.id)[0]).toMatchObject({ valor: 12, holgura: -0.1, fuente: 'Probado', nota: 'nominal' });

    const palo = crearInsumo({ nombre: 'Palo', tipo: 'Componente', unidad: 'pz' });
    aplicarMedidas(palo.id, [{ nombre: 'Diámetro', valor: '20.8-21.5', para_disenar: 21.9, fuente: 'Medido' }]);
    expect(medidasDe(palo.id)[0]).toMatchObject({ valor: 20.8, valor_max: 21.5, holgura: 0.4, para_disenar: 21.9 });
    expect(() => aplicarMedidas(palo.id, [{ nombre: 'Diámetro', para_disenar: 21 }])).toThrow(ErrorInsumo);
    expect(() => aplicarMedidas(palo.id, [{ nombre: 'Largo' }])).toThrow(ErrorInsumo);

    aplicarMedidas(palo.id, [{ nombre: 'diámetro', borrar: true }]);
    expect(medidasDe(palo.id)).toEqual([]);
  });

  it('el stock de un insumo suma sus colores y avisa si alguno está en su mínimo', () => {
    const i = iman();
    fijarMaterial(i.id, null, 1000, 100);
    const pla = crearInsumo({ nombre: 'PLA', unidad: 'g' });
    fijarMaterial(pla.id, 'Negro', 300, 500);
    fijarMaterial(pla.id, 'Blanco', 800, null);
    const s = stockPorInsumo();
    expect(s.get(i.id)).toMatchObject({ total: 1000, bajo: false });
    expect(s.get(pla.id)).toMatchObject({ total: 1100, bajo: true });
  });

  it('nombra la foto como el insumo, sin acentos ni ×', () => {
    expect(nombreArchivo('Imán ferrita 12×3 mm')).toBe('iman-ferrita-12x3-mm');
    expect(nombreArchivo('Socket E27 de doble anillo')).toBe('socket-e27-de-doble-anillo');
  });
});
