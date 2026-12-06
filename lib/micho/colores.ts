/**
 * Colour names as people write them for filament and material, mapped to a
 * swatch. A hex code anywhere in the text (e.g. "Naranja Esun #ff6a13") wins,
 * so an exact shade can always be given; an unknown name gets no swatch
 * rather than a wrong one.
 */
export const COLORES: Record<string, string> = {
  negro: '#151515',
  blanco: '#f4f4f2',
  gris: '#8a8f98',
  'gris oscuro': '#4a4f57',
  plata: '#c4c7cc',
  plateado: '#c4c7cc',
  rojo: '#d1312f',
  vino: '#7a1f2b',
  azul: '#1f5fd1',
  'azul marino': '#1d2a57',
  'azul cielo': '#6ec1f2',
  celeste: '#6ec1f2',
  turquesa: '#1fb5b0',
  verde: '#2e9d4f',
  'verde limon': '#a4cf3a',
  'verde militar': '#5b6b3a',
  amarillo: '#f5c518',
  naranja: '#f57c1f',
  rosa: '#f28db2',
  'rosa pastel': '#f7c5d6',
  fucsia: '#d6338a',
  morado: '#7b3fbf',
  lila: '#b49ae0',
  cafe: '#6d4c41',
  marron: '#6d4c41',
  beige: '#d9c7a5',
  piel: '#e9c4a0',
  dorado: '#c9a227',
  oro: '#c9a227',
  cobre: '#b87333',
  bronce: '#a97142',
  natural: '#d8c49a',
  madera: '#b08155',
  nogal: '#5d4030',
  transparente: 'transparent'
};

/** Names offered in the colour inputs, so the common ones are spelled the same way every time. */
export const NOMBRES_COLOR = [
  'Negro', 'Blanco', 'Gris', 'Gris oscuro', 'Plata', 'Rojo', 'Vino', 'Azul', 'Azul marino', 'Azul cielo',
  'Turquesa', 'Verde', 'Verde limón', 'Verde militar', 'Amarillo', 'Naranja', 'Rosa', 'Rosa pastel',
  'Fucsia', 'Morado', 'Lila', 'Café', 'Beige', 'Piel', 'Dorado', 'Cobre', 'Bronce', 'Natural', 'Madera',
  'Nogal', 'Transparente'
];

function normalizar(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** CSS colour for a name, or null when it is not one this knows. Longest match wins: "azul marino" over "azul". */
export function colorCss(nombre: string | null | undefined): string | null {
  if (!nombre) return null;
  const hex = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/i.exec(nombre);
  if (hex) return hex[0];
  const n = normalizar(nombre);
  const clave = Object.keys(COLORES)
    .filter((k) => new RegExp(`(^|[^a-z])${k}([^a-z]|$)`).test(n))
    .sort((a, b) => b.length - a.length)[0];
  return clave ? COLORES[clave] : null;
}

// ---------------------------------------------------------------------------
// Comparing colour names: what a product needs against what a machine has loaded
// ---------------------------------------------------------------------------

/** In a product's colours, a colour that can be any one ("1 color, el que sea"). */
export const CUALQUIERA = 'Cualquiera';

const HEX = /#(?:[0-9a-f]{6}(?:[0-9a-f]{2})?|[0-9a-f]{3})\b/gi;

/** Every word the known colour names are made of: "azul", "marino", "verde", "limon"... */
const PALABRAS_COLOR = new Set(
  [...Object.keys(COLORES), ...NOMBRES_COLOR.map(normalizar)].flatMap((k) => k.split(/[^a-z0-9]+/)).filter(Boolean)
);

/** "Rojas" → "rojo", "blanca" → "blanco": the colour word as the list spells it. */
function canonica(w: string): string {
  if (PALABRAS_COLOR.has(w)) return w;
  const sinPlural = w.endsWith('es') && PALABRAS_COLOR.has(w.slice(0, -2)) ? w.slice(0, -2) : w.endsWith('s') ? w.slice(0, -1) : w;
  if (PALABRAS_COLOR.has(sinPlural)) return sinPlural;
  if (sinPlural.endsWith('a') && PALABRAS_COLOR.has(`${sinPlural.slice(0, -1)}o`)) return `${sinPlural.slice(0, -1)}o`;
  return sinPlural;
}

/** A colour name's words, normalised; a name that is only a hex code reads as its nearest named colour. */
function palabrasColor(nombre: string): string[] {
  const sinHex = normalizar(nombre.replace(HEX, ' '));
  const palabras = sinHex.split(/[^a-z0-9]+/).filter(Boolean).map(canonica);
  if (palabras.length) return palabras;
  const hex = nombre.match(HEX)?.[0];
  const cercano = hex ? nombreDeHex(hex) : null;
  return cercano ? palabrasColor(cercano) : [];
}

/** "Cualquiera", "cualquier color" or "*": a slot any colour fills. */
export function esCualquiera(nombre: string | null | undefined): boolean {
  if (!nombre) return false;
  if (nombre.trim() === '*') return true;
  return palabrasColor(nombre).some((w) => w === 'cualquiera' || w === 'cualquier');
}

/**
 * Whether a loaded colour serves for a needed one: every word of the needed
 * name is in the loaded one. "Rojo" takes "rojo Esun" and "Rojas"; "Azul
 * marino" does not take "Azul", and "Blanco mármol" does not take "Blanco".
 */
export function mismoColor(requerido: string, cargado: string): boolean {
  const r = palabrasColor(requerido);
  if (!r.length) return false;
  const c = new Set(palabrasColor(cargado));
  return r.every((w) => c.has(w));
}

/** The same colour written two ways ("Blanco", "blanca"): kept once in a product's list. */
export function mismoNombre(a: string, b: string): boolean {
  return mismoColor(a, b) && mismoColor(b, a);
}

/** Display names a hex code can be named after: the plain colours, not metals, woods or skin. */
const PALETA = NOMBRES_COLOR.filter(
  (n) => !['Transparente', 'Natural', 'Madera', 'Nogal', 'Piel', 'Plata', 'Dorado', 'Cobre', 'Bronce'].includes(n)
);

function rgb(hex: string): [number, number, number] | null {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (h.length === 8) h = h.slice(0, 6);
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** CIE L*a*b*, where distances are close to how different two colours look. */
function lab([r, g, b]: [number, number, number]): [number, number, number] {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** "#B3202A" → "Rojo": the nearest plain colour name, for the filaments a 3mf brings. */
export function nombreDeHex(hex: string | null | undefined): string | null {
  const c = hex ? rgb(hex) : null;
  if (!c) return null;
  const [l1, a1, b1] = lab(c);
  let mejor: string | null = null;
  let distancia = Infinity;
  for (const nombre of PALETA) {
    const css = colorCss(nombre);
    const otro = css ? rgb(css) : null;
    if (!otro) continue;
    const [l2, a2, b2] = lab(otro);
    const d = (l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2;
    if (d < distancia) {
      distancia = d;
      mejor = nombre;
    }
  }
  return mejor;
}

/** A colour named in a text ("PLA+ Negro GST3d" → "Negro"), the longest when several fit. */
export function colorEnTexto(texto: string | null | undefined): string | null {
  if (!texto) return null;
  const palabras = new Set(palabrasColor(texto.replace(HEX, ' ')));
  return (
    NOMBRES_COLOR.filter((n) => n !== 'Natural' && palabrasColor(n).every((w) => palabras.has(w))).sort(
      (a, b) => palabrasColor(b).length - palabrasColor(a).length
    )[0] ?? null
  );
}
