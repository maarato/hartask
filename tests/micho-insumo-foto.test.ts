import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The route refreshes the page through Next's cache, which only exists inside Next.
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

import { GET, POST } from '@/app/api/micho/insumos/foto/route';
import { configPath, resetConfigCache } from '@/lib/hartask/config';
import { crearInsumo, listarInsumos } from '@/lib/micho/costos';
import { fijarFoto, rutaMiniatura, urlFotoInsumo } from '@/lib/micho/insumos';
import { resetDb } from './helpers';

/** A phone-sized photo: 2000 × 1500, kept as it is; only its thumbnail is small. */
async function foto(formato: 'png' | 'tiff' = 'png'): Promise<Blob> {
  const img = sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#c03030' } });
  const bytes = await (formato === 'png' ? img.png() : img.tiff()).toBuffer();
  return new Blob([new Uint8Array(bytes)], { type: `image/${formato}` });
}

async function medida(r: Response): Promise<[string | null, number | undefined, number | undefined]> {
  const meta = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
  return [r.headers.get('Content-Type'), meta.width, meta.height];
}

const ver = (id: number, tam = '') => GET(new Request(`http://x/api/micho/insumos/foto?id=${id}${tam}`));

function subir(datos: Record<string, string | Blob>) {
  const form = new FormData();
  for (const [k, v] of Object.entries(datos)) form.set(k, v);
  return POST(new Request('http://x/api/micho/insumos/foto', { method: 'POST', body: form }));
}

describe('foto de un insumo', () => {
  let raiz: string;

  beforeAll(() => {
    raiz = mkdtempSync(join(tmpdir(), 'micho-insumo-foto-'));
    writeFileSync(configPath(), JSON.stringify({ projectRoot: raiz }), 'utf8');
    resetConfigCache();
  });

  afterAll(() => {
    rmSync(configPath(), { force: true });
    resetConfigCache();
    rmSync(raiz, { recursive: true, force: true });
  });

  beforeEach(() => resetDb());

  it('guarda la foto como llegó y una miniatura para las tarjetas, sin pisar la anterior', async () => {
    const i = crearInsumo({ nombre: 'Imán ferrita 12×3 mm', tipo: 'Componente', unidad: 'pz' });
    const subida = await foto();
    const r = await subir({ id: String(i.id), foto: subida });
    expect(r.status).toBe(200);
    expect((await r.json()).foto).toBe('Taller/Insumos/Fotos/iman-ferrita-12x3-mm.png');

    // The big one is the same file that went up: resolution and bytes untouched.
    const dir = join(raiz, 'Taller', 'Insumos', 'Fotos');
    expect(readFileSync(join(dir, 'iman-ferrita-12x3-mm.png')).equals(Buffer.from(await subida.arrayBuffer()))).toBe(true);
    expect(await medida(await ver(i.id))).toEqual(['image/png', 2000, 1500]);
    expect(await medida(await ver(i.id, '&tam=chica'))).toEqual(['image/jpeg', 512, 384]);
    expect(readdirSync(join(dir, 'chicas'))).toEqual(['iman-ferrita-12x3-mm.jpg']);

    await subir({ id: String(i.id), foto: await foto() });
    expect(readdirSync(dir).filter((n) => n !== 'chicas').sort()).toEqual(['iman-ferrita-12x3-mm-2.png', 'iman-ferrita-12x3-mm.png']);
    expect(readdirSync(join(dir, 'chicas')).sort()).toEqual(['iman-ferrita-12x3-mm-2.jpg', 'iman-ferrita-12x3-mm.jpg']);
    const conFoto = listarInsumos()[0];
    expect(conFoto.foto).toBe('Taller/Insumos/Fotos/iman-ferrita-12x3-mm-2.png');
    expect(urlFotoInsumo(conFoto)).toMatch(/^\/api\/micho\/insumos\/foto\?id=\d+&v=\w+&tam=chica$/);
    expect(urlFotoInsumo(conFoto, 'grande')).not.toContain('tam=');
  });

  it('lo que el navegador no muestra (TIFF) se guarda como JPEG del mismo tamaño', async () => {
    const i = crearInsumo({ nombre: 'Foco', tipo: 'Componente', unidad: 'pz' });
    expect((await (await subir({ id: String(i.id), foto: await foto('tiff') })).json()).foto).toBe('Taller/Insumos/Fotos/foco.jpg');
    expect(await medida(await ver(i.id))).toEqual(['image/jpeg', 2000, 1500]);
    // A PNG after that JPEG gets its own name, so each keeps its own thumbnail.
    expect((await (await subir({ id: String(i.id), foto: await foto() })).json()).foto).toBe('Taller/Insumos/Fotos/foco-2.png');
    expect(readdirSync(join(raiz, 'Taller', 'Insumos', 'Fotos', 'chicas')).filter((n) => n.startsWith('foco')).sort()).toEqual([
      'foco-2.jpg',
      'foco.jpg'
    ]);
  });

  it('una foto ligada por ruta saca su miniatura la primera vez que se pide', async () => {
    const i = crearInsumo({ nombre: 'Socket E27', tipo: 'Componente', unidad: 'pz' });
    const dir = join(raiz, '3 Prototipos', 'Lamparas', 'Cactus', 'Fotos');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'socket.png'), Buffer.from(await (await foto()).arrayBuffer()));
    fijarFoto(i.id, '3 Prototipos/Lamparas/Cactus/Fotos/socket.png');
    const chica = rutaMiniatura('3 Prototipos/Lamparas/Cactus/Fotos/socket.png');
    expect(chica).toBe('Taller/Insumos/Fotos/chicas/3-prototipos-lamparas-cactus-fotos-socket.jpg');
    expect(existsSync(join(raiz, chica))).toBe(false);
    expect(await medida(await ver(i.id, '&tam=chica'))).toEqual(['image/jpeg', 512, 384]);
    expect(existsSync(join(raiz, chica))).toBe(true);
  });

  it('quitar la foto la desliga y deja el archivo', async () => {
    const i = crearInsumo({ nombre: 'Socket', tipo: 'Componente', unidad: 'pz' });
    await subir({ id: String(i.id), foto: await foto() });
    const r = await subir({ id: String(i.id), quitar: '1' });
    expect((await r.json()).foto).toBeNull();
    expect(existsSync(join(raiz, 'Taller', 'Insumos', 'Fotos', 'socket.png'))).toBe(true);
    expect((await GET(new Request(`http://x/api/micho/insumos/foto?id=${i.id}`))).status).toBe(404);
  });

  it('no acepta lo que no es imagen ni rutas fuera del proyecto', async () => {
    const i = crearInsumo({ nombre: 'Palo', tipo: 'Componente', unidad: 'pz' });
    const r = await subir({ id: String(i.id), foto: new Blob(['no soy foto'], { type: 'image/jpeg' }) });
    expect(r.status).toBe(400);
    expect((await subir({ id: '9999', foto: await foto() })).status).toBe(400);
    expect(() => fijarFoto(i.id, '../fuera.jpg')).toThrow();
    expect(() => fijarFoto(i.id, 'Taller/no-existe.jpg')).toThrow();
  });
});
