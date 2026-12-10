import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  launchEnvironment,
  ListenError,
  resolveListen
} from '../scripts/listen.mjs';

/**
 * Where the launcher tells Next to listen. Resolved from a temporary folder,
 * never the project's own config file.
 */
function folder(config?: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'hartask-listen-'));
  if (config) writeFileSync(join(dir, 'hartask.config.json'), JSON.stringify(config));
  return dir;
}

describe('where Hartask listens', () => {
  it('listens only on this machine unless someone opened it', () => {
    expect(resolveListen({}, folder())).toEqual({ port: DEFAULT_PORT, host: '127.0.0.1' });
    expect(DEFAULT_HOST).toBe('127.0.0.1');
  });

  it('takes the file, and lets the environment win over it', () => {
    const dir = folder({ port: 43200, host: '0.0.0.0' });
    expect(resolveListen({}, dir)).toEqual({ port: 43200, host: '0.0.0.0' });
    expect(resolveListen({ HARTASK_HOST: '127.0.0.1', HARTASK_PORT: '43201' }, dir)).toEqual({
      port: 43201,
      host: '127.0.0.1'
    });
  });

  it('refuses an address or a port that cannot be served, rather than guessing', () => {
    expect(() => resolveListen({ HARTASK_HOST: 'http://0.0.0.0' }, folder())).toThrow(ListenError);
    expect(() => resolveListen({ HARTASK_HOST: '0.0.0.0 --evil' }, folder())).toThrow(ListenError);
    expect(() => resolveListen({}, folder({ port: 80 }))).toThrow(ListenError);
  });

  it('ignores a broken config file instead of letting it decide', () => {
    const dir = folder();
    writeFileSync(join(dir, 'hartask.config.json'), '{ not json');
    expect(resolveListen({}, dir)).toEqual({ port: DEFAULT_PORT, host: DEFAULT_HOST });
  });
});

describe('the .env files, which Next reads only after the address is fixed', () => {
  it('reads HARTASK_HOST from .env.local before deciding, and leaves process.env as it was', () => {
    const dir = folder({ host: '0.0.0.0' });
    writeFileSync(join(dir, '.env.local'), 'HARTASK_HOST=127.0.0.1\n');

    const { combined, inherited } = launchEnvironment(dir, true);
    // The file closes what the config file opened, as /settings will say it does.
    expect(resolveListen(combined, dir).host).toBe('127.0.0.1');
    expect(inherited.HARTASK_HOST).toBeUndefined();
    expect(process.env.HARTASK_HOST).toBeUndefined();
  });

  it('lets the real environment win over the files, as Next does', () => {
    const dir = folder();
    writeFileSync(join(dir, '.env.local'), 'HARTASK_HOST=0.0.0.0\n');
    process.env.HARTASK_HOST = '127.0.0.1';
    try {
      expect(resolveListen(launchEnvironment(dir, true).combined, dir).host).toBe('127.0.0.1');
    } finally {
      delete process.env.HARTASK_HOST;
    }
  });
});
