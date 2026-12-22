import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import nextConfig from '../next.config.mjs';
import { middleware } from '@/middleware';

/**
 * The gate in front of every request, for what only Micho Store does: upload a
 * photo as a form, and be opened from a phone by the PC's IP address.
 */
const TELEFONO = 'http://192.168.100.30:43128';
const FORMULARIO = 'multipart/form-data; boundary=x';

function estado(path: string, headers: Record<string, string>, method = 'POST') {
  const respuesta = middleware(
    new NextRequest(`${TELEFONO}${path}`, {
      method,
      headers: { host: '192.168.100.30:43128', ...headers },
      body: method === 'GET' ? undefined : '--x--'
    })
  );
  return respuesta.headers.get('x-middleware-next') === '1' ? 'pasa' : respuesta.status;
}

describe('la guarda con las páginas de Micho Store', () => {
  it('lets the phone open the board and upload a supply photo', () => {
    expect(estado('/insumos', {}, 'GET')).toBe('pasa');
    expect(
      estado('/api/micho/insumos/foto', {
        'content-type': FORMULARIO,
        origin: TELEFONO,
        'sec-fetch-site': 'same-origin'
      })
    ).toBe('pasa');
  });

  it('still refuses that form from another site, which needs no preflight to send it', () => {
    expect(
      estado('/api/micho/insumos/foto', { 'content-type': FORMULARIO, origin: 'https://evil.example' })
    ).toBe(403);
    expect(
      estado('/api/micho/insumos/foto', { 'content-type': FORMULARIO, 'sec-fetch-site': 'cross-site' })
    ).toBe(403);
  });

  it('excuses only the photo route, and only a form', () => {
    expect(estado('/api/micho/insumos', { 'content-type': FORMULARIO })).toBe(415);
    expect(estado('/api/micho/insumos/foto', { 'content-type': 'text/plain' })).toBe(415);
  });

  it('opens a product file under a policy with no scripts, set after the general one', async () => {
    const reglas = await nextConfig('phase-production-server').headers!();
    const general = reglas.findIndex((r) => r.source === '/:path*');
    const archivo = reglas.findIndex((r) => r.source === '/api/micho/archivo');
    // The last match wins, and only for a header spelled the same.
    expect(archivo).toBeGreaterThan(general);
    const politica = reglas[archivo].headers.find((h) => h.key === 'Content-Security-Policy')!.value;
    expect(politica).toContain("default-src 'none'");
    expect(politica).not.toContain('script-src');
  });

  it('lets a whole 25 MB photo through the middleware, form around it included', () => {
    const limite = nextConfig('phase-production-server').experimental?.middlewareClientMaxBodySize;
    expect(limite).toBeGreaterThan(26 * 1024 * 1024);
  });
});
