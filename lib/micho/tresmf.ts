import { inflateRawSync } from 'node:zlib';

/**
 * What filaments a 3mf takes. A slicer project (Bambu Studio, Orca, Anycubic
 * Slicer) lists its filaments with their colour and profile in
 * Metadata/project_settings.config; which of them the model actually uses comes
 * from each part's extruder (Metadata/model_settings.config), the colours
 * painted on its triangles (paint_color), tool and colour changes at a layer,
 * or — when the plate was sliced — the filaments slice_info.config reports. A
 * plain 3MF (the ones the generators write) has a colour group instead, one
 * colour per filament.
 *
 * Only reads: no zip library, the few entries needed are inflated with zlib.
 */

export type Filamento = {
  /** Its number in the slicer: filament 1, 2, 3... */
  n: number;
  hex: string | null;
  tipo: string | null;
  /** Filament profile ("Bambu PLA Basic @BBL A1"), or what the change is for a manual one. */
  perfil: string | null;
  usado: boolean;
  /** A colour change by hand at a layer (M600), not a filament the machine has loaded. */
  manual?: boolean;
};

export type Info3mf = {
  /** Printer profile the project is set up for ("Anycubic Kobra X 0.4 nozzle"); null in a plain 3MF. */
  impresora: string | null;
  filamentos: Filamento[];
};

// ---------------------------------------------------------------------------
// Zip
// ---------------------------------------------------------------------------

/** Entries of a zip by name, each inflated only when asked for. Handles zip64 sizes and offsets. */
export function entradasZip(buf: Buffer): Map<string, () => Buffer> {
  const out = new Map<string, () => Buffer>();
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      fin = i;
      break;
    }
  }
  if (fin < 0) return out;

  let total = buf.readUInt16LE(fin + 10);
  let inicio = buf.readUInt32LE(fin + 16);
  if (inicio === 0xffffffff || total === 0xffff) {
    // Zip64: the locator sits right before the end record and points at the zip64 end record.
    const loc = fin - 20;
    if (loc >= 0 && buf.readUInt32LE(loc) === 0x07064b50) {
      const rec = Number(buf.readBigUInt64LE(loc + 8));
      if (rec >= 0 && rec + 56 <= buf.length && buf.readUInt32LE(rec) === 0x06064b50) {
        total = Number(buf.readBigUInt64LE(rec + 32));
        inicio = Number(buf.readBigUInt64LE(rec + 48));
      }
    }
  }

  let p = inicio;
  for (let k = 0; k < total && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; k++) {
    const metodo = buf.readUInt16LE(p + 10);
    let comprimido = buf.readUInt32LE(p + 20);
    let tamano = buf.readUInt32LE(p + 24);
    const largoNombre = buf.readUInt16LE(p + 28);
    const largoExtra = buf.readUInt16LE(p + 30);
    const largoComentario = buf.readUInt16LE(p + 32);
    let local = buf.readUInt32LE(p + 42);
    const nombre = buf.toString('utf8', p + 46, p + 46 + largoNombre);

    // Zip64 extra field: the 64-bit values, only for the ones marked 0xffffffff, in this order.
    let e = p + 46 + largoNombre;
    const finExtra = e + largoExtra;
    while (e + 4 <= finExtra) {
      const id = buf.readUInt16LE(e);
      const largo = buf.readUInt16LE(e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (tamano === 0xffffffff) {
          tamano = Number(buf.readBigUInt64LE(q));
          q += 8;
        }
        if (comprimido === 0xffffffff) {
          comprimido = Number(buf.readBigUInt64LE(q));
          q += 8;
        }
        if (local === 0xffffffff) local = Number(buf.readBigUInt64LE(q));
      }
      e += 4 + largo;
    }

    const datosLocal = () => {
      if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`zip: entrada rota ${nombre}`);
      const desde = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const crudo = buf.subarray(desde, desde + comprimido);
      if (metodo === 0) return crudo;
      if (metodo === 8) return inflateRawSync(crudo);
      throw new Error(`zip: método ${metodo} no soportado en ${nombre}`);
    };
    out.set(nombre, datosLocal);
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Painted colours
// ---------------------------------------------------------------------------

/**
 * The colour states in one triangle's paint_color (PrusaSlicer's and Bambu's
 * TriangleSelector serialisation): hex nibbles written back to front, each
 * triangle as 2 bits of split sides (then 2 of special side and its children)
 * or, for a leaf, its state — 2 bits, or 0b11 and 4 more bits for state 3 and up.
 * State 0 = the part's own filament; state n = filament n.
 */
export function estadosPintados(codigo: string): Set<number> {
  const bits: number[] = [];
  for (let i = codigo.length - 1; i >= 0; i--) {
    const v = parseInt(codigo[i], 16);
    if (Number.isNaN(v)) return new Set();
    bits.push(v & 1, (v >> 1) & 1, (v >> 2) & 1, (v >> 3) & 1);
  }
  const estados = new Set<number>();
  let i = 0;
  const leer = (n: number): number | null => {
    if (i + n > bits.length) return null;
    let v = 0;
    for (let k = 0; k < n; k++) v |= bits[i + k] << k;
    i += n;
    return v;
  };
  // Iterative, with a count of triangles still to read: a deep split cannot overflow the stack.
  let pendientes = 1;
  while (pendientes > 0) {
    pendientes--;
    const lados = leer(2);
    if (lados === null) break;
    if (lados) {
      if (leer(2) === null) break;
      pendientes += lados + 1;
    } else {
      let estado = leer(2);
      if (estado === null) break;
      if (estado === 3) {
        const resto = leer(4);
        if (resto === null) break;
        estado = 3 + resto;
      }
      estados.add(estado);
    }
  }
  return estados;
}

// ---------------------------------------------------------------------------
// Which filaments the model uses
// ---------------------------------------------------------------------------

function extrusorEn(texto: string): number {
  return Number(/<metadata\s+key="extruder"\s+value="(\d+)"/.exec(texto)?.[1] ?? 0);
}

/**
 * Extruder of every object and part in model_settings.config. A part with
 * extruder 0 or none takes its object's; a negative part, support blocker or
 * enforcer prints nothing, so it maps to 0.
 */
function extrusoresDeAjustes(xml: string | null): { objetos: Map<number, number>; partes: Map<number, number> } {
  const objetos = new Map<number, number>();
  const partes = new Map<number, number>();
  if (!xml) return { objetos, partes };
  for (const o of xml.matchAll(/<object\s+id="(\d+)"[^>]*>([\s\S]*?)<\/object>/g)) {
    const cuerpo = o[2];
    const propio = extrusorEn(cuerpo.split(/<part\b/)[0]) || 1;
    objetos.set(Number(o[1]), propio);
    for (const p of cuerpo.matchAll(/<part\s+id="(\d+)"([^>]*)>([\s\S]*?)<\/part>/g)) {
      const subtipo = /subtype="([^"]*)"/.exec(p[2])?.[1] ?? 'normal_part';
      const imprime = subtipo === 'normal_part' || subtipo === 'modifier_part';
      partes.set(Number(p[1]), imprime ? extrusorEn(p[3]) || propio : 0);
    }
  }
  return { objetos, partes };
}

/** Every `<object …>…</object>` in a model file, found with indexOf: the files can be many MB. */
function* objetos(xml: string): Generator<{ id: number; cuerpo: string }> {
  let desde = 0;
  for (;;) {
    const a = xml.indexOf('<object', desde);
    if (a < 0) return;
    const finEtiqueta = xml.indexOf('>', a);
    const b = xml.indexOf('</object>', finEtiqueta);
    if (finEtiqueta < 0 || b < 0) return;
    const id = Number(/\bid="(\d+)"/.exec(xml.slice(a, finEtiqueta))?.[1] ?? NaN);
    yield { id, cuerpo: xml.slice(finEtiqueta + 1, b) };
    desde = b + 9;
  }
}

function contar(texto: string, aguja: string): number {
  let n = 0;
  for (let i = texto.indexOf(aguja); i >= 0; i = texto.indexOf(aguja, i + aguja.length)) n++;
  return n;
}

/** Filaments the meshes print with: their part's, plus every colour painted on them. */
function extrusoresUsados(ajustes: string | null, modelos: string[]): Set<number> {
  const { objetos: porObjeto, partes } = extrusoresDeAjustes(ajustes);
  const padre = new Map<number, number>();
  const mallas: { id: number; cuerpo: string }[] = [];
  for (const xml of modelos) {
    for (const o of objetos(xml)) {
      for (const c of o.cuerpo.matchAll(/<component\b[^>]*\bobjectid="(\d+)"/g)) padre.set(Number(c[1]), o.id);
      if (o.cuerpo.includes('<mesh')) mallas.push(o);
    }
  }

  const usados = new Set<number>();
  for (const { id, cuerpo } of mallas) {
    const base = partes.get(id) ?? porObjeto.get(id) ?? porObjeto.get(padre.get(id) ?? -1) ?? 1;
    const triangulos = contar(cuerpo, '<triangle ');
    let pintados = 0;
    const codigos = new Set<string>();
    for (const m of cuerpo.matchAll(/\b(?:paint_color|slic3rpe:mmu_segmentation)="([0-9A-Fa-f]+)"/g)) {
      pintados++;
      codigos.add(m[1]);
    }
    if (base && triangulos > pintados) usados.add(base);
    for (const codigo of codigos) {
      for (const e of estadosPintados(codigo)) {
        if (e > 0) usados.add(e);
        else if (base) usados.add(base);
      }
    }
  }
  return usados;
}

/** Filaments a sliced plate reports having used, when the project was sliced before saving. */
function usadosAlRebanar(xml: string | null): Set<number> {
  const usados = new Set<number>();
  if (!xml) return usados;
  for (const f of xml.matchAll(/<filament\b([^>]*)\/?>/g)) {
    const id = Number(/\bid="(\d+)"/.exec(f[1])?.[1] ?? 0);
    const metros = Number(/\bused_m="([\d.]+)"/.exec(f[1])?.[1] ?? 1);
    if (id && metros > 0) usados.add(id);
  }
  return usados;
}

function hexValido(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const m = /^#?([0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(s.trim());
  return m ? `#${m[1].toUpperCase()}` : null;
}

function texto(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null;
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0].trim() || null;
  return null;
}

/** A 3mf's printer and filaments, with which ones the model uses; null when it cannot be read as one. */
export function leer3mf(buf: Buffer): Info3mf | null {
  let zip: Map<string, () => Buffer>;
  try {
    zip = entradasZip(buf);
  } catch {
    return null;
  }
  if (!zip.size) return null;
  const leer = (nombre: string): string | null => {
    const clave = [...zip.keys()].find((k) => k.toLowerCase() === nombre.toLowerCase());
    if (!clave) return null;
    try {
      return zip.get(clave)!().toString('utf8');
    } catch {
      return null;
    }
  };
  const modelos = [...zip.keys()]
    .filter((k) => k.toLowerCase().endsWith('.model'))
    .map((k) => leer(k))
    .filter((t): t is string => t !== null);

  let ajustes: Record<string, unknown> | null = null;
  try {
    const crudo = leer('Metadata/project_settings.config');
    ajustes = crudo ? (JSON.parse(crudo) as Record<string, unknown>) : null;
  } catch {
    ajustes = null;
  }

  if (ajustes && Array.isArray(ajustes.filament_colour)) {
    const colores = ajustes.filament_colour as unknown[];
    const tipos = Array.isArray(ajustes.filament_type) ? (ajustes.filament_type as unknown[]) : [];
    const perfiles = Array.isArray(ajustes.filament_settings_id) ? (ajustes.filament_settings_id as unknown[]) : [];

    const rebanado = usadosAlRebanar(leer('Metadata/slice_info.config'));
    const usados = rebanado.size ? rebanado : extrusoresUsados(leer('Metadata/model_settings.config'), modelos);

    // Changes at a layer: a tool change prints with that filament; a colour change (M600) is a spool swapped by hand.
    const manuales: Filamento[] = [];
    const porCapa = leer('Metadata/custom_gcode_per_layer.xml');
    for (const l of porCapa?.matchAll(/<layer\b([^>]*)\/?>/g) ?? []) {
      const tipo = Number(/\btype="(\d+)"/.exec(l[1])?.[1] ?? -1);
      const extrusor = Number(/\bextruder="(\d+)"/.exec(l[1])?.[1] ?? 0);
      if (tipo === 2 && extrusor) usados.add(extrusor);
      if (tipo === 0) {
        const z = /\btop_z="([\d.]+)"/.exec(l[1])?.[1];
        manuales.push({
          n: colores.length + manuales.length + 1,
          hex: hexValido(/\bcolor="([^"]*)"/.exec(l[1])?.[1]),
          tipo: null,
          perfil: z ? `Cambio a mano en ${Number(Number(z).toFixed(2))} mm` : 'Cambio a mano',
          usado: true,
          manual: true
        });
      }
    }
    if (!usados.size && colores.length) usados.add(1);

    return {
      impresora: texto(ajustes.printer_settings_id) ?? texto(ajustes.printer_model),
      filamentos: [
        ...colores.map((c, i) => ({
          n: i + 1,
          hex: hexValido(c),
          tipo: texto(tipos[i]),
          perfil: texto(perfiles[i]),
          usado: usados.has(i + 1)
        })),
        ...manuales
      ]
    };
  }

  // A plain 3MF: one colour per filament, in its colour groups or base materials.
  const filamentos: Filamento[] = [];
  for (const xml of modelos) {
    for (const m of xml.matchAll(/<(?:\w+:)?(?:color\s+color|base\b[^>]*?displaycolor)="([^"]+)"/g)) {
      const hex = hexValido(m[1]);
      if (hex) filamentos.push({ n: filamentos.length + 1, hex, tipo: null, perfil: null, usado: true });
    }
  }
  return { impresora: null, filamentos };
}
