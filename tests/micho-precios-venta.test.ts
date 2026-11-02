import { beforeEach, describe, expect, it } from 'vitest';
import {
  borrarCanal,
  canalCompleto,
  crearCanal,
  crearCanalesBasicos,
  claseGanancia,
  cuenta,
  fijarGananciaObjetivo,
  fijarPrecio,
  GANANCIA_POR_DEFECTO,
  gananciaObjetivo,
  gananciaPara,
  listarCanales,
  moverCanal,
  precioSugerido,
  preciosDe
} from '@/lib/micho/precios';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

const G = { fija: 45, pctCosto: 20 };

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
    const sugerido = precioSugerido(60, clasica, G)!;
    expect(cuenta(sugerido, 60, clasica).ganancia).toBeGreaterThanOrEqual(gananciaPara(60, G));
    expect(cuenta(sugerido - 1, 60, clasica).ganancia).toBeLessThan(gananciaPara(60, G));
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

  it('el sugerido deja justo la ganancia objetivo: fija + % del costo (redondeado hacia arriba)', () => {
    const ml = crearCanal({ nombre: 'ML', comision_pct: 15, cargo_fijo: 25, envio: 10 });
    // $50 of cost should leave $45 + $10.
    const sugerido = precioSugerido(50, ml, G)!;
    expect(sugerido).toBe(Math.ceil((50 + 55 + 25 + 10) / 0.85));
    expect(cuenta(sugerido, 50, ml).ganancia).toBeGreaterThanOrEqual(55);
    expect(claseGanancia(cuenta(sugerido, 50, ml).ganancia, 50, G)).toBe('margen-ok');
    expect(claseGanancia(54, 50, G)).toBe('margen-bajo');
    expect(claseGanancia(-1, 50, G)).toBe('blocked');
  });

  it('cuadra con los precios que ya se pusieron a mano en ML Premium', () => {
    const premium = crearCanal({
      nombre: 'Mercado Libre Premium',
      comision_pct: 14.5,
      cargo_fijo: 0,
      envio: 67.6,
      retencion_isr_pct: 2.5,
      retencion_iva_pct: 8
    });
    // Autoesculpiéndose 24 cm: $208.33 of cost, $84.48 of shipping in a 30×30×20 box; sells for $499.
    expect(precioSugerido(208.33, premium, G, 84.48)).toBe(497);
    // Gato escultura F 21 cm: $133 of cost, the usual shipping; sells for $349.
    expect(precioSugerido(133, premium, G)).toBe(357);
  });

  it('no hay precio posible si lo que se queda el canal llega a 100%', () => {
    const caro = crearCanal({ nombre: 'Caro', comision_pct: 100 });
    expect(precioSugerido(10, caro, G)).toBeNull();
  });

  it('las tarifas desconocidas cuentan como 0 y el canal sale incompleto', () => {
    crearCanalesBasicos();
    crearCanalesBasicos();
    const canales = listarCanales();
    expect(canales.map((c) => c.nombre)).toEqual(['Mercado Libre', 'Instagram', 'Tiendanube']);
    expect(canales.every((c) => c.comision_pct === null && !canalCompleto(c))).toBe(true);
    expect(precioSugerido(70, canales[1], G)).toBe(70 + 45 + 14);
  });

  it('guarda, quita y borra precios con su canal; la ganancia objetivo tiene un valor por defecto', () => {
    const ig = crearCanal({ nombre: 'IG' });
    fijarPrecio('laser-huacal', ig.id, 250);
    expect(preciosDe('laser-huacal').get(ig.id)).toBe(250);
    fijarPrecio('laser-huacal', ig.id, null);
    expect(preciosDe('laser-huacal').size).toBe(0);
    fijarPrecio('laser-huacal', ig.id, 260);
    expect(borrarCanal(ig.id)).toBe(1);

    expect(gananciaObjetivo()).toEqual(GANANCIA_POR_DEFECTO);
    fijarGananciaObjetivo({ fija: 60, pctCosto: 0 });
    expect(gananciaObjetivo()).toEqual({ fija: 60, pctCosto: 0 });
    fijarGananciaObjetivo({ fija: 45, pctCosto: 25 });
    expect(gananciaObjetivo()).toEqual({ fija: 45, pctCosto: 25 });
  });
});
