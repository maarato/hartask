import { getDb } from '@/lib/db/client';
import { agregarLinea, cantidad, crearInsumo, type Insumo, listarInsumos, nombreInsumo } from '@/lib/micho/costos';
import { listarMaquinas, type Maquina, obtenerMaquina, type TipoMaquina } from '@/lib/micho/maquinas';

/**
 * Cost calculator: what one piece costs from a print or a laser job, before
 * (or without) the product existing. A job — una tanda — is one run of the
 * machine: the material it uses, how long it takes and how many pieces come
 * out of it. Packaging, parts and labour are per piece. Everything ends up
 * per piece, the same shape as a product's costing, so a result can be saved
 * as one.
 *
 * `calcular` has no database access and is tested on its own; the rest reads
 * and writes the settings and machine hour costs it needs. Nothing here
 * guesses a price: what is unknown stays null, counts as zero and is listed
 * in `faltan`.
 */

export const PESTANAS = { '3d': 'Impresión 3D', laser: 'Láser' } as const;
export type Pestana = keyof typeof PESTANAS;

export function tiposDe(p: Pestana): TipoMaquina[] {
  return p === '3d' ? ['Impresora 3D'] : ['Láser diodo', 'Láser fibra', 'Láser CO2'];
}

/** Material rows the form offers per job: four for a printer with AMS, two for a laser. */
export const FILAS_MATERIAL: Record<Pestana, number> = { '3d': 4, laser: 2 };
export const FILAS_EXTRA = 3;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type Ajustes = {
  /** MXN per kWh, from the electricity bill. */
  precioKwh: number | null;
  /** Share of jobs that fail and are thrown away, as a percentage. */
  fallas3d: number | null;
  fallasLaser: number | null;
  /** Offcut lost around a laser piece measured by size, as a percentage. */
  mermaLaser: number | null;
};

const CLAVES: Record<keyof Ajustes, string> = {
  precioKwh: 'precio_kwh',
  fallas3d: 'fallas_3d_pct',
  fallasLaser: 'fallas_laser_pct',
  mermaLaser: 'merma_laser_pct'
};

/** micho_config key holding the id of the labour supply. */
const CLAVE_MANO_OBRA = 'insumo_mano_obra';

function leerConfig(clave: string): string | null {
  const fila = getDb().prepare(`SELECT valor FROM micho_config WHERE clave = ?`).get(clave) as
    | { valor: string | null }
    | undefined;
  return fila?.valor ?? null;
}

function escribirConfig(clave: string, valor: string | null): void {
  getDb()
    .prepare(
      `INSERT INTO micho_config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`
    )
    .run(clave, valor);
}

export function ajustes(): Ajustes {
  const leer = (k: keyof Ajustes) => {
    const v = leerConfig(CLAVES[k]);
    const n = v === null ? NaN : Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    precioKwh: leer('precioKwh'),
    fallas3d: leer('fallas3d'),
    fallasLaser: leer('fallasLaser'),
    mermaLaser: leer('mermaLaser')
  };
}

/** Saves the settings; a new kWh price changes every machine's hour cost, so their supplies follow. */
export function guardarAjustes(a: Ajustes): void {
  const db = getDb();
  db.transaction(() => {
    for (const k of Object.keys(CLAVES) as (keyof Ajustes)[]) {
      escribirConfig(CLAVES[k], a[k] === null ? null : String(a[k]));
    }
    for (const m of listarMaquinas()) sincronizarHora(m, a.precioKwh);
  })();
}

// ---------------------------------------------------------------------------
// Labour: a supply of its own, so it can be a line in any product's costing
// ---------------------------------------------------------------------------

export function insumoManoObra(): Insumo | null {
  const id = Number(leerConfig(CLAVE_MANO_OBRA));
  if (!id) return null;
  return (getDb().prepare(`SELECT * FROM micho_insumos WHERE id = ?`).get(id) as Insumo | undefined) ?? null;
}

/** The labour supply, created (with no price) or adopted by name the first time it is needed. */
function asegurarManoObra(): Insumo {
  const actual = insumoManoObra();
  if (actual) return actual;
  const db = getDb();
  const existente = db
    .prepare(`SELECT * FROM micho_insumos WHERE nombre = 'Mano de obra' AND marca = ''`)
    .get() as Insumo | undefined;
  const insumo =
    existente ??
    crearInsumo({
      nombre: 'Mano de obra',
      tipo: 'Mano de obra',
      unidad: 'h',
      notas: 'Lo que vale una hora de tu trabajo: post-proceso, armado, empaque. Se pone desde la Calculadora.'
    });
  escribirConfig(CLAVE_MANO_OBRA, String(insumo.id));
  return insumo;
}

/** MXN per hour of labour; null clears the price but keeps the supply its lines point at. */
export function fijarManoObra(precioHora: number | null): void {
  if (precioHora === null && !insumoManoObra()) return;
  const id = asegurarManoObra().id;
  getDb()
    .prepare(
      `UPDATE micho_insumos SET precio = ?, precio_compra = ?, presentacion = 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`
    )
    .run(precioHora, precioHora, id);
}

// ---------------------------------------------------------------------------
// Machine hour cost
// ---------------------------------------------------------------------------

export type DatosCostoMaquina = Pick<Maquina, 'potencia_w' | 'precio_compra' | 'vida_horas' | 'refacciones_hora'>;

export type CostoHora = {
  /** Electricity: watts ÷ 1000 × price of the kWh. */
  luz: number | null;
  /** Wear: what the machine cost ÷ the hours it is paid back over. */
  desgaste: number | null;
  refacciones: number | null;
  /** Sum of the parts that are known; null when none is. */
  total: number | null;
  /** What is still missing for the whole cost, in words. */
  faltan: string[];
};

const FALTA_KWH = 'precio del kWh';

export function costoHora(m: DatosCostoMaquina, precioKwh: number | null): CostoHora {
  const faltan: string[] = [];
  if (m.potencia_w === null) faltan.push('consumo en watts');
  else if (precioKwh === null) faltan.push(FALTA_KWH);
  if (m.precio_compra === null) faltan.push('lo que costó');
  if (!m.vida_horas) faltan.push('horas de vida');
  if (m.refacciones_hora === null) faltan.push('refacciones por hora');

  const luz = m.potencia_w !== null && precioKwh !== null ? (m.potencia_w / 1000) * precioKwh : null;
  const desgaste = m.precio_compra !== null && m.vida_horas ? m.precio_compra / m.vida_horas : null;
  const refacciones = m.refacciones_hora;
  const partes = [luz, desgaste, refacciones].filter((p): p is number => p !== null);
  return { luz, desgaste, refacciones, total: partes.length ? partes.reduce((s, p) => s + p, 0) : null, faltan };
}

/** Keeps a machine's hour supply priced at its current hour cost. */
function sincronizarHora(m: Maquina, precioKwh: number | null): void {
  if (!m.insumo_hora_id) return;
  const total = costoHora(m, precioKwh).total;
  getDb()
    .prepare(
      `UPDATE micho_insumos SET precio = ?, precio_compra = ?, presentacion = 1, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`
    )
    .run(total, total, m.insumo_hora_id);
}

export function guardarCostoMaquina(id: number, d: DatosCostoMaquina): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare(
      `UPDATE micho_maquinas SET potencia_w = ?, precio_compra = ?, vida_horas = ?, refacciones_hora = ?,
              updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(d.potencia_w, d.precio_compra, d.vida_horas, d.refacciones_hora, id);
    const m = db.prepare(`SELECT * FROM micho_maquinas WHERE id = ?`).get(id) as Maquina | undefined;
    if (m) sincronizarHora(m, ajustes().precioKwh);
  })();
}

/**
 * The Máquina supply carrying this machine's hour cost into product costings:
 * "Hora Bambu Lab A1", in hours. Created the first time a result is saved to a
 * product, so /insumos is not filled with machines nobody costs with.
 */
function asegurarInsumoHora(m: Maquina): number {
  const db = getDb();
  let id = m.insumo_hora_id;
  if (!id) {
    const nombre = `Hora ${m.nombre}`;
    const existente = db.prepare(`SELECT id FROM micho_insumos WHERE nombre = ? AND marca = ''`).get(nombre) as
      | { id: number }
      | undefined;
    id =
      existente?.id ??
      crearInsumo({
        nombre,
        tipo: 'Máquina',
        unidad: 'h',
        notas: 'Costo por hora de la máquina: se calcula solo desde Máquinas (luz, desgaste y refacciones).'
      }).id;
    db.prepare(`UPDATE micho_maquinas SET insumo_hora_id = ? WHERE id = ?`).run(id, m.id);
  }
  sincronizarHora({ ...m, insumo_hora_id: id }, ajustes().precioKwh);
  return id;
}

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

export type LineaEntrada = { insumoId: number; cantidad: number; color: string | null };

export type Entrada = {
  pestana: Pestana;
  /** Machine slug. */
  maquina: string | null;
  /** Machine time for the whole job, in hours. */
  horas: number;
  /** Pieces that come out of the job, at least 1. */
  piezas: number;
  /** What the whole job uses, in each supply's unit. */
  materiales: LineaEntrada[];
  /** Laser only: material counted from the piece's size on a sheet, per piece. */
  area: {
    insumoId: number;
    pieza: [number, number];
    /** Sheet size in cm; null takes it from the supply's unit ("hoja 30×30 cm"). */
    hoja: [number, number] | null;
    mermaPct: number;
    color: string | null;
  } | null;
  /** Per piece: packaging, magnets, rings... */
  extras: LineaEntrada[];
  /** Labour per piece, in minutes. */
  manoObraMin: number;
  fallasPct: number;
};

export type Params = Record<string, string | string[] | undefined>;

function valor(p: Params, k: string): string | null {
  const v = p[k];
  const s = Array.isArray(v) ? v[0] : v;
  return s && s.trim() ? s.trim() : null;
}

/** "0,5" or "0.5"; null for anything that is not a number. */
export function aNumero(s: string | null | undefined): number | null {
  if (!s || !s.trim()) return null;
  const n = Number(s.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function positivo(p: Params, k: string): number {
  const n = aNumero(valor(p, k));
  return n !== null && n > 0 ? n : 0;
}

function lineas(p: Params, insumo: string, cant: string, color: string | null, filas: number): LineaEntrada[] {
  const out: LineaEntrada[] = [];
  for (let i = 1; i <= filas; i++) {
    const insumoId = Number(valor(p, `${insumo}${i}`));
    const c = positivo(p, `${cant}${i}`);
    if (insumoId && c) out.push({ insumoId, cantidad: c, color: color ? valor(p, `${color}${i}`) : null });
  }
  return out;
}

/**
 * Reads the calculator's query string. A percentage that is absent takes its
 * default from the settings; one that was cleared means 0.
 */
export function leerEntrada(p: Params, a: Ajustes): Entrada {
  const pestana: Pestana = valor(p, 't') === 'laser' ? 'laser' : '3d';
  const horas = positivo(p, 'h') + positivo(p, 'min') / 60 + positivo(p, 's') / 3600;
  const piezas = Math.max(1, Math.round(positivo(p, 'n')));
  const fallasPorDefecto = (pestana === '3d' ? a.fallas3d : a.fallasLaser) ?? 0;

  let area: Entrada['area'] = null;
  const areaInsumo = Number(valor(p, 'am'));
  const pa = positivo(p, 'pa');
  const pb = positivo(p, 'pb');
  if (pestana === 'laser' && areaInsumo && pa && pb) {
    const ha = positivo(p, 'ha');
    const hb = positivo(p, 'hb');
    area = {
      insumoId: areaInsumo,
      pieza: [pa, pb],
      hoja: ha && hb ? [ha, hb] : null,
      mermaPct: p.mm === undefined ? a.mermaLaser ?? 0 : positivo(p, 'mm'),
      color: valor(p, 'ac')
    };
  }

  return {
    pestana,
    maquina: valor(p, 'm'),
    horas,
    piezas,
    materiales: lineas(p, 'mat', 'cant', 'col', FILAS_MATERIAL[pestana]),
    area,
    extras: lineas(p, 'ex', 'exc', null, FILAS_EXTRA),
    manoObraMin: positivo(p, 'mo'),
    fallasPct: p.f === undefined ? fallasPorDefecto : positivo(p, 'f')
  };
}

/** Whether the form has anything to cost yet. */
export function hayAlgo(e: Entrada): boolean {
  return e.horas > 0 || e.materiales.length > 0 || e.area !== null || e.extras.length > 0 || e.manoObraMin > 0;
}

/** "hoja 30×30 cm" → [30, 30]; "hoja 600x400 mm" → [60, 40]; null when the unit has no size. */
export function medidaHoja(unidad: string): [number, number] | null {
  const m = /(\d+(?:[.,]\d+)?)\s*[×xX*]\s*(\d+(?:[.,]\d+)?)\s*(mm|cm)?/.exec(unidad);
  if (!m) return null;
  const f = m[3] === 'mm' ? 0.1 : 1;
  return [aNumero(m[1])! * f, aNumero(m[2])! * f];
}

// ---------------------------------------------------------------------------
// The maths
// ---------------------------------------------------------------------------

export type InsumoCalculo = Pick<Insumo, 'id' | 'nombre' | 'marca' | 'tipo' | 'unidad' | 'precio'>;

export type DatosCalculo = {
  insumos: Map<number, InsumoCalculo>;
  maquina: (Pick<Maquina, 'nombre' | 'insumo_hora_id'> & { costo: CostoHora }) | null;
  manoObra: Pick<Insumo, 'id' | 'precio'> | null;
};

export type Grupo = 'material' | 'maquina' | 'fallas' | 'extra' | 'mano';

export type Renglon = {
  grupo: Grupo;
  concepto: string;
  color: string | null;
  /** How it was counted: "45 g ÷ 3 pz × $0.35". */
  detalle: string;
  /** Null when its price is unknown. */
  porPieza: number | null;
};

/** One line of a product's costing; insumoId is null while the supply does not exist yet. */
export type LineaProducto = { insumoId: number | null; cantidad: number; color: string | null; nota: string | null };

export type Resultado = {
  renglones: Renglon[];
  /** Sum of what has a price. */
  porPieza: number;
  tanda: number;
  /** False when something has no price: the total is then a floor. */
  completo: boolean;
  faltan: string[];
  /** The same cost as a product's supply lines, per piece, failures folded into the quantities. */
  lineas: LineaProducto[];
};

const MXN = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 2 });
const peso = (n: number) => MXN.format(n);

export function calcular(e: Entrada, d: DatosCalculo): Resultado {
  const renglones: Renglon[] = [];
  const lineasProducto: LineaProducto[] = [];
  const faltan = new Set<string>();
  const fallas = e.fallasPct / 100;
  const pz = e.piezas;
  const porTanda = pz > 1 ? ` ÷ ${pz} pz` : '';
  const nota =
    ['calculadora', pz > 1 ? `tanda de ${pz} pz` : null, fallas ? `+${cantidad(e.fallasPct)}% fallas` : null]
      .filter(Boolean)
      .join(' · ');

  const conPrecio = (i: InsumoCalculo, cant: number) => {
    if (i.precio === null) faltan.add(`precio de ${nombreInsumo(i)}`);
    return i.precio === null ? null : cant * i.precio;
  };
  const precioTexto = (i: InsumoCalculo) => (i.precio === null ? 'sin precio' : `${peso(i.precio)}/${i.unidad}`);

  // Material of the job, shared among its pieces.
  for (const l of e.materiales) {
    const i = d.insumos.get(l.insumoId);
    if (!i) continue;
    const cant = l.cantidad / pz;
    renglones.push({
      grupo: 'material',
      concepto: nombreInsumo(i),
      color: l.color,
      detalle: `${cantidad(l.cantidad)} ${i.unidad}${porTanda} × ${precioTexto(i)}`,
      porPieza: conPrecio(i, cant)
    });
    lineasProducto.push({ insumoId: i.id, cantidad: cant * (1 + fallas), color: l.color, nota });
  }

  // Laser material by the piece's size on a sheet, already per piece.
  if (e.area) {
    const i = d.insumos.get(e.area.insumoId);
    const hoja = e.area.hoja ?? (i ? medidaHoja(i.unidad) : null);
    if (i && !hoja) faltan.add(`medida de la hoja de ${nombreInsumo(i)}`);
    if (i && hoja) {
      const [a, b] = e.area.pieza;
      const cant = ((a * b) / (hoja[0] * hoja[1])) * (1 + e.area.mermaPct / 100);
      const merma = e.area.mermaPct ? ` + ${cantidad(e.area.mermaPct)}% merma` : '';
      renglones.push({
        grupo: 'material',
        concepto: nombreInsumo(i),
        color: e.area.color,
        detalle: `pieza ${cantidad(a)}×${cantidad(b)} cm de hoja ${cantidad(hoja[0])}×${cantidad(hoja[1])}${merma} = ${cantidad(cant)} × ${i.precio === null ? 'sin precio' : peso(i.precio)}`,
        porPieza: conPrecio(i, cant)
      });
      lineasProducto.push({
        insumoId: i.id,
        cantidad: cant * (1 + fallas),
        color: e.area.color,
        nota: `${nota} · pieza ${cantidad(a)}×${cantidad(b)} cm${merma}`
      });
    }
  }

  // Machine time, shared among the job's pieces.
  if (e.horas > 0) {
    const horas = e.horas / pz;
    const m = d.maquina;
    if (!m) faltan.add('elegir la máquina');
    else {
      // Nothing known says it in one go; the kWh price is the workshop's, not the machine's.
      const propios = m.costo.faltan.filter((f) => f !== FALTA_KWH);
      if (m.costo.total === null) faltan.add(`costo por hora de ${m.nombre}`);
      else if (propios.length) faltan.add(`${propios.join(', ')} de ${m.nombre}`);
      if (m.costo.faltan.includes(FALTA_KWH)) faltan.add(FALTA_KWH);
    }
    const total = m?.costo.total ?? null;
    renglones.push({
      grupo: 'maquina',
      concepto: m ? m.nombre : 'Tiempo de máquina',
      color: null,
      detalle: `${duracion(e.horas)}${porTanda} × ${total === null ? 'sin costo por hora' : `${peso(total)}/h`}`,
      porPieza: total === null ? null : horas * total
    });
    lineasProducto.push({ insumoId: m?.insumo_hora_id ?? null, cantidad: horas * (1 + fallas), color: null, nota });
  }

  // Failed jobs: their material and machine time are paid by the good ones.
  const base = renglones.reduce((s, r) => s + (r.porPieza ?? 0), 0);
  if (fallas > 0 && renglones.length) {
    renglones.push({
      grupo: 'fallas',
      concepto: `Fallas (${cantidad(e.fallasPct)}%)`,
      color: null,
      detalle: 'sobre material y máquina',
      porPieza: base * fallas
    });
  }

  for (const l of e.extras) {
    const i = d.insumos.get(l.insumoId);
    if (!i) continue;
    renglones.push({
      grupo: 'extra',
      concepto: nombreInsumo(i),
      color: null,
      detalle: `${cantidad(l.cantidad)} ${i.unidad} × ${precioTexto(i)}`,
      porPieza: conPrecio(i, l.cantidad)
    });
    lineasProducto.push({ insumoId: i.id, cantidad: l.cantidad, color: null, nota: 'calculadora' });
  }

  if (e.manoObraMin > 0) {
    const precio = d.manoObra?.precio ?? null;
    if (precio === null) faltan.add('precio de la mano de obra');
    renglones.push({
      grupo: 'mano',
      concepto: 'Mano de obra',
      color: null,
      detalle: `${cantidad(e.manoObraMin)} min × ${precio === null ? 'sin precio' : `${peso(precio)}/h`}`,
      porPieza: precio === null ? null : (e.manoObraMin / 60) * precio
    });
    lineasProducto.push({ insumoId: d.manoObra?.id ?? null, cantidad: e.manoObraMin / 60, color: null, nota: 'calculadora' });
  }

  const porPieza = renglones.reduce((s, r) => s + (r.porPieza ?? 0), 0);
  return {
    renglones,
    porPieza,
    tanda: porPieza * pz,
    completo: faltan.size === 0 && renglones.every((r) => r.porPieza !== null),
    faltan: [...faltan],
    lineas: lineasProducto
  };
}

/** 2.5 → "2 h 30 min"; under an hour keeps the seconds a laser job is timed in: "6 min 30 s". */
export function duracion(horas: number): string {
  const seg = Math.round(horas * 3600);
  if (seg < 3600) {
    const min = Math.floor(seg / 60);
    const s = seg % 60;
    return [min ? `${min} min` : null, s || !min ? `${s} s` : null].filter(Boolean).join(' ');
  }
  const totalMin = Math.round(seg / 60);
  const h = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return min ? `${h} h ${min} min` : `${h} h`;
}

// ---------------------------------------------------------------------------
// Reading what the maths needs, and saving a result to a product
// ---------------------------------------------------------------------------

export function datosCalculo(e: Entrada): DatosCalculo {
  const a = ajustes();
  const m = e.maquina ? obtenerMaquina(e.maquina) : null;
  const mano = insumoManoObra();
  return {
    insumos: new Map(listarInsumos().map((i) => [i.id, i])),
    maquina: m
      ? { nombre: m.apodo ?? m.nombre, insumo_hora_id: m.insumo_hora_id, costo: costoHora(m, a.precioKwh) }
      : null,
    manoObra: mano ? { id: mano.id, precio: mano.precio } : null
  };
}

/**
 * Writes the result as the product's costing, per piece: material and machine
 * time with the failures folded in, extras and labour as they are. The machine
 * hour and labour supplies are created the first time they are needed.
 * `reemplazar` drops the lines the product had; otherwise they are added to.
 */
export function guardarEnProducto(slug: string, e: Entrada, reemplazar: boolean): Resultado {
  const db = getDb();
  return db.transaction((): Resultado => {
    const m = e.maquina ? obtenerMaquina(e.maquina) : null;
    if (m && e.horas > 0) asegurarInsumoHora(m);
    if (e.manoObraMin > 0) asegurarManoObra();
    const r = calcular(e, datosCalculo(e));
    if (reemplazar) db.prepare(`DELETE FROM micho_producto_insumos WHERE slug = ?`).run(slug);
    for (const l of r.lineas) {
      if (l.insumoId) agregarLinea(slug, { insumoId: l.insumoId, cantidad: l.cantidad, color: l.color, nota: l.nota });
    }
    return r;
  })();
}
