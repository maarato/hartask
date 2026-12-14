import { beforeEach, describe, expect, it } from 'vitest';
import {
  actualizarAnaquel,
  agregarFilamento,
  anaquelesConFilamentos,
  buscarAnaquel,
  cambiarFilamento,
  claveColor,
  crearAnaquel,
  ErrorAnaquel,
  filamentosAbiertos,
  materialesSugeridos,
  quitarFilamento
} from '@/lib/micho/anaqueles';
import { crearInsumo } from '@/lib/micho/costos';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

describe('anaqueles de filamentos', () => {
  it('agrega filamentos abiertos con color, material y lo que les queda', () => {
    const uno = crearAnaquel('Anaquel 1');
    const f = agregarFilamento({ anaquelId: uno.id, color: 'rojo', material: 'pla', porcentaje: '50' });
    // Known names are written the usual way.
    expect([f.anaquel, f.color, f.material, f.porcentaje]).toEqual(['Anaquel 1', 'Rojo', 'PLA', 50]);
    expect(() => agregarFilamento({ anaquelId: uno.id, color: '', material: 'PLA', porcentaje: 50 })).toThrow(ErrorAnaquel);
    expect(() => agregarFilamento({ anaquelId: uno.id, color: 'Azul', material: 'PLA', porcentaje: 120 })).toThrow(
      ErrorAnaquel
    );
  });

  it('ordena por color como paleta, por material o por lo que queda', () => {
    const a = crearAnaquel('Anaquel 1');
    const agrega = (color: string, material: string, porcentaje: number) =>
      agregarFilamento({ anaquelId: a.id, color, material, porcentaje });
    agrega('Azul', 'PLA', 80);
    agrega('Blanco', 'PETG', 30);
    agrega('Rojo', 'PETG', 60);
    agrega('Negro', 'PLA', 10);
    agrega('Amarillo', 'PLA Silk', 90);

    const colores = (orden: 'color' | 'material' | 'queda') => filamentosAbiertos(orden).map((f) => f.color);
    // Greys from black to white, then around the wheel from red.
    expect(colores('color')).toEqual(['Negro', 'Blanco', 'Rojo', 'Amarillo', 'Azul']);
    expect(filamentosAbiertos('material').map((f) => `${f.material} ${f.color}`)).toEqual([
      'PETG Blanco',
      'PETG Rojo',
      'PLA Negro',
      'PLA Azul',
      'PLA Silk Amarillo'
    ]);
    expect(colores('queda')).toEqual(['Negro', 'Blanco', 'Rojo', 'Azul', 'Amarillo']);
  });

  it('vino y rosa quedan junto al rojo; un color sin muestra va al final', () => {
    const [rojo, vino, rosa, raro] = ['Rojo', 'Vino', 'Rosa', 'Arcoíris'].map(claveColor);
    expect(vino[0]).toBe(rojo[0]);
    expect(Math.abs(vino[1] - rojo[1])).toBeLessThan(20);
    expect(rosa[0]).toBe(rojo[0]);
    expect(raro[0]).toBeGreaterThan(rojo[0]);
  });

  it('cambia lo que queda, lo mueve de anaquel y lo quita', () => {
    const uno = crearAnaquel('Anaquel 1');
    const dos = crearAnaquel('Anaquel 2', 'Falta ponerlo');
    const f = agregarFilamento({ anaquelId: uno.id, color: 'Verde', material: 'PETG Jayo', porcentaje: 100 });
    expect(cambiarFilamento(f.id, { porcentaje: 40 }).porcentaje).toBe(40);
    const movido = cambiarFilamento(f.id, { anaquelId: dos.id, nota: 'de la caja azul' });
    expect([movido.anaquel, movido.porcentaje, movido.color, movido.nota]).toEqual(['Anaquel 2', 40, 'Verde', 'de la caja azul']);

    const vista = anaquelesConFilamentos();
    expect(vista.map((a) => [a.nombre, a.nota, a.filamentos.length])).toEqual([
      ['Anaquel 1', null, 0],
      ['Anaquel 2', 'Falta ponerlo', 1]
    ]);

    expect(quitarFilamento(f.id).color).toBe('Verde');
    expect(filamentosAbiertos()).toEqual([]);
    expect(() => quitarFilamento(f.id)).toThrow(ErrorAnaquel);
  });

  it('encuentra el anaquel por número o nombre y no repite nombres', () => {
    crearAnaquel('Anaquel 1');
    const dos = crearAnaquel('Anaquel 2');
    expect(buscarAnaquel('2').id).toBe(dos.id);
    expect(buscarAnaquel('anaquel 2').id).toBe(dos.id);
    expect(() => buscarAnaquel('7')).toThrow(/Son:/);
    expect(() => crearAnaquel('anaquel 1')).toThrow(ErrorAnaquel);
    expect(actualizarAnaquel(dos.id, { nota: null }).nota).toBeNull();
    expect(actualizarAnaquel(dos.id, { nombre: 'Anaquel de la ventana' }).nombre).toBe('Anaquel de la ventana');
  });

  it('sugiere los materiales de siempre, los filamentos de /insumos y los ya usados', () => {
    crearInsumo({ nombre: 'PETG', marca: 'Jayo', unidad: 'g' });
    const a = crearAnaquel('Anaquel 1');
    agregarFilamento({ anaquelId: a.id, color: 'Negro', material: 'PLA Madera', porcentaje: 70 });
    const m = materialesSugeridos();
    expect(m).toContain('PLA');
    expect(m).toContain('PETG Jayo');
    expect(m).toContain('PLA Madera');
    expect(m.filter((x) => x === 'PLA')).toHaveLength(1);
  });
});
