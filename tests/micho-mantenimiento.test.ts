import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/lib/db/client';
import { borrarMaquina, crearMaquina } from '@/lib/micho/maquinas';
import {
  ajustarContador,
  anotarHoras,
  aplicarPlantilla,
  buscarMantenimiento,
  ErrorMantenimiento,
  guardarMantenimiento,
  horasAl,
  horasSugeridas,
  marcarHecho,
  planDe,
  plantillaPara,
  pronostico,
  resumenHoras,
  sumarDias,
  textoPronostico
} from '@/lib/micho/mantenimiento';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

const HOY = '2026-12-16';

describe('horas de impresión', () => {
  it('suma piezas × horas por pieza y la carga inicial repartida en sus días', () => {
    const m = crearMaquina({ nombre: 'Creality K1C' });
    // 17 esculturas de 7 h desde el 1 de noviembre: 119 h en 46 días.
    const inicial = anotarHoras(
      m.id,
      { piezas: 17, horasPieza: 7, desde: '2026-11-01', fecha: HOY, tipo: 'carga inicial', descripcion: 'esculturas' },
      HOY
    );
    expect(inicial.horas).toBe(119);
    const r = resumenHoras(m.id, HOY);
    expect(r.total).toBe(119);
    expect(r.piezas).toBe(17);
    expect(r.primerDia).toBe('2026-11-01');
    // El ritmo se toma de los últimos 30 días: 30/46 de las 119 h, entre 30 días.
    expect(r.diasMuestra).toBe(30);
    expect(r.horasDia).toBeCloseTo(119 / 46, 5);
    expect(r.confiable).toBe(true);
    // A media carga inicial llevaba la parte de esos días.
    expect(horasAl(m.id, '2026-11-23')).toBeCloseTo((119 * 23) / 46, 1);
  });

  it('con pocos días el ritmo no es confiable y no da fecha por horas', () => {
    const m = crearMaquina({ nombre: 'Elegoo Centauri 2' });
    anotarHoras(m.id, { piezas: 3, horasPieza: 7, desde: '2026-12-15', fecha: HOY, tipo: 'carga inicial' }, HOY);
    const r = resumenHoras(m.id, HOY);
    expect(r.diasMuestra).toBe(2);
    expect(r.confiable).toBe(false);
    guardarMantenimiento(m.id, { tarea: 'Revisar bandas', cada_horas: 300 });
    const [p] = pronostico(m, HOY).tareas;
    expect(p.faltanHoras).toBe(279);
    expect(p.fecha).toBeNull();
  });

  it('rechaza horas sin sentido y un rango al revés', () => {
    const m = crearMaquina({ nombre: 'Ender 3 Pro' });
    expect(() => anotarHoras(m.id, { piezas: 2 }, HOY)).toThrow(ErrorMantenimiento);
    expect(() => anotarHoras(m.id, { horas: -3 }, HOY)).toThrow(ErrorMantenimiento);
    expect(() => anotarHoras(m.id, { horas: 3, fecha: '2026-12-01', desde: '2026-12-05' }, HOY)).toThrow(ErrorMantenimiento);
    expect(() => anotarHoras(m.id, { horas: 3, fecha: '16/12/2026' }, HOY)).toThrow(ErrorMantenimiento);
  });

  it('cuadra el total con el contador de la máquina sin tocar el ritmo', () => {
    const m = crearMaquina({ nombre: 'Creality K1 Max' });
    anotarHoras(m.id, { horas: 28, desde: '2026-12-06', fecha: HOY, tipo: 'carga inicial' }, HOY);
    const antes = resumenHoras(m.id, HOY).horasDia;
    const ajuste = ajustarContador(m.id, 31.5, HOY);
    expect(ajuste?.horas).toBe(3.5);
    expect(ajuste?.tipo).toBe('ajuste');
    expect(resumenHoras(m.id, HOY).total).toBe(31.5);
    expect(resumenHoras(m.id, HOY).horasDia).toBe(antes);
    expect(ajustarContador(m.id, 31.5, HOY)).toBeNull();
  });

  it('sugiere las horas de un trabajo con lo que tardó el mismo producto por pieza', () => {
    const a = crearMaquina({ nombre: 'Creality K1C - 1' });
    const b = crearMaquina({ nombre: 'Creality K1C - 2' });
    expect(horasSugeridas(a, { producto_slug: 'gato', piezas: 2 })).toBeNull();
    anotarHoras(b.id, { piezas: 2, horas: 15, productoSlug: 'gato' }, HOY);
    expect(horasSugeridas(a, { producto_slug: 'gato', piezas: 3 })).toBe(22.5);
    expect(horasSugeridas(a, { producto_slug: null, piezas: 1 })).toBeNull();
  });

  it('se borran con la máquina', () => {
    const m = crearMaquina({ nombre: 'Anet AM8' });
    anotarHoras(m.id, { horas: 5 }, HOY);
    aplicarPlantilla(m);
    marcarHecho(planDe(m.id)[0].id, {}, HOY);
    borrarMaquina(m.id);
    const db = getDb();
    expect((db.prepare(`SELECT COUNT(*) AS n FROM micho_maquina_horas`).get() as { n: number }).n).toBe(0);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM micho_mantenimientos`).get() as { n: number }).n).toBe(0);
    expect((db.prepare(`SELECT COUNT(*) AS n FROM micho_mantenimiento_hechos`).get() as { n: number }).n).toBe(0);
  });
});

describe('mantenimiento', () => {
  it('escoge el plan del modelo, o el general de su tipo', () => {
    expect(plantillaPara({ nombre: 'Creality K1C - 2', tipo: 'Impresora 3D' })?.nombre).toBe('Creality K1C');
    expect(plantillaPara({ nombre: 'Creality K1 Max', tipo: 'Impresora 3D' })?.nombre).toBe('Creality K1 Max');
    expect(plantillaPara({ nombre: 'Elegoo Centauri 2', tipo: 'Impresora 3D' })?.nombre).toBe('Elegoo Centauri 2');
    expect(plantillaPara({ nombre: 'Ender 3 V3 SE', tipo: 'Impresora 3D' })?.nombre).toBe('impresora FDM en general');
    expect(plantillaPara({ nombre: 'TTS-55 Pro', tipo: 'Láser diodo' })).toBeNull();
  });

  it('carga el plan sugerido una sola vez y solo agrega lo que falta', () => {
    const m = crearMaquina({ nombre: 'Creality K1C' });
    const n = aplicarPlantilla(m);
    expect(n).toBe(plantillaPara(m)!.tareas.length);
    expect(aplicarPlantilla(m)).toBe(0);
    const engrasar = planDe(m.id).find((t) => t.tarea === 'Engrasar husillos del eje Z')!;
    expect(engrasar.cada_horas).toBe(300);
    expect(engrasar.fuente).toMatch(/Creality/);
  });

  it('dice qué toca, qué está por tocar y cuándo, y cuenta desde la última vez', () => {
    const m = crearMaquina({ nombre: 'Creality K1C' });
    anotarHoras(m.id, { horas: 250, desde: '2026-11-17', fecha: HOY, tipo: 'carga inicial' }, HOY); // 250 h en 30 días
    const lubricar = guardarMantenimiento(m.id, { tarea: 'Lubricar ejes', cada_horas: 300 });
    const boquilla = guardarMantenimiento(m.id, { tarea: 'Cambiar boquilla', cada_horas: 500 });
    const ventiladores = guardarMantenimiento(m.id, { tarea: 'Limpiar ventiladores', cada_dias: 7 });

    const porTarea = () => new Map(pronostico(m, HOY).tareas.map((p) => [p.tarea.id, p]));
    let p = porTarea();
    expect(p.get(lubricar.id)!.estado).toBe('pronto'); // 250/300
    expect(p.get(lubricar.id)!.faltanHoras).toBe(50);
    // 50 h a 250/30 h al día = 6 días.
    expect(p.get(lubricar.id)!.fecha).toBe(sumarDias(HOY, 6));
    expect(p.get(boquilla.id)!.estado).toBe('al día');
    expect(p.get(ventiladores.id)!.estado).toBe('toca'); // nunca anotado y han pasado 29 días
    expect(pronostico(m, HOY).tareas[0].tarea.id).toBe(ventiladores.id);

    marcarHecho(ventiladores.id, {}, HOY);
    anotarHoras(m.id, { horas: 60 }, HOY);
    p = porTarea();
    expect(p.get(ventiladores.id)!.estado).toBe('al día');
    expect(p.get(lubricar.id)!.estado).toBe('toca');
    expect(textoPronostico(p.get(lubricar.id)!, HOY)).toBe('se pasó por 10 h');

    marcarHecho(lubricar.id, { nota: 'grasa de litio' }, HOY);
    p = porTarea();
    expect(p.get(lubricar.id)!.horasDesde).toBe(0);
    expect(p.get(lubricar.id)!.estado).toBe('al día');
  });

  it('sin horas anotadas cuenta el calendario desde que la tarea entró al plan', () => {
    const m = crearMaquina({ nombre: 'Ender 3 V3 SE' });
    getDb().prepare(`UPDATE micho_maquinas SET created_at = '2026-10-07 15:00:00' WHERE id = ?`).run(m.id);
    const t = guardarMantenimiento(m.id, { tarea: 'Limpiar ventiladores', cada_dias: 30 });
    getDb().prepare(`UPDATE micho_mantenimientos SET created_at = '2026-12-16 23:30:00' WHERE id = ?`).run(t.id);
    // Hecho a las 23:30 en UTC es otro día que el de aquí: no queda en negativo.
    const [p] = pronostico(m, HOY).tareas;
    expect(p.diasDesde).toBe(0);
    expect(p.estado).toBe('al día');
    expect(p.fecha).toBe(sumarDias('2026-12-16', 30));
  });

  it('no deja marcar hecho en el futuro ni guardar sin intervalo', () => {
    const m = crearMaquina({ nombre: 'Creality K1C' });
    const t = guardarMantenimiento(m.id, { tarea: 'Lubricar', cada_horas: 300 });
    expect(() => marcarHecho(t.id, { fecha: '2026-12-20' }, HOY)).toThrow(ErrorMantenimiento);
    expect(() => guardarMantenimiento(m.id, { tarea: 'Algo' })).toThrow(ErrorMantenimiento);
  });

  it('encuentra la tarea por nombre o por parte del nombre', () => {
    const m = crearMaquina({ nombre: 'Creality K1C' });
    aplicarPlantilla(m);
    const t = buscarMantenimiento(m.id, 'filtro de carbon');
    expect(typeof t === 'string' ? t : t.tarea).toBe('Cambiar filtro de carbón');
    expect(typeof buscarMantenimiento(m.id, 'ejes')).toBe('string'); // varias
    expect(typeof buscarMantenimiento(m.id, 'láser')).toBe('string'); // ninguna
  });
});
