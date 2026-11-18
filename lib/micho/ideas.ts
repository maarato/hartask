import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { projectRootPath } from '@/lib/hartask/config';
import { IMAGENES } from '@/lib/micho/catalogo';

/**
 * Product ideas live in `_docs/IDEAS.md`: one checklist item per idea
 * (`- [ ] Idea — técnica — referencia — nota`) under `##` sections, sometimes
 * gathered under a bold line (`**Gaming** (`Referencias 3D/Gaming/`)`). The
 * markdown stays the source of truth, as PRODUCTOS.md does for products: this
 * module reads it, adds ideas, ticks them closed, and finds the reference
 * images the items name under `4 Ideas/`.
 */

export type Idea = {
  /** Hash of the item's line: stable while the line does not change. */
  id: string;
  /** `[x]`: it became a product or was dropped. */
  cerrada: boolean;
  titulo: string;
  /** What follows a bold title on its part of the line ("(en espera)"). */
  subtitulo: string | null;
  tecnica: string | null;
  /** The rest of the line after title and technique, as markdown. */
  resto: string;
  /** Indented lines under the item (sub-bullets), as markdown. */
  detalle: string;
  /** From the item itself or from its section ("Ideas agregadas el …"). */
  fecha: string | null;
  seccion: string;
  grupo: string | null;
  /** Project-relative paths of the reference images it names, for /api/micho/archivo. */
  imagenes: string[];
};

export type GrupoIdeas = { titulo: string | null; nota: string | null; ideas: Idea[] };

export type SeccionIdeas = {
  titulo: string;
  /** The title without its folders and parenthesis: "De la biblioteca". */
  nombre: string;
  ancla: string;
  fecha: string | null;
  grupos: GrupoIdeas[];
  /** Lines in the section that are not ideas: quotes, plain bullets, remarks. */
  notas: string;
};

const ITEM = /^- \[( |x|X)\] (.*)$/;
const SECCION = /^##\s+(.+)$/;
/** A line that is only a bold label, maybe followed by a folder or a remark. */
const GRUPO = /^\*\*([^*]+)\*\*(.*)$/;
const FECHA = /\b(\d{4}-\d{2}-\d{2})\b/;
/** A second part of the line short and plain enough to be the technique. */
const TECNICA =
  /(^|[^a-z])(3d|l[áa]ser|fibra|termoform|vase|multicolor|electr[óo]nica|mdf|litofan|resina|madera|acr[íi]lico|vinil|yeso|por definir)/i;

function rutaIdeas(): string {
  return join(projectRootPath(), '_docs', 'IDEAS.md');
}

export function idDe(linea: string): string {
  return createHash('sha1').update(linea.trim()).digest('hex').slice(0, 12);
}

/** Strips the markdown a title may carry: code spans, bold, links. */
function limpiar(s: string): string {
  return s
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim();
}

function codigos(s: string): string[] {
  return [...s.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
}

export function anclaDe(s: string): string {
  return limpiar(s)
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

// ---------------------------------------------------------------------------
// Reference images
// ---------------------------------------------------------------------------

/** Where reference images live. `Biblioteca 3D/` is left out: hundreds of zips on a slow disk. */
const RAICES_IMAGENES = ['Referencias 3D', 'Referencias Laser', 'Exhibidores MDF'];
const MAX_PROFUNDIDAD = 4;
const MAX_INDICE = 3000;
const VIGENCIA_MS = 60_000;

let cacheIndice: { raiz: string; at: number; imagenes: string[] } | null = null;

/** Every image under the reference folders, relative to `4 Ideas/`, forward slashes. */
function indiceImagenes(): string[] {
  const raiz = projectRootPath();
  if (cacheIndice && cacheIndice.raiz === raiz && Date.now() - cacheIndice.at < VIGENCIA_MS) return cacheIndice.imagenes;
  const base = join(raiz, '4 Ideas');
  const out: string[] = [];
  const recorrer = (rel: string, nivel: number) => {
    let entradas;
    try {
      entradas = readdirSync(join(base, rel), { withFileTypes: true });
    } catch {
      return;
    }
    entradas.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entradas) {
      if (out.length >= MAX_INDICE) return;
      const hijo = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (nivel < MAX_PROFUNDIDAD) recorrer(hijo, nivel + 1);
      } else if (IMAGENES.has(extname(e.name).toLowerCase())) {
        out.push(hijo);
      }
    }
  };
  for (const r of RAICES_IMAGENES) recorrer(r, 1);
  cacheIndice = { raiz, at: Date.now(), imagenes: out };
  return out;
}

/** For tests, and after a write that might add a folder. */
export function olvidarIndiceImagenes(): void {
  cacheIndice = null;
}

function escapar(s: string): string {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The images an item names. A code span with an image extension is a file
 * (matched by the end of its path, so `Dock Switch.jpg` under a group's folder
 * still resolves; `*` and `...` are wildcards); one without an extension is a
 * folder, whose images all count. Files under the group's or section's folder
 * win when a name repeats.
 */
export function imagenesDe(spans: string[], pistas: string[]): string[] {
  const indice = indiceImagenes();
  const minus = indice.map((r) => r.toLowerCase());
  const pistasMin = pistas.map((p) => p.replace(/^4 Ideas\//i, '').replace(/\/+$/, '').toLowerCase()).filter(Boolean);
  const encontradas: string[] = [];
  const agregar = (i: number) => {
    if (!encontradas.includes(indice[i])) encontradas.push(indice[i]);
  };

  for (const span of spans) {
    const s = span.replace(/^4 Ideas\//i, '').replace(/\/+$/, '').trim();
    if (!s) continue;
    const ext = extname(s).toLowerCase();
    if (IMAGENES.has(ext)) {
      const patron = escapar(s.toLowerCase()).replace(/\\\.\\\.\\\.|…/g, '[^/]*').replace(/\*/g, '[^/]*');
      const re = new RegExp(`(^|/)${patron}$`);
      const hits = minus.map((r, i) => (re.test(r) ? i : -1)).filter((i) => i >= 0);
      const enPista = hits.filter((i) => pistasMin.some((p) => minus[i].startsWith(`${p}/`)));
      const elegidas = enPista.length ? enPista : hits;
      // A wildcard names a family of files; a plain name names one.
      for (const i of /[*…]|\.\.\./.test(s) ? elegidas : elegidas.slice(0, 1)) agregar(i);
    } else if (!ext) {
      const carpeta = s.toLowerCase();
      minus.forEach((r, i) => {
        const dir = r.slice(0, r.lastIndexOf('/'));
        if (dir === carpeta || dir.endsWith(`/${carpeta}`)) agregar(i);
      });
    }
  }
  return encontradas.map((r) => `4 Ideas/${r}`);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

type Crudo = {
  linea: string;
  cerrada: boolean;
  texto: string;
  detalle: string[];
  seccion: SeccionIdeas;
  grupo: GrupoIdeas;
  pistas: string[];
};

/**
 * An item's text in its " — " parts: the title part, the technique when the
 * second part reads as one (short, no code, names a technique), and the rest.
 */
function dividir(texto: string): { primera: string; tecnica: string | null; resto: string[] } {
  const partes = texto.split(/\s+—\s+/);
  const segunda = partes[1]?.trim();
  const esTecnica = !!segunda && !segunda.includes('`') && segunda.length <= 60 && TECNICA.test(segunda);
  return { primera: partes[0] ?? '', tecnica: esTecnica ? segunda : null, resto: partes.slice(esTecnica ? 2 : 1) };
}

function ideaDe(c: Crudo): Idea {
  const partes = dividir(c.texto);
  let primera = partes.primera;
  let titulo: string;
  let subtitulo: string | null = null;
  const bold = /^\*\*([^*]+)\*\*(.*)$/.exec(primera.trim());
  const fechaPropia = FECHA.exec(primera)?.[1] ?? null;
  if (bold) {
    titulo = bold[1].trim();
    const extra = limpiar(bold[2]).replace(/\(\s*\d{4}-\d{2}-\d{2}\s*\)/, '').trim();
    subtitulo = extra.replace(/^\((.*)\)$/, '$1').trim() || null;
  } else {
    primera = primera.replace(/\s*\(\s*\d{4}-\d{2}-\d{2}\s*\)/, '');
    titulo = limpiar(primera);
  }

  const tecnica = partes.tecnica ? limpiar(partes.tecnica) : null;
  const resto = partes.resto.join(' — ').trim();
  const detalle = c.detalle.join('\n').replace(/^\n+|\n+$/g, '');
  // Indentation is relative to the item: strip what all detail lines share.
  const sangria = Math.min(...c.detalle.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length), 99);

  return {
    id: idDe(c.linea),
    cerrada: c.cerrada,
    titulo: titulo || '(sin nombre)',
    subtitulo,
    tecnica,
    resto,
    detalle: detalle
      .split('\n')
      .map((l) => l.slice(Math.min(sangria, /^\s*/.exec(l)![0].length)))
      .join('\n'),
    fecha: fechaPropia ?? c.seccion.fecha,
    seccion: c.seccion.titulo,
    grupo: c.grupo.titulo,
    imagenes: imagenesDe([...codigos(c.texto), ...codigos(detalle)], c.pistas)
  };
}

/** Parses IDEAS.md text. Exported for tests; the page uses `listarIdeas`. */
export function leerIdeas(md: string): SeccionIdeas[] {
  const secciones: SeccionIdeas[] = [];
  let seccion: SeccionIdeas | null = null;
  let grupo: GrupoIdeas | null = null;
  let pistasSeccion: string[] = [];
  let pistasGrupo: string[] = [];
  let actual: Crudo | null = null;
  const crudos: Crudo[] = [];
  const notas = new Map<SeccionIdeas, string[]>();

  for (const linea of md.split(/\r?\n/)) {
    const h = SECCION.exec(linea);
    if (h) {
      const titulo = h[1].trim();
      seccion = {
        titulo: limpiar(titulo),
        nombre: limpiar(titulo.replace(/`[^`]*`/g, '').replace(/\s*\(.*$/, '')) || limpiar(titulo),
        ancla: anclaDe(titulo),
        fecha: FECHA.exec(titulo)?.[1] ?? null,
        grupos: [],
        notas: ''
      };
      grupo = { titulo: null, nota: null, ideas: [] };
      seccion.grupos.push(grupo);
      secciones.push(seccion);
      notas.set(seccion, []);
      pistasSeccion = codigos(titulo);
      pistasGrupo = [];
      actual = null;
      continue;
    }
    if (!seccion || !grupo) continue; // Title and intro above the first section.

    const item = ITEM.exec(linea);
    if (item) {
      actual = {
        linea,
        cerrada: item[1] !== ' ',
        texto: item[2],
        detalle: [],
        seccion,
        grupo,
        pistas: [...pistasGrupo, ...pistasSeccion]
      };
      crudos.push(actual);
      continue;
    }
    if (actual && (/^\s+\S/.test(linea) || (!linea.trim() && actual.detalle.length))) {
      actual.detalle.push(linea);
      continue;
    }
    if (!linea.trim()) continue;
    actual = null;

    const g = GRUPO.exec(linea.trim());
    if (g && !linea.trim().startsWith('- ')) {
      grupo = { titulo: g[1].trim(), nota: limpiar(g[2]).replace(/^\((.*)\)$/, '$1').trim() || null, ideas: [] };
      seccion.grupos.push(grupo);
      pistasGrupo = codigos(g[2]);
      continue;
    }
    notas.get(seccion)!.push(linea);
  }

  for (const c of crudos) c.grupo.ideas.push(ideaDe(c));
  for (const s of secciones) {
    s.notas = notas.get(s)!.join('\n').trim();
    s.grupos = s.grupos.filter((g) => g.ideas.length);
  }
  return secciones;
}

export function listarIdeas(): SeccionIdeas[] {
  const ruta = rutaIdeas();
  return existsSync(ruta) ? leerIdeas(readFileSync(ruta, 'utf8')) : [];
}

export function buscarIdea(id: string): Idea | null {
  for (const s of listarIdeas()) for (const g of s.grupos) for (const i of g.ideas) if (i.id === id) return i;
  return null;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** One field of an item line: one line, no " — " (it splits the parts). */
function campo(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').replace(/\s+—\s+/g, ' - ').trim();
}

/** Today in the PC's own time zone, as the sections are named. */
export function hoyLocal(ahora = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${ahora.getFullYear()}-${p(ahora.getMonth() + 1)}-${p(ahora.getDate())}`;
}

function leerLineas(): { lineas: string[]; eol: string } {
  const ruta = rutaIdeas();
  if (!existsSync(ruta)) throw new Error('No existe _docs/IDEAS.md');
  const texto = readFileSync(ruta, 'utf8');
  return { lineas: texto.split(/\r?\n/), eol: texto.includes('\r\n') ? '\r\n' : '\n' };
}

function escribir(lineas: string[], eol: string): void {
  writeFileSync(rutaIdeas(), lineas.join(eol), 'utf8');
}

export type NuevaIdea = { titulo: string; tecnica?: string | null; nota?: string | null };

/**
 * Adds an idea at the end of today's "Ideas agregadas el …" section, opening
 * that section after the last dated one when it does not exist yet. Returns
 * the new idea's id.
 */
/** A name: one field, without the marks that would turn it into bold or code. */
function nombre(s: string | null | undefined): string {
  return campo((s ?? '').replace(/[*`]/g, ''));
}

export function agregarIdea(d: NuevaIdea, hoy = hoyLocal()): string {
  const titulo = nombre(d.titulo);
  if (!titulo) throw new Error('Falta la idea');
  const tecnica = campo(d.tecnica) || 'por definir';
  const nota = campo(d.nota);
  const item = `- [ ] ${titulo} — ${tecnica}${nota ? ` — ${nota}` : ''}`;

  const { lineas, eol } = leerLineas();
  const esTitulo = (l: string) => /^##\s/.test(l);
  const finDeSeccion = (desde: number) => {
    let i = desde + 1;
    while (i < lineas.length && !esTitulo(lineas[i])) i++;
    return i;
  };

  const deHoy = lineas.findIndex((l) => l.trim().startsWith(`## Ideas agregadas el ${hoy}`));
  if (deHoy >= 0) {
    let i = finDeSeccion(deHoy);
    while (i - 1 > deHoy && !lineas[i - 1].trim()) i--;
    lineas.splice(i, 0, item);
  } else {
    let ultima = -1;
    lineas.forEach((l, i) => {
      if (/^## Ideas agregadas el /.test(l.trim())) ultima = i;
    });
    let i = ultima >= 0 ? finDeSeccion(ultima) : lineas.length;
    // Leave the blank line that closes the previous section where it is.
    while (i > 0 && !lineas[i - 1].trim()) i--;
    const bloque = ['', `## Ideas agregadas el ${hoy}`, item];
    // A heading right after, with no blank line kept in between, needs one.
    if (i < lineas.length && lineas[i].trim()) bloque.push('');
    lineas.splice(i, 0, ...bloque);
  }
  escribir(lineas, eol);
  return idDe(item);
}

/** The line of the idea with this id, or an error the page can show. */
function lineaDe(lineas: string[], id: string): number {
  const i = lineas.findIndex((l) => ITEM.test(l) && idDe(l) === id);
  if (i < 0) throw new Error('Esa idea cambió en IDEAS.md o ya no está: recarga la página');
  return i;
}

/** Ticks an idea closed (it became a product or was dropped) or opens it again. */
export function cerrarIdea(id: string, cerrada: boolean): string {
  const { lineas, eol } = leerLineas();
  const i = lineaDe(lineas, id);
  lineas[i] = lineas[i].replace(/^- \[( |x|X)\]/, cerrada ? '- [x]' : '- [ ]');
  escribir(lineas, eol);
  return idDe(lineas[i]);
}

/**
 * Renames an idea and sets its technique; the rest of its line stays as it
 * was. A bold title stays bold with its remark ("(en espera)"), and a date
 * next to a plain title stays. An empty technique takes the part out.
 */
export function editarIdea(id: string, d: { titulo: string; tecnica?: string | null }): string {
  const titulo = nombre(d.titulo);
  if (!titulo) throw new Error('Falta el nombre');
  const tecnica = campo(d.tecnica);
  const { lineas, eol } = leerLineas();
  const i = lineaDe(lineas, id);
  const [, marca, texto] = ITEM.exec(lineas[i])!;
  const { primera, resto } = dividir(texto);
  const bold = /^\*\*([^*]+)\*\*(.*)$/.exec(primera.trim());
  const fecha = /\(\s*\d{4}-\d{2}-\d{2}\s*\)/.exec(primera)?.[0];
  const titular = bold ? `**${titulo}**${bold[2]}` : `${titulo}${fecha ? ` ${fecha}` : ''}`;
  lineas[i] = `- [${marca}] ${[titular, ...(tecnica ? [tecnica] : []), ...resto].join(' — ')}`;
  escribir(lineas, eol);
  return idDe(lineas[i]);
}

/** Appends a remark to the idea's line, as one more " — " part. */
export function anotarIdea(id: string, nota: string): string {
  const texto = campo(nota);
  if (!texto) throw new Error('Falta la nota');
  const { lineas, eol } = leerLineas();
  const i = lineaDe(lineas, id);
  lineas[i] = `${lineas[i].replace(/\s+$/, '')} — ${texto}`;
  escribir(lineas, eol);
  return idDe(lineas[i]);
}

/** Closes an idea that just became a product and says where the product went. */
export function ideaHechaProducto(id: string, carpeta: string): string {
  const { lineas, eol } = leerLineas();
  const i = lineaDe(lineas, id);
  lineas[i] = `${lineas[i].replace(/^- \[( |x|X)\]/, '- [x]').replace(/\s+$/, '')} — **ya es producto**: \`${campo(carpeta)}\``;
  escribir(lineas, eol);
  return idDe(lineas[i]);
}

// ---------------------------------------------------------------------------
// Helpers for the page
// ---------------------------------------------------------------------------

/** Technique families an idea filters under; an idea can be in several. */
export const FAMILIAS: [string, RegExp][] = [
  ['3D', /3d|vase|multicolor/i],
  ['Láser', /l[áa]ser|mdf/i],
  ['Fibra', /fibra/i],
  ['Electrónica', /electr[óo]nica/i],
  ['Termoformado', /termoform/i]
];

export function familiasDe(idea: Idea): string[] {
  return FAMILIAS.filter(([, re]) => re.test(idea.tecnica ?? '')).map(([f]) => f);
}

/**
 * The product categories (Téc. column) to start a prototype with: lamps go
 * first when the idea is a lamp, then the techniques it names.
 */
export function categoriasDe(idea: Idea): string[] {
  const out: string[] = [];
  if (/l[áa]mpara/i.test(idea.titulo)) out.push('Lámparas');
  for (const f of familiasDe(idea)) out.push(f);
  return out.length ? out : ['3D'];
}
