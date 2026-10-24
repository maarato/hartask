import { beforeEach, describe, expect, it } from 'vitest';
import {
  borrarCanal,
  canalCompleto,
  crearCanal,
  crearCanalesBasicos,
  cuenta,
  fijarMargenObjetivo,
  fijarPrecio,
  listarCanales,
  margenObjetivo,
  MARGEN_POR_DEFECTO,
  moverCanal,
  precioSugerido,
  preciosDe
} from '@/lib/micho/precios';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

describe('precio de venta', () => {
  it('lo que deja un precio: comisión %, cargo fijo, envío y costo', () => {
    const ml = crearCanal({ nombre: 'ML', comision_pct: 15, cargo_fijo: 25, envio: 0 });
    const r = cuenta(200, 50, ml);
    expect(r.canal).toBeCloseTo(30 + 25);
    expect(r.ganancia).toBeCloseTo(200 - 30 - 25 - 50);
    expect(r.margen).toBeCloseTo(47.5);
  });

  it('cuadra con el simulador de Mercado Libre: $289 Clásica con envío gratis', () => {
    const datos = { cargo_fijo: 0, envio: 67.6, retencion_isr_pct: 2.5, retencion_iva_pct: 8 };
    const clasica = crearCanal({ nombre: 'Mercado Libre Clásica', comision_pct: 10, ...datos });
    const premium = crearCanal({ nombre: 'Mercado Libre Premium', comision_pct: 14.5, ...datos });
    const r = cuenta(289, 0, clasica);
    expect(r.comision).toBeCloseTo(28.9);
    expect(r.isr).toBeCloseTo(6.23, 2);
    expect(r.iva).toBeCloseTo(19.93, 2);
    expect(r.impuestos).toBeCloseTo(26.16, 2);
    expect(r.recibes).toBeCloseTo(166.34, 2);
    // ML shows 57.55%: it truncates 57.557.
    expect((r.recibes / 289) * 100).toBeCloseTo(57.55, 1);
    // 14.5% of 289 is 41.905; ML shows $41.90, truncating cents too.
    expect(cuenta(289, 0, premium).comision).toBeCloseTo(41.9, 1);
    expect(canalCompleto(clasica)).toBe(true);

    // The parcel decides shipping: a calculation can pass its own.
    expect(cuenta(289, 0, clasica, 41).recibes).toBeCloseTo(166.34 + 26.6, 2);
    const sugerido = precioSugerido(60, clasica, 30)!;
    expect(cuenta(sugerido, 60, clasica).margen).toBeGreaterThanOrEqual(30);
    expect(cuenta(sugerido - 1, 60, clasica).margen).toBeLessThan(30);
  });

  it('mueve un canal para dejar juntas sus variantes', () => {
    crearCanalesBasicos();
    const premium = crearCanal({ nombre: 'Mercado Libre Premium' });
    moverCanal(premium.id, -1);
    moverCanal(premium.id, -1);
    expect(listarCanales().map((c) => c.nombre)).toEqual(['Mercado Libre', 'Mercado Libre Premium', 'Instagram', 'Tiendanube']);
    moverCanal(listarCanales()[0].id, -1);
    expect(listarCanales()[0].nombre).toBe('Mercado Libre');
  });

  it('el sugerido deja justo el margen objetivo (redondeado hacia arriba)', () => {
    const ml = crearCanal({ nombre: 'ML', comision_pct: 15, cargo_fijo: 25, envio: 10 });
    const sugerido = precioSugerido(50, ml, 30)!;
    expect(sugerido).toBe(Math.ceil(85 / 0.55));
    expect(cuenta(sugerido, 50, ml).margen).toBeGreaterThanOrEqual(30);
  });

  it('no hay precio posible si comisión + margen llegan a 100%', () => {
    const caro = crearCanal({ nombre: 'Caro', comision_pct: 80 });
    expect(precioSugerido(10, caro, 20)).toBeNull();
  });

  it('las tarifas desconocidas cuentan como 0 y el canal sale incompleto', () => {
    crearCanalesBasicos();
    crearCanalesBasicos();
    const canales = listarCanales();
    expect(canales.map((c) => c.nombre)).toEqual(['Mercado Libre', 'Instagram', 'Tiendanube']);
    expect(canales.every((c) => c.comision_pct === null && !canalCompleto(c))).toBe(true);
    expect(precioSugerido(70, canales[1], 30)).toBe(100);
  });

  it('guarda, quita y borra precios con su canal; el margen tiene un valor por defecto', () => {
    const ig = crearCanal({ nombre: 'IG' });
    fijarPrecio('laser-huacal', ig.id, 250);
    expect(preciosDe('laser-huacal').get(ig.id)).toBe(250);
    fijarPrecio('laser-huacal', ig.id, null);
    expect(preciosDe('laser-huacal').size).toBe(0);
    fijarPrecio('laser-huacal', ig.id, 260);
    expect(borrarCanal(ig.id)).toBe(1);

    expect(margenObjetivo()).toBe(MARGEN_POR_DEFECTO);
    fijarMargenObjetivo(40);
    expect(margenObjetivo()).toBe(40);
  });
});
