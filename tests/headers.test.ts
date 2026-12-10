import { describe, expect, it } from 'vitest';
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_SERVER } from 'next/constants';
import nextConfig, { securityHeaders } from '../next.config.mjs';

function policy(phase: string): Map<string, string> {
  const csp = securityHeaders(phase).find((header) => header.key === 'Content-Security-Policy')!.value;
  return new Map(
    csp.split(';').map((directive) => {
      const [name, ...values] = directive.trim().split(/\s+/);
      return [name, values.join(' ')];
    })
  );
}

describe('what a Hartask page may load', () => {
  it('loads images and makes requests only to itself, so text on the board cannot send the board elsewhere', () => {
    const production = policy(PHASE_PRODUCTION_SERVER);
    expect(production.get('img-src')).toBe("'self' data: blob:");
    expect(production.get('connect-src')).toBe("'self'");
    expect(production.get('default-src')).toBe("'self'");
  });

  it('cannot be framed, and its forms post only to itself', () => {
    const production = policy(PHASE_PRODUCTION_SERVER);
    expect(production.get('frame-ancestors')).toBe("'none'");
    expect(production.get('form-action')).toBe("'self'");
    expect(securityHeaders(PHASE_PRODUCTION_SERVER)).toEqual(
      expect.arrayContaining([{ key: 'X-Frame-Options', value: 'DENY' }])
    );
  });

  it('gives development what React refresh and the reload socket need, and production none of it', () => {
    expect(policy(PHASE_DEVELOPMENT_SERVER).get('script-src')).toContain("'unsafe-eval'");
    expect(policy(PHASE_DEVELOPMENT_SERVER).get('connect-src')).toContain('ws:');
    expect(policy(PHASE_PRODUCTION_SERVER).get('script-src')).not.toContain("'unsafe-eval'");
  });

  it('sends the headers on every path', async () => {
    const rules = await nextConfig(PHASE_PRODUCTION_SERVER).headers!();
    expect(rules).toEqual([expect.objectContaining({ source: '/:path*' })]);
  });
});
