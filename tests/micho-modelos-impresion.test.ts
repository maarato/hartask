import { deflateRawSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  borrarImpresion,
  ErrorImpresion,
  guardarImpresion,
  impresionesDe,
  leerMinutos,
  maquinaDeImpresora,
  minutosTexto,
  modeloDeMaquina,
  modelosDeMaquina,
  parametros3mf,
  resumenImpresion
} from '@/lib/micho/impresion';
import { cambiarEstado, crearMaquina } from '@/lib/micho/maquinas';
import { guardarFichaModelo, marcarArchivo, marcasDe, nombrePieza } from '@/lib/micho/modelos';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

/** A zip with these entries, deflated, the way slicers write a 3mf. */
function zip(archivos: Record<string, string | Buffer>): Buffer {
  const partes: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [nombre, contenido] of Object.entries(archivos)) {
    const datos = Buffer.isBuffer(contenido) ? contenido : Buffer.from(contenido, 'utf8');
    const comprimido = deflateRawSync(datos);
    const n = Buffer.from(nombre, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(datos.length, 22);
    local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(comprimido.length, 20);
    c.writeUInt32LE(datos.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    partes.push(local, n, comprimido);
    central.push(c, n);
    offset += 30 + n.length + comprimido.length;
  }
  const cd = Buffer.concat(central);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(central.length / 2, 8);
  fin.writeUInt16LE(central.length / 2, 10);
  fin.writeUInt32LE(cd.length, 12);
  fin.writeUInt32LE(offset, 16);
  return Buffer.concat([...partes, cd, fin]);
}

/** What Bambu Studio writes for the A1: two filaments, the model uses the second. */
const AJUSTES_A1 = {
  printer_settings_id: 'Bambu Lab A1 0.4 nozzle',
  print_settings_id: '0.20mm Standard @BBL A1',
  layer_height: '0.2',
  wall_loops: '3',
  sparse_infill_density: '15%',
  sparse_infill_pattern: 'gyroid',
  enable_support: '1',
  support_type: 'tree(auto)',
  support_on_build_plate_only: '1',
  brim_type: 'no_brim',
  raft_layers: '0',
  curr_bed_type: 'Textured PEI Plate',
  nozzle_temperature: ['220', '240'],
  textured_plate_temp: ['65', '70'],
  hot_plate_temp: ['60', '80'],
  filament_colour: ['#FFFFFF', '#00AE42'],
  filament_type: ['PLA', 'PETG'],
  filament_settings_id: ['Generic PLA @BBL A1', 'PETG Jayo @BBL A1']
};

const MODELO = `<?xml version="1.0"?><model><resources><object id="1"/></resources></model>`;

describe('cómo se imprime cada modelo', () => {
  it('lee el tiempo como se escribe y lo enseña igual', () => {
    expect(leerMinutos('1:30')).toBe(90);
    expect(leerMinutos('1 h 30')).toBe(90);
    expect(leerMinutos('2 h')).toBe(120);
    expect(leerMinutos('2.5h')).toBe(150);
    expect(leerMinutos('45 min')).toBe(45);
    expect(leerMinutos('45')).toBe(45);
    expect(leerMinutos('mucho')).toBeNull();
    expect(minutosTexto(312)).toBe('5 h 12 min');
    expect(minutosTexto(120)).toBe('2 h');
    expect(minutosTexto(45)).toBe('45 min');
  });

  it('agrupa las máquinas por modelo y reconoce la impresora de un 3mf', () => {
    crearMaquina({ nombre: 'Creality K1C - 1', tipo: 'Impresora 3D' });
    crearMaquina({ nombre: 'Creality K1C - 2', tipo: 'Impresora 3D' });
    crearMaquina({ nombre: 'Bambu Lab A1 AMS', tipo: 'Impresora 3D' });
    const vieja = crearMaquina({ nombre: 'Anet AM8', tipo: 'Impresora 3D' });
    cambiarEstado(vieja.id, 'Fuera de servicio');
    crearMaquina({ nombre: 'TTS-55 Pro', tipo: 'Láser diodo' });
    expect(modeloDeMaquina('Flashforge Creator 5 - 3')).toBe('Flashforge Creator 5');
    expect(modelosDeMaquina()).toEqual(['Creality K1C', 'Bambu Lab A1']);
    expect(maquinaDeImpresora('Bambu Lab A1 0.4 nozzle')).toBe('Bambu Lab A1');
    expect(maquinaDeImpresora('Creality K1C 0.4 nozzle')).toBe('Creality K1C');
    // Not in /maquinas: kept as the slicer names it, without the nozzle.
    expect(maquinaDeImpresora('Flashforge Creator 5 0.4 nozzle')).toBe('Flashforge Creator 5');
    expect(maquinaDeImpresora(null)).toBeNull();
  });

  it('guarda por máquina, cambia solo lo que se manda y no repite máquina', () => {
    const a = guardarImpresion('lampara', 'Modelos/Cactus.stl', {
      maquina: 'Bambu Lab A1',
      capa: 0.2,
      paredes: 3,
      relleno: 15,
      soportes: 'Sin soportes',
      minutos: 312,
      nota: 'Cuello en la cama'
    });
    guardarImpresion('lampara', 'Modelos/Cactus.stl', { maquina: 'bambu lab a1', relleno: 20, nota: null });
    guardarImpresion('lampara', 'Modelos/Cactus.stl', { maquina: 'Creality K1C', capa: 0.16 });
    const filas = impresionesDe('lampara').get('Modelos/Cactus.stl')!;
    expect(filas.map((f) => [f.maquina, f.capa, f.paredes, f.relleno, f.nota])).toEqual([
      ['Bambu Lab A1', 0.2, 3, 20, null],
      ['Creality K1C', 0.16, null, null, null]
    ]);
    expect(resumenImpresion(filas[0])).toBe('0.2 mm · 3 paredes · 20 % · sin soportes · 5 h 12 min');
    expect(() => guardarImpresion('lampara', 'Modelos/Cactus.stl', { id: filas[1].id, maquina: 'Bambu Lab A1' })).toThrow(
      ErrorImpresion
    );
    expect(() => guardarImpresion('lampara', 'Modelos/Cactus.stl', { maquina: 'K1C', capa: 'grueso' as unknown as number })).toThrow(
      ErrorImpresion
    );
    expect(() => guardarImpresion('lampara', 'Modelos/Cactus.stl', { maquina: ' ' })).toThrow(ErrorImpresion);
    borrarImpresion(a.id);
    expect(impresionesDe('lampara').get('Modelos/Cactus.stl')!.map((f) => f.maquina)).toEqual(['Creality K1C']);
  });

  it('lee los ajustes de un proyecto 3mf: impresora, capa, paredes, relleno, soportes y temperaturas', () => {
    crearMaquina({ nombre: 'Bambu Lab A1', tipo: 'Impresora 3D' });
    const p = parametros3mf(
      zip({
        '3D/3dmodel.model': MODELO,
        'Metadata/project_settings.config': JSON.stringify(AJUSTES_A1),
        'Metadata/model_settings.config':
          '<config><object id="1"><metadata key="extruder" value="2"/><metadata key="wall_loops" value="5"/></object></config>',
        'Metadata/slice_info.config':
          '<config><plate><metadata key="prediction" value="3720"/><metadata key="weight" value="22.9"/><filament id="2" used_m="7.55" used_g="22.9"/></plate></config>',
        'Metadata/plate_1.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        'Metadata/plate_2.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      })
    );
    expect(p).toMatchObject({
      impresora: 'Bambu Lab A1 0.4 nozzle',
      maquina: 'Bambu Lab A1',
      perfil: '0.20mm Standard @BBL A1',
      // The model uses filament 2: its material and temperatures, not the first one's.
      material: 'PETG Jayo',
      capa: 0.2,
      paredes: 3,
      relleno: 15,
      patron: 'Giroide',
      soportes: 'Árbol (solo desde la cama)',
      adherencia: 'Nada',
      boquilla: 240,
      cama: 70,
      placa: 'PEI texturizada',
      minutos: 62,
      gramos: 22.9,
      metros: 7.55,
      placas: 2,
      ajustesPorPieza: true,
      miniatura: true
    });
    // A plain 3MF (no slicer settings) has nothing to say.
    expect(parametros3mf(zip({ '3D/3dmodel.model': MODELO }))).toBeNull();
    expect(parametros3mf(Buffer.from('no es un zip'))).toBeNull();
  });
});

describe('ficha de cada modelo', () => {
  it('guarda pieza, cantidad, material y color sin perder la marca, y al revés', () => {
    marcarArchivo('lampara', 'Modelos/Cactus.stl', { rol: 'Se fabrica', nota: 'v3' });
    guardarFichaModelo('lampara', 'Modelos/Cactus.stl', { pieza: 'Cactus', cantidad: 2, material: 'PLA', color: 'Verde' });
    expect(marcasDe('lampara').get('Modelos/Cactus.stl')).toEqual({
      rol: 'Se fabrica',
      nota: 'v3',
      pieza: 'Cactus',
      cantidad: 2,
      material: 'PLA',
      color: 'Verde'
    });
    // The old "mark what it is" form only touches role and note.
    marcarArchivo('lampara', 'Modelos/Cactus.stl', { rol: 'Prueba', nota: null });
    expect(marcasDe('lampara').get('Modelos/Cactus.stl')).toMatchObject({ rol: 'Prueba', nota: null, pieza: 'Cactus', cantidad: 2 });
    // One piece is the same as not saying it; an empty sheet goes away.
    guardarFichaModelo('lampara', 'Modelos/Cactus.stl', { rol: null, pieza: '', cantidad: 1, material: null, color: null });
    expect(marcasDe('lampara').has('Modelos/Cactus.stl')).toBe(false);
  });

  it('una pieza sin nombre se llama como su archivo', () => {
    expect(nombrePieza({ nombre: 'Cactus (verde).stl', ext: '.stl' })).toBe('Cactus (verde)');
    expect(nombrePieza({ nombre: 'Cactus (verde).stl', ext: '.stl' }, { pieza: 'Cactus' })).toBe('Cactus');
  });
});
