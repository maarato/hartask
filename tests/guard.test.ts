import { existsSync, rmSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';
import { configPath, resetConfigCache } from '@/lib/hartask/config';
import { isAllowedHost, requestRefusal } from '@/lib/hartask/guard';

/**
 * The gate in front of every request. These are the requests a browser makes
 * on someone's behalf without them choosing to, and the ones that must keep
 * working: Hartask's own pages, programs on this machine, and a sync peer.
 */

beforeEach(() => {
  if (existsSync(configPath())) rmSync(configPath());
  delete process.env.HARTASK_ALLOWED_HOSTS;
  resetConfigCache();
});

afterEach(() => {
  delete process.env.HARTASK_ALLOWED_HOSTS;
  resetConfigCache();
});

function request(
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {}
) {
  const headers = { host: 'localhost:43127', ...init.headers };
  return new NextRequest(`http://${headers.host}${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body
  });
}

async function gate(
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {}
) {
  const response = middleware(request(path, init));
  // NextResponse.next() is how middleware says "carry on".
  if (response.headers.get('x-middleware-next') === '1') return { passed: true, status: 200, error: '' };
  const body = (await response.json()) as { error: string };
  return { passed: false, status: response.status, error: body.error };
}

describe('which names Hartask answers to', () => {
  it('answers on this machine, on any IP address, and on names listed on purpose', () => {
    expect(isAllowedHost('localhost:43127')).toBe(true);
    expect(isAllowedHost('127.0.0.1:43127')).toBe(true);
    expect(isAllowedHost('[::1]:43127')).toBe(true);
    expect(isAllowedHost('hartask.localhost:43127')).toBe(true);
    // A rebinding needs a domain: a bare address was typed by someone who meant this machine.
    expect(isAllowedHost('192.168.1.20:43127')).toBe(true);
    expect(isAllowedHost('[fe80::1]:43127')).toBe(true);
    expect(isAllowedHost('mi-portatil.lan:43127', ['mi-portatil.lan'])).toBe(true);
  });

  it('refuses any other name, and a missing one', () => {
    expect(isAllowedHost('evil.example:43127')).toBe(false);
    expect(isAllowedHost('127.0.0.1.evil.example')).toBe(false);
    expect(isAllowedHost('localhost.evil.example')).toBe(false);
    expect(isAllowedHost(null)).toBe(false);
  });
});

describe('the gate in front of every request', () => {
  it("lets Hartask's own pages read and write", async () => {
    expect((await gate('/tasks')).passed).toBe(true);
    const write = await gate('/api/tasks', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:43127',
        'sec-fetch-site': 'same-origin'
      },
      body: '{"title":"x"}'
    });
    expect(write.passed).toBe(true);
  });

  it('refuses a page that rebound its domain to this machine, even to read', async () => {
    const read = await gate('/api/context', { headers: { host: 'evil.example:43127' } });
    expect(read).toMatchObject({ passed: false, status: 403 });
    expect(read.error).toMatch(/HARTASK_ALLOWED_HOSTS/);

    // Same-origin with itself after the rebind, which is why Origin cannot be the check.
    const write = await gate('/api/tasks', {
      method: 'POST',
      headers: {
        host: 'evil.example:43127',
        origin: 'http://evil.example:43127',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json'
      },
      body: '{}'
    });
    expect(write.status).toBe(403);
  });

  it('refuses a write that a browser says comes from another site', async () => {
    const bySite = await gate('/api/tasks', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
      body: '{}'
    });
    const byOrigin = await gate('/mcp', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: '{}'
    });
    const sandboxed = await gate('/api/handoff', {
      method: 'POST',
      headers: { origin: 'null', 'content-type': 'application/json' },
      body: '{}'
    });
    for (const result of [bySite, byOrigin, sandboxed]) expect(result).toMatchObject({ passed: false, status: 403 });
  });

  it('refuses a body to the API that is not declared as JSON, the shape a form or no-cors fetch takes', async () => {
    for (const type of ['text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', 'text/plain; x=application/json']) {
      const result = await gate('/mcp', {
        method: 'POST',
        headers: { 'content-type': type },
        body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
      });
      expect(result).toMatchObject({ passed: false, status: 415 });
    }
  });

  it('refuses a body with no declared type, which a browser can send as an untyped Blob', async () => {
    const body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
    const length = String(body.length);
    // From another site: the Origin rule is what holds.
    const crossSite = await gate('/mcp', { method: 'POST', headers: { origin: 'https://evil.example', 'content-length': length }, body });
    const bySite = await gate('/mcp', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site', 'content-length': length }, body });
    // With no browser headers at all, the JSON rule is the second layer.
    const untyped = await gate('/mcp', { method: 'POST', headers: { 'content-length': length }, body });
    // An encoded path reaches the same handler, so it gets the same rule.
    const encoded = await gate('/%61pi/tasks', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });

    expect(crossSite.status).toBe(403);
    expect(bySite.status).toBe(403);
    expect(untyped.status).toBe(415);
    expect(encoded.status).toBe(415);
  });

  it('accepts its own pages behind a proxy that rewrites Host and forwards the public name', async () => {
    process.env.HARTASK_ALLOWED_HOSTS = 'hartask.example.com';
    resetConfigCache();
    const proxied = {
      host: '127.0.0.1:43127',
      'x-forwarded-host': 'hartask.example.com',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json'
    };
    const own = await gate('/api/tasks', { method: 'POST', headers: { ...proxied, origin: 'https://hartask.example.com' }, body: '{}' });
    const other = await gate('/api/tasks', { method: 'POST', headers: { ...proxied, origin: 'https://evil.example' }, body: '{}' });
    // A forwarded name that is not listed is not accepted as this Hartask.
    const unlisted = await gate('/api/tasks', {
      method: 'POST',
      headers: { ...proxied, 'x-forwarded-host': 'evil.example', origin: 'https://evil.example' },
      body: '{}'
    });

    expect(own.passed).toBe(true);
    expect(other.status).toBe(403);
    expect(unlisted.status).toBe(403);
  });

  it('lets programs on this machine through: no browser headers, and no body needs none', async () => {
    const curl = await gate('/api/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"title":"from curl"}'
    });
    const rescan = await gate('/api/harness', { method: 'POST' });
    expect(curl.passed).toBe(true);
    expect(rescan.passed).toBe(true);
  });

  it('lets a page navigate here from another site, which is only a read', async () => {
    expect((await gate('/tasks/TASK-001', { headers: { 'sec-fetch-site': 'cross-site' } })).passed).toBe(true);
  });

  it("checks server actions too, without asking them for JSON they never send", async () => {
    const own = await gate('/settings', {
      method: 'POST',
      headers: {
        'next-action': 'abc',
        'content-type': 'multipart/form-data; boundary=x',
        origin: 'http://localhost:43127'
      },
      body: '--x--'
    });
    const elsewhere = await gate('/settings', {
      method: 'POST',
      headers: { 'next-action': 'abc', 'content-type': 'text/plain', origin: 'https://evil.example' },
      body: '[]'
    });
    expect(own.passed).toBe(true);
    expect(elsewhere.status).toBe(403);
  });

  it("lets a sync peer in under the instance's public name, because it carries the secret", async () => {
    const peer = await gate('/api/sync', {
      method: 'POST',
      headers: {
        host: 'hartask.example.com',
        authorization: 'Bearer shared-secret',
        'content-type': 'application/json'
      },
      body: '{}'
    });
    const noSecret = await gate('/api/sync', {
      method: 'POST',
      headers: { host: 'hartask.example.com', 'content-type': 'application/json' },
      body: '{"action":"sync"}'
    });
    expect(peer.passed).toBe(true);
    expect(noSecret.status).toBe(403);
  });

  it('compares listed names without their port, and names the host without its port when refusing', async () => {
    expect(isAllowedHost('mi-portatil.lan:43127', ['mi-portatil.lan:43127'])).toBe(true);
    expect(isAllowedHost('mi-portatil.lan', ['MI-PORTATIL.LAN:8080'])).toBe(true);
    expect(isAllowedHost('otra.lan', [' ', ''])).toBe(false);

    const refused = await gate('/tasks', { headers: { host: 'evil.example:43127' } });
    expect(refused.error).toContain('nombre evil.example.');
    expect(refused.error).not.toContain('evil.example:43127');
  });

  it('answers to a name listed in HARTASK_ALLOWED_HOSTS', async () => {
    process.env.HARTASK_ALLOWED_HOSTS = 'hartask.example.com, otra.lan';
    resetConfigCache();
    expect((await gate('/tasks', { headers: { host: 'otra.lan:43127' } })).passed).toBe(true);
    expect(
      requestRefusal({ method: 'GET', pathname: '/tasks', headers: new Headers({ host: 'tercera.lan' }) }, [
        'otra.lan'
      ])
    ).toMatchObject({ status: 403 });
  });
});
