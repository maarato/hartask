import { deflateRawSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Producto } from '@/lib/micho/catalogo';
import { colorEnTexto, esCualquiera, mismoColor, nombreDeHex } from '@/lib/micho/colores';
import {
  actualizarForma,
  agregarForma,
  buscarPorColores,
  coloresDe3mf,
  es3mfDeMaquina,
  formasDe,
  impresoraCorta,
  limpiarColores,
  llevaFilamento,
  reemplazarFormas
} from '@/lib/micho/filamentos';
import { entradasZip, estadosPintados, leer3mf } from '@/lib/micho/tresmf';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

/** A zip with these text entries, deflated, the way slicers write a 3mf. */
function zip(archivos: Record<string, string>): Buffer {
  const partes: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [nombre, contenido] of Object.entries(archivos)) {
    const datos = Buffer.from(contenido, 'utf8');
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

function producto(slug: string, tecnica = '3D', estado: Producto['estado'] = 'Listo'): Producto {
  return { nombre: slug, estado, detalle: null, tecnica, carpeta: `1 Listos/3D/${slug}`, canales: null, notas: null, foto: null, fotos: [], slug };
}

describe('nombres de color', () => {
  it('un color cargado sirve si trae todas las palabras del que se necesita', () => {
    expect(mismoColor('Rojo', 'rojo Esun')).toBe(true);
    expect(mismoColor('Rojo', 'Rojas')).toBe(true);
    expect(mismoColor('Blanco', 'blanca')).toBe(true);
    expect(mismoColor('Verde limón', 'verde limon')).toBe(true);
    expect(mismoColor('Azul marino', 'Azul')).toBe(false);
    expect(mismoColor('Blanco mármol', 'Blanco')).toBe(false);
    expect(mismoColor('Rojo', 'Negro')).toBe(false);
    expect(mismoColor('Rojo', '#d1312f')).toBe(true);
  });

  it('le pone nombre al color hex de un filamento', () => {
    expect(nombreDeHex('#B3202A')).toBe('Rojo');
    expect(nombreDeHex('#F2C200')).toBe('Amarillo');
    expect(nombreDeHex('#F5F5F0')).toBe('Blanco');
    expect(nombreDeHex('#2B2B2B')).toBe('Negro');
    expect(nombreDeHex('#898989')).toBe('Gris');
    expect(nombreDeHex('#0080FF')).toBe('Azul');
    expect(nombreDeHex('#1E8FD2')).toBe('Azul cielo');
    expect(nombreDeHex('no')).toBeNull();
  });

  it('lee el color del nombre del perfil cuando lo trae', () => {
    expect(colorEnTexto('PLA+ Negro GST3d')).toBe('Negro');
    expect(colorEnTexto('PLA Azul marino Esun')).toBe('Azul marino');
    expect(colorEnTexto('Bambu PLA Basic @BBL A1')).toBeNull();
  });

  it('deja cada color una vez y escribe "Cualquiera" igual siempre', () => {
    expect(limpiarColores([' rojo ', 'Blanco', 'blanca', '', null, 'cualquier color', '*'])).toEqual([
      'Rojo',
      'Blanco',
      'Cualquiera',
      'Cualquiera'
    ]);
    expect(esCualquiera('Cualquiera')).toBe(true);
    expect(esCualquiera('Rojo')).toBe(false);
  });
});

describe('leer un 3mf', () => {
  it('abre un zip y lee sus entradas', () => {
    const z = entradasZip(zip({ 'a.txt': 'hola', 'b/c.txt': 'adiós' }));
    expect([...z.keys()]).toEqual(['a.txt', 'b/c.txt']);
    expect(z.get('b/c.txt')!().toString('utf8')).toBe('adiós');
  });

  it('decodifica los colores pintados', () => {
    // Bambu: "2C" es una cara entera pintada con el filamento 5; "0C", con el 3; "8", con el 2.
    expect([...estadosPintados('2C')]).toEqual([5]);
    expect([...estadosPintados('0C')]).toEqual([3]);
    expect([...estadosPintados('8')]).toEqual([2]);
    expect([...estadosPintados('zz')]).toEqual([]);
  });

  it('en un proyecto del slicer usa los filamentos de cada parte y los pintados', () => {
    const buf = zip({
      'Metadata/project_settings.config': JSON.stringify({
        filament_colour: ['#0080FF', '#B3202A', '#F2C200', '#898989'],
        filament_type: ['PLA', 'PLA', 'PLA', 'PLA'],
        filament_settings_id: ['Generic PLA', 'Generic PLA', 'Generic PLA', 'Generic PLA'],
        printer_settings_id: 'Anycubic Kobra X 0.4 nozzle'
      }),
      'Metadata/model_settings.config':
        '<config><object id="5"><metadata key="extruder" value="1"/>' +
        '<part id="1" subtype="normal_part"><metadata key="extruder" value="2"/></part>' +
        '<part id="2" subtype="negative_part"><metadata key="extruder" value="4"/></part></object></config>',
      '3D/3dmodel.model':
        '<model><resources><object id="5" type="model"><components><component p:path="/3D/Objects/a.model" objectid="1"/>' +
        '<component p:path="/3D/Objects/a.model" objectid="2"/></components></object></resources></model>',
      '3D/Objects/a.model':
        '<model><resources><object id="1" type="model"><mesh><vertices/><triangles>' +
        '<triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="2" v3="3" paint_color="0C"/>' +
        '</triangles></mesh></object><object id="2" type="model"><mesh><triangles><triangle v1="0" v2="1" v3="2"/>' +
        '</triangles></mesh></object></resources></model>'
    });
    const info = leer3mf(buf)!;
    expect(info.impresora).toBe('Anycubic Kobra X 0.4 nozzle');
    expect(info.filamentos.filter((f) => f.usado).map((f) => f.n)).toEqual([2, 3]);
    expect(coloresDe3mf(info)).toEqual(['Rojo', 'Amarillo']);
  });

  it('una pieza toda pintada no usa el filamento de su parte', () => {
    const buf = zip({
      'Metadata/project_settings.config': JSON.stringify({ filament_colour: ['#0080FF', '#F5F5F0', '#B3202A'] }),
      'Metadata/model_settings.config': '<config><object id="1"><metadata key="extruder" value="1"/></object></config>',
      '3D/3dmodel.model':
        '<model><resources><object id="1"><mesh><triangles><triangle v1="0" v2="1" v3="2" paint_color="8"/>' +
        '</triangles></mesh></object></resources></model>'
    });
    expect(coloresDe3mf(leer3mf(buf)!)).toEqual(['Blanco']);
  });

  it('un cambio de color a mano en una capa cuenta como otro color', () => {
    const buf = zip({
      'Metadata/project_settings.config': JSON.stringify({ filament_colour: ['#B3202A'] }),
      'Metadata/model_settings.config': '<config><object id="1"><metadata key="extruder" value="1"/></object></config>',
      'Metadata/custom_gcode_per_layer.xml':
        '<custom_gcodes_per_layer><plate><layer top_z="2.4" type="0" extruder="1" color="#FFFFFF" extra="" gcode="M600"/></plate></custom_gcodes_per_layer>',
      '3D/3dmodel.model': '<model><resources><object id="1"><mesh><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources></model>'
    });
    const info = leer3mf(buf)!;
    expect(info.filamentos.at(-1)).toMatchObject({ manual: true, usado: true, perfil: 'Cambio a mano en 2.4 mm' });
    expect(coloresDe3mf(info)).toEqual(['Rojo', 'Blanco']);
  });

  it('un 3MF simple trae un color por filamento', () => {
    const buf = zip({
      '3D/3dmodel.model':
        '<model xmlns:m="x"><resources><m:colorgroup id="1"><m:color color="#B3202AFF"/><m:color color="#F5F5F0FF"/></m:colorgroup>' +
        '<object id="2" pid="1" pindex="0"><mesh/></object></resources></model>'
    });
    const info = leer3mf(buf)!;
    expect(info.impresora).toBeNull();
    expect(coloresDe3mf(info)).toEqual(['Rojo', 'Blanco']);
  });

  it('lo que no es zip no se lee', () => {
    expect(leer3mf(Buffer.from('solid stl'))).toBeNull();
  });
});

describe('impresora del 3mf', () => {
  it('reconoce la máquina para la que está configurado', () => {
    expect(impresoraCorta('Anycubic Kobra X 0.4 nozzle')).toBe('Anycubic Kobra X');
    expect(es3mfDeMaquina('Anycubic Kobra X 0.4 nozzle', 'Anycubic Kobra X')).toBe(true);
    expect(es3mfDeMaquina('Bambu Lab A1 0.4 nozzle', 'Bambu Lab A1 AMS')).toBe(true);
    expect(es3mfDeMaquina('Bambu Lab A1 0.4 nozzle', 'Anycubic Kobra X')).toBe(false);
    expect(es3mfDeMaquina('Bambu Lab A1 mini 0.4 nozzle', 'Bambu Lab A1')).toBe(false);
    expect(es3mfDeMaquina(null, 'Bambu Lab A1')).toBe(false);
  });
});

describe('colores de cada producto', () => {
  it('guarda, cambia y quita formas de imprimirlo', () => {
    const f = agregarForma('copo', { colores: ['rojo', 'Blanco', 'Amarillo'], archivo: 'Produccion/Copos.3mf' })!;
    expect(f.colores).toEqual(['Rojo', 'Blanco', 'Amarillo']);
    expect(agregarForma('copo', { colores: ['', ' '] })).toBeNull();
    actualizarForma('copo', f.id, { colores: ['Rojo', 'Blanco'], archivo: null, nota: 'sin nombre' });
    expect(formasDe('copo')).toMatchObject([{ colores: ['Rojo', 'Blanco'], archivo: null, nota: 'sin nombre' }]);
    actualizarForma('copo', f.id, { colores: [] });
    expect(formasDe('copo')).toEqual([]);
  });

  it('reemplazar deja exactamente las formas dadas', () => {
    agregarForma('gato', { colores: ['Rojo'] });
    reemplazarFormas('gato', [{ colores: ['Negro'] }, { colores: ['Blanco'] }]);
    expect(formasDe('gato').map((f) => f.colores)).toEqual([['Negro'], ['Blanco']]);
  });
});

describe('qué se puede imprimir con lo cargado', () => {
  const productos = [
    producto('copo'),
    producto('gato'),
    producto('adorno'),
    producto('lampara'),
    producto('figura'),
    producto('lisa', '3D', 'Prototipo'),
    producto('maceta'),
    producto('huacal', 'Láser'),
    producto('cuadro', 'Fibra, Láser')
  ];
  beforeEach(() => {
    agregarForma('copo', { colores: ['Rojo', 'Blanco', 'Amarillo'] });
    agregarForma('gato', { colores: ['Gris'] });
    agregarForma('gato', { colores: ['Negro'] });
    agregarForma('adorno', { colores: ['Rojo', 'Verde'] });
    agregarForma('lampara', { colores: ['Azul', 'Verde', 'Blanco'] });
    agregarForma('figura', { colores: ['Verde'] });
    agregarForma('lisa', { colores: ['Cualquiera'] });
  });

  it('con la Kobra X en blanco, amarillo, rojo y negro', () => {
    const r = buscarPorColores(['Blanco', 'Amarillo', 'Rojo', 'Negro'], productos);
    expect(r.sePuede.map((x) => x.producto.slug)).toEqual(['copo', 'gato', 'lisa']);
    // The gato prints in negro; its gris forma is not offered.
    expect(r.sePuede[1].formas.map((f) => f.forma.colores)).toEqual([['Negro']]);
    expect(r.faltaUno.map((x) => x.producto.slug)).toEqual(['adorno']);
    expect(r.faltaUno[0].formas[0].faltan).toEqual(['Verde']);
    // Missing two colours, or a single-colour product missing its colour, is not near.
    expect(r.sinColores.map((p) => p.slug)).toEqual(['maceta']);
  });

  it('"Cualquiera" toma uno de los colores que quedan libres', () => {
    const r = buscarPorColores(['Negro'], productos);
    expect(r.sePuede.map((x) => x.producto.slug)).toEqual(['gato', 'lisa']);
    const lisa = r.sePuede.find((x) => x.producto.slug === 'lisa')!;
    expect(lisa.formas[0].usa).toEqual([{ requerido: 'Cualquiera', cargado: 'Negro' }]);
  });

  it('con menos de 3 colores cargados no se enseñan los que casi', () => {
    const r = buscarPorColores(['Rojo', 'Blanco'], productos);
    expect(r.faltaUno).toEqual([]);
    expect(buscarPorColores(['Rojo', 'Blanco', 'Negro'], productos).faltaUno.map((x) => x.producto.slug)).toEqual([
      'copo',
      'adorno'
    ]);
  });

  it('láser, fibra y termoformado no llevan filamento', () => {
    expect(llevaFilamento({ tecnica: 'Láser' })).toBe(false);
    expect(llevaFilamento({ tecnica: 'Fibra, Láser' })).toBe(false);
    expect(llevaFilamento({ tecnica: '3D, Láser' })).toBe(true);
    expect(llevaFilamento({ tecnica: '3D (Bambu A1)' })).toBe(true);
    expect(llevaFilamento({ tecnica: 'Figuras decorativas' })).toBe(true);
  });
});
