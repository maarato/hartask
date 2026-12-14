import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The route refreshes the page through Next's cache, which only exists inside Next.
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

import { GET, POST } from '@/app/api/micho/insumos/foto/route';
import { configPath, resetConfigCache } from '@/lib/hartask/config';
import { crearInsumo, listarInsumos } from '@/lib/micho/costos';
import { fijarFoto, urlFotoInsumo } from '@/lib/micho/insumos';
import { resetDb } from './helpers';

/** A phone-sized photo: 2000 × 1500, which the route must bring down to 900 on its long side. */
async function foto(): Promise<Blob> {
  const png = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#c03030' } }).png().toBuffer();
  return new Blob([new Uint8Array(png)], { type: 'image/png' });
}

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

  it('guarda la foto achicada en Taller/Insumos/Fotos con el nombre del insumo, sin pisar la anterior', async () => {
    const i = crearInsumo({ nombre: 'Imán ferrita 12×3 mm', tipo: 'Componente', unidad: 'pz' });
    const r = await subir({ id: String(i.id), foto: await foto() });
    expect(r.status).toBe(200);
    expect((await r.json()).foto).toBe('Taller/Insumos/Fotos/iman-ferrita-12x3-mm.jpg');

    const servida = await GET(new Request(`http://x/api/micho/insumos/foto?id=${i.id}`));
    expect(servida.headers.get('Content-Type')).toBe('image/jpeg');
    const meta = await sharp(Buffer.from(await servida.arrayBuffer())).metadata();
    expect([meta.width, meta.height]).toEqual([900, 675]);

    await subir({ id: String(i.id), foto: await foto() });
    expect(readdirSync(join(raiz, 'Taller', 'Insumos', 'Fotos')).sort()).toEqual([
      'iman-ferrita-12x3-mm-2.jpg',
      'iman-ferrita-12x3-mm.jpg'
    ]);
    const conFoto = listarInsumos()[0];
    expect(conFoto.foto).toBe('Taller/Insumos/Fotos/iman-ferrita-12x3-mm-2.jpg');
    expect(urlFotoInsumo(conFoto)).toMatch(/^\/api\/micho\/insumos\/foto\?id=\d+&v=/);
  });

  it('quitar la foto la desliga y deja el archivo', async () => {
    const i = crearInsumo({ nombre: 'Socket', tipo: 'Componente', unidad: 'pz' });
    await subir({ id: String(i.id), foto: await foto() });
    const r = await subir({ id: String(i.id), quitar: '1' });
    expect((await r.json()).foto).toBeNull();
    expect(existsSync(join(raiz, 'Taller', 'Insumos', 'Fotos', 'socket.jpg'))).toBe(true);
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
