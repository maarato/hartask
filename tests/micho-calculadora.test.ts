import { beforeEach, describe, expect, it } from 'vitest';
import {
  ajustes,
  calcular,
  costoHora,
  type DatosCalculo,
  type DatosCostoMaquina,
  duracion,
  fijarManoObra,
  guardarAjustes,
  guardarCostoMaquina,
  guardarEnProducto,
  insumoManoObra,
  type InsumoCalculo,
  leerEntrada,
  medidaHoja
} from '@/lib/micho/calculadora';
import { agregarLinea, borrarInsumo, costeoDe, crearInsumo, listarInsumos } from '@/lib/micho/costos';
import { crearMaquina, obtenerMaquina } from '@/lib/micho/maquinas';
import { fabricar, listarStockMateriales, moverMaterial } from '@/lib/micho/stock';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

const SIN_AJUSTES = { precioKwh: null, fallas3d: null, fallasLaser: null, mermaLaser: null };

function insumo(id: number, nombre: string, unidad: string, precio: number | null, tipo = 'Material'): InsumoCalculo {
  return { id, nombre, marca: '', unidad, precio, tipo: tipo as InsumoCalculo['tipo'] };
}

function datos(insumos: InsumoCalculo[], extra: Partial<DatosCalculo> = {}): DatosCalculo {
  return { insumos: new Map(insumos.map((i) => [i.id, i])), maquina: null, manoObra: null, ...extra };
}

describe('costo por hora de máquina', () => {
  it('suma luz, desgaste y refacciones', () => {
    const c = costoHora({ potencia_w: 150, precio_compra: 12000, vida_horas: 6000, refacciones_hora: 0.5 }, 3);
    expect(c.luz).toBeCloseTo(0.45);
    expect(c.desgaste).toBeCloseTo(2);
    expect(c.total).toBeCloseTo(2.95);
    expect(c.faltan).toEqual([]);
  });

  it('con datos a medias da lo que se sabe y dice qué falta; sin nada, null', () => {
    const c = costoHora({ potencia_w: 150, precio_compra: 12000, vida_horas: null, refacciones_hora: null }, null);
    expect(c.total).toBeNull();
    expect(c.faltan).toEqual(['precio del kWh', 'horas de vida', 'refacciones por hora']);

    const parcial = costoHora({ potencia_w: null, precio_compra: null, vida_horas: null, refacciones_hora: 1 }, 3);
    expect(parcial.total).toBe(1);
    expect(parcial.faltan).toContain('consumo en watts');
  });
});

describe('cálculo por pieza', () => {
  const pla = insumo(1, 'PLA', 'g', 0.35);
  const caja = insumo(2, 'Caja', 'pieza', 5, 'Empaque');

  it('3D: material y máquina se reparten en la tanda; fallas, extras y mano de obra por pieza', () => {
    const e = leerEntrada(
      { t: '3d', m: 'a1', h: '3', n: '3', mat1: '1', cant1: '90', col1: 'negro', ex1: '2', exc1: '1', mo: '6', f: '10' },
      SIN_AJUSTES
    );
    const r = calcular(
      e,
      datos([pla, caja], {
        maquina: { nombre: 'Bambu A1', insumo_hora_id: 9, costo: costoHora({ potencia_w: null, precio_compra: null, vida_horas: null, refacciones_hora: 3 }, null) },
        manoObra: { id: 8, precio: 60 }
      })
    );
    // 30 g × 0.35 = 10.50 · 1 h × 3 = 3 · fallas 10% de 13.50 = 1.35 · caja 5 · 0.1 h × 60 = 6
    expect(r.renglones.map((x) => [x.grupo, x.porPieza])).toEqual([
      ['material', 10.5],
      ['maquina', 3],
      ['fallas', expect.closeTo(1.35)],
      ['extra', 5],
      ['mano', 6]
    ]);
    expect(r.porPieza).toBeCloseTo(25.85);
    expect(r.tanda).toBeCloseTo(77.55);
    // The machine is missing data (watts, purchase...), so the total is a floor.
    expect(r.completo).toBe(false);
    expect(r.faltan).toEqual(['consumo en watts, lo que costó, horas de vida de Bambu A1']);

    // As product lines, failures go into the quantities and the total is the same.
    expect(r.lineas).toEqual([
      { insumoId: 1, cantidad: expect.closeTo(33), color: 'negro', nota: 'calculadora · tanda de 3 pz · +10% fallas' },
      { insumoId: 9, cantidad: expect.closeTo(1.1), color: null, nota: 'calculadora · tanda de 3 pz · +10% fallas' },
      { insumoId: 2, cantidad: 1, color: null, nota: 'calculadora' },
      { insumoId: 8, cantidad: expect.closeTo(0.1), color: null, nota: 'calculadora' }
    ]);
    const precios = new Map([[1, 0.35], [9, 3], [2, 5], [8, 60]]);
    expect(r.lineas.reduce((s, l) => s + l.cantidad * precios.get(l.insumoId!)!, 0)).toBeCloseTo(r.porPieza);
  });

  it('un insumo sin precio deja el resultado incompleto y lo nombra', () => {
    const e = leerEntrada({ mat1: '1', cant1: '40' }, SIN_AJUSTES);
    const r = calcular(e, datos([insumo(1, 'PETG', 'g', null)]));
    expect(r.porPieza).toBe(0);
    expect(r.completo).toBe(false);
    expect(r.faltan).toEqual(['precio de PETG']);
  });

  it('tiempo sin máquina pide elegirla; mano de obra sin precio lo pide', () => {
    const r = calcular(leerEntrada({ h: '1', mo: '5' }, SIN_AJUSTES), datos([]));
    expect(r.faltan).toEqual(['elegir la máquina', 'precio de la mano de obra']);
    expect(r.lineas.every((l) => l.insumoId === null)).toBe(true);
  });

  it('una máquina sin ningún dato pide su costo por hora de una vez; el kWh va aparte', () => {
    const vacia: DatosCostoMaquina = { potencia_w: null, precio_compra: null, vida_horas: null, refacciones_hora: null };
    const conWatts = { ...vacia, potencia_w: 120 };
    const e = leerEntrada({ h: '1' }, SIN_AJUSTES);
    const faltan = (c: DatosCostoMaquina) =>
      calcular(e, datos([], { maquina: { nombre: 'K1C', insumo_hora_id: null, costo: costoHora(c, null) } })).faltan;
    expect(faltan(vacia)).toEqual(['costo por hora de K1C']);
    expect(faltan(conWatts)).toEqual(['costo por hora de K1C', 'precio del kWh']);
  });

  it('láser por tamaño: la pieza sobre la hoja del insumo, más merma', () => {
    const mdf = insumo(3, 'MDF 3 mm', 'hoja 30×30 cm', 6.25);
    const e = leerEntrada({ t: 'laser', am: '3', pa: '9', pb: '9', mm: '10', min: '6' }, SIN_AJUSTES);
    const r = calcular(e, datos([mdf]));
    // 81 / 900 × 1.1 = 0.099 hoja × 6.25
    expect(r.renglones[0].porPieza).toBeCloseTo(0.61875);
    expect(r.lineas[0].cantidad).toBeCloseTo(0.099);

    const sinMedida = calcular(e, datos([insumo(3, 'Acrílico', 'pieza', 40)]));
    expect(sinMedida.faltan).toContain('medida de la hoja de Acrílico');
    const conMedida = calcular(leerEntrada({ t: 'laser', am: '3', pa: '10', pb: '10', ha: '20', hb: '50' }, SIN_AJUSTES), datos([insumo(3, 'Acrílico', 'pieza', 40)]));
    expect(conMedida.porPieza).toBeCloseTo(4);
  });
});

describe('el formulario', () => {
  it('acepta coma decimal, piezas mínimo 1 y suma h + min + s', () => {
    const e = leerEntrada({ h: '1', min: '30', s: '36', n: '0', mat1: '1', cant1: '12,5' }, SIN_AJUSTES);
    expect(e.horas).toBeCloseTo(1.51);
    expect(e.piezas).toBe(1);
    expect(e.materiales[0].cantidad).toBe(12.5);
  });

  it('fallas y merma ausentes toman el ajuste; borradas son 0', () => {
    const a = { ...SIN_AJUSTES, fallas3d: 8, fallasLaser: 3, mermaLaser: 15 };
    expect(leerEntrada({}, a).fallasPct).toBe(8);
    expect(leerEntrada({ t: 'laser' }, a).fallasPct).toBe(3);
    expect(leerEntrada({ f: '' }, a).fallasPct).toBe(0);
    expect(leerEntrada({ t: 'laser', am: '1', pa: '5', pb: '5' }, a).area?.mermaPct).toBe(15);
    // Size only counts on the laser tab.
    expect(leerEntrada({ am: '1', pa: '5', pb: '5' }, a).area).toBeNull();
  });

  it('lee la medida de la hoja de su unidad', () => {
    expect(medidaHoja('hoja 30×30 cm')).toEqual([30, 30]);
    expect(medidaHoja('hoja 600x400 mm')).toEqual([60, 40]);
    expect(medidaHoja('g')).toBeNull();
  });

  it('escribe la duración como la diría una persona', () => {
    expect(duracion(2.5)).toBe('2 h 30 min');
    expect(duracion(0.2)).toBe('12 min');
    expect(duracion(3)).toBe('3 h');
    expect(duracion(30 / 3600)).toBe('30 s');
    expect(duracion(390 / 3600)).toBe('6 min 30 s');
  });
});

describe('guardar', () => {
  it('ajustes vacíos se leen como null, no como 0', () => {
    expect(ajustes()).toEqual(SIN_AJUSTES);
    guardarAjustes({ ...SIN_AJUSTES, precioKwh: 3.2 });
    expect(ajustes().precioKwh).toBe(3.2);
  });

  it('guarda en el producto con la hora de máquina como insumo, y reemplazar no duplica', () => {
    const pla = crearInsumo({ nombre: 'PLA', unidad: 'g', precio: 0.35 });
    const m = crearMaquina({ nombre: 'Bambu Lab A1' });
    guardarCostoMaquina(m.id, { potencia_w: 100, precio_compra: 9000, vida_horas: 3000, refacciones_hora: 1 });
    guardarAjustes({ ...SIN_AJUSTES, precioKwh: 3 });
    const e = leerEntrada({ m: m.slug, h: '2', n: '2', mat1: String(pla.id), cant1: '60', col1: 'rojo' }, ajustes());

    const r = guardarEnProducto('3d-gato', e, true);
    const hora = listarInsumos().find((i) => i.nombre === 'Hora Bambu Lab A1')!;
    expect(hora.tipo).toBe('Máquina');
    expect(hora.precio).toBeCloseTo(0.3 + 3 + 1);
    expect(obtenerMaquina(m.slug)?.insumo_hora_id).toBe(hora.id);
    expect(costeoDe('3d-gato')!.total).toBeCloseTo(r.porPieza);
    expect(r.completo).toBe(true);

    guardarEnProducto('3d-gato', e, true);
    expect(costeoDe('3d-gato')!.lineas).toHaveLength(2);
    guardarEnProducto('3d-gato', e, false);
    expect(costeoDe('3d-gato')!.lineas).toHaveLength(4);
  });

  it('el insumo de la hora sigue al costo de la máquina y al precio del kWh', () => {
    const pla = crearInsumo({ nombre: 'PLA', unidad: 'g', precio: 0.35 });
    const m = crearMaquina({ nombre: 'Ender 3 Pro' });
    guardarCostoMaquina(m.id, { potencia_w: 200, precio_compra: null, vida_horas: null, refacciones_hora: null });
    guardarEnProducto('3d-gato', leerEntrada({ m: m.slug, h: '1', mat1: String(pla.id), cant1: '10' }, ajustes()), true);
    const precioHora = () => listarInsumos().find((i) => i.nombre === 'Hora Ender 3 Pro')!.precio;
    expect(precioHora()).toBeNull();

    guardarAjustes({ ...SIN_AJUSTES, precioKwh: 2 });
    expect(precioHora()).toBeCloseTo(0.4);
    guardarCostoMaquina(m.id, { potencia_w: 200, precio_compra: null, vida_horas: null, refacciones_hora: 1 });
    expect(precioHora()).toBeCloseTo(1.4);
  });

  it('borrar el insumo de la hora suelta la máquina, que hace uno nuevo al volver a guardar', () => {
    const m = crearMaquina({ nombre: 'K1C' });
    guardarEnProducto('x', leerEntrada({ m: m.slug, h: '1' }, ajustes()), true);
    const id = obtenerMaquina(m.slug)!.insumo_hora_id!;
    guardarEnProducto('x', leerEntrada({}, ajustes()), true);
    expect(borrarInsumo(id)).toBe(true);
    expect(obtenerMaquina(m.slug)!.insumo_hora_id).toBeNull();
  });

  it('la mano de obra es un insumo propio y fabricar no la descuenta del stock', () => {
    expect(insumoManoObra()).toBeNull();
    fijarManoObra(null);
    expect(insumoManoObra()).toBeNull();
    fijarManoObra(80);
    expect(insumoManoObra()).toMatchObject({ nombre: 'Mano de obra', tipo: 'Mano de obra', unidad: 'h', precio: 80 });

    const mdf = crearInsumo({ nombre: 'MDF 3 mm', unidad: 'hoja' });
    agregarLinea('laser-huacal', { insumoId: mdf.id, cantidad: 0.5 });
    agregarLinea('laser-huacal', { insumoId: insumoManoObra()!.id, cantidad: 0.25 });
    moverMaterial(mdf.id, null, 10, 'entrada');
    fabricar('laser-huacal', null, 2, true);
    expect(listarStockMateriales().map((s) => [s.insumo, s.cantidad])).toEqual([['MDF 3 mm', 9]]);
  });
});
