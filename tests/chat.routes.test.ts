import { existsSync, rmSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GET as getChat, POST as postChat } from '@/app/api/chat/route';
import { PATCH as patchSettings } from '@/app/api/settings/route';
import { configPath, resetConfigCache } from '@/lib/hartask/config';
import { saveSettings } from '@/lib/hartask/settings';
import { resetDb } from './helpers';

/**
 * The chat's HTTP surface, called as Next calls it: with a Request. The rest of
 * the API is not covered this way yet (docs/NEXT-STEPS.md); the chat is,
 * because its route is where the guard lives.
 */

beforeEach(() => {
  resetDb();
  if (existsSync(configPath())) rmSync(configPath());
  delete process.env.HARTASK_CHAT_API_KEY;
  resetConfigCache();
});

function chatRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request('http://localhost:43127/api/chat', {
    method: 'POST',
    headers: { host: 'localhost:43127', 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}

async function lines(response: Response) {
  const text = await response.text();
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('POST /api/chat', () => {
  it('refuses a request from another site before reading it', async () => {
    const response = await postChat(chatRequest({ message: 'hola' }, { 'sec-fetch-site': 'cross-site' }));
    expect(response.status).toBe(403);
  });

  it('refuses a body that is not declared as JSON, which is how a cross-site form would send it', async () => {
    const response = await postChat(chatRequest('{"message":"hola"}', { 'content-type': 'text/plain' }));
    expect(response.status).toBe(415);
    // With no content type at all, which the rest of the API lets through, the chat refuses too.
    const untyped = new Request('http://localhost:43127/api/chat', {
      method: 'POST',
      headers: { host: 'localhost:43127' },
      body: new Blob(['{"message":"hola"}'])
    });
    expect((await postChat(untyped)).status).toBe(415);
  });

  it('refuses a rebound domain even when it is same-origin with itself', async () => {
    const response = await postChat(
      chatRequest(
        { message: 'hola' },
        { host: 'evil.example:43127', origin: 'http://evil.example:43127', 'sec-fetch-site': 'same-origin' }
      )
    );
    expect(response.status).toBe(403);
  });

  it('validates what it was sent', async () => {
    expect((await postChat(chatRequest({}))).status).toBe(400);
    expect((await postChat(chatRequest({ message: 'hola', conversation_id: 'uno' }))).status).toBe(400);
    expect((await postChat(chatRequest({ decisions: { a: 'maybe' } }))).status).toBe(400);
  });

  it('streams one JSON event per line, and says plainly when the chat is off', async () => {
    const response = await postChat(chatRequest({ message: 'hola' }));
    expect(response.headers.get('content-type')).toMatch(/application\/x-ndjson/);
    expect(await lines(response)).toEqual([
      { type: 'error', message: expect.stringMatching(/apagado/) }
    ]);
  });
});

describe('GET /api/chat', () => {
  it('reports the setup without the key', async () => {
    saveSettings({ chatProvider: 'groq', chatApiKey: 'gsk-route-secret' });
    const body = await (await getChat()).json();

    expect(body).toMatchObject({ ready: true, provider: { id: 'groq' }, key: 'configurado' });
    expect(JSON.stringify(body)).not.toContain('gsk-route-secret');
  });
});

describe('PATCH /api/settings', () => {
  it('answers a change without handing back any secret', async () => {
    saveSettings({ chatProvider: 'groq', chatApiKey: 'gsk-patch-secret', syncToken: 'sync-patch-secret' });
    const response = await patchSettings(
      new Request('http://localhost:43127/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ archiveReminderThreshold: 5 })
      })
    );
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).not.toContain('gsk-patch-secret');
    expect(text).not.toContain('sync-patch-secret');
  });

  it('does not let an agent configure the chat', async () => {
    const response = await patchSettings(
      new Request('http://localhost:43127/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chatWrites: 'auto' })
      })
    );
    expect(response.status).toBe(403);
  });
});
