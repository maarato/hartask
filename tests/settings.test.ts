import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  configPath,
  DEFAULT_CONFIG,
  loadConfig,
  readStoredConfig,
  resetConfigCache
} from '@/lib/hartask/config';
import { listSettings, redactedConfig, saveSettings } from '@/lib/hartask/settings';
import { chatStatus, resolveChatSettings } from '@/lib/hartask/chat/settings';

function storedFile(): Record<string, unknown> {
  return JSON.parse(readFileSync(configPath(), 'utf8')) as Record<string, unknown>;
}

beforeEach(() => {
  if (existsSync(configPath())) rmSync(configPath());
  delete process.env.HARTASK_PROJECT_NAME;
  delete process.env.HARTASK_ARCHIVE_REMINDER_THRESHOLD;
  delete process.env.HARTASK_SYNC_TOKEN;
  delete process.env.HARTASK_AUTO_ARCHIVE;
  delete process.env.HARTASK_PORT;
  delete process.env.HARTASK_CHAT_API_KEY;
  delete process.env.HARTASK_CHAT_WRITES;
  delete process.env.GROQ_API_KEY;
  resetConfigCache();
});

afterEach(() => {
  delete process.env.GROQ_API_KEY;
  delete process.env.HARTASK_CHAT_API_KEY;
  delete process.env.HARTASK_CHAT_WRITES;
  delete process.env.HARTASK_PORT;
  delete process.env.HARTASK_PROJECT_NAME;
  delete process.env.HARTASK_ARCHIVE_REMINDER_THRESHOLD;
  delete process.env.HARTASK_SYNC_TOKEN;
  resetConfigCache();
});

describe('loadConfig', () => {
  it('falls back to the defaults when there is no config file', () => {
    expect(loadConfig().archiveReminderThreshold).toBe(DEFAULT_CONFIG.archiveReminderThreshold);
  });

  it('lets the config file win over the defaults', () => {
    writeFileSync(configPath(), JSON.stringify({ archiveReminderThreshold: 3 }), 'utf8');
    resetConfigCache();

    expect(loadConfig().archiveReminderThreshold).toBe(3);
  });

  it('lets the environment win over the config file', () => {
    writeFileSync(configPath(), JSON.stringify({ archiveReminderThreshold: 3 }), 'utf8');
    process.env.HARTASK_ARCHIVE_REMINDER_THRESHOLD = '9';
    resetConfigCache();

    expect(loadConfig().archiveReminderThreshold).toBe(9);
    // The file is unchanged: the override is for this run only.
    expect(readStoredConfig().archiveReminderThreshold).toBe(3);
  });

  it('ignores a malformed environment value instead of crashing', () => {
    process.env.HARTASK_ARCHIVE_REMINDER_THRESHOLD = 'not a number';
    resetConfigCache();

    expect(loadConfig().archiveReminderThreshold).toBe(DEFAULT_CONFIG.archiveReminderThreshold);
  });

  it('survives a config file that is not valid JSON', () => {
    writeFileSync(configPath(), '{ not json', 'utf8');
    resetConfigCache();

    expect(loadConfig().projectName).toBe(DEFAULT_CONFIG.projectName);
  });
});

describe('saveSettings', () => {
  it('writes the value and makes the next read see it', () => {
    saveSettings({ projectName: 'Renamed', archiveReminderThreshold: 4 });

    expect(storedFile()).toMatchObject({ projectName: 'Renamed', archiveReminderThreshold: 4 });
    expect(loadConfig().projectName).toBe('Renamed');
  });

  it('keeps keys it does not manage', () => {
    writeFileSync(
      configPath(),
      JSON.stringify({ port: 5000, harnessScan: { enabled: false, paths: ['../AGENTS.md'] } }),
      'utf8'
    );
    resetConfigCache();

    saveSettings({ projectName: 'Renamed' });

    expect(storedFile()).toMatchObject({
      port: 5000,
      harnessScan: { enabled: false, paths: ['../AGENTS.md'] }
    });
  });

  it('never persists a value that only an environment variable was providing', () => {
    process.env.HARTASK_PROJECT_NAME = 'From The Environment';
    resetConfigCache();
    expect(loadConfig().projectName).toBe('From The Environment');

    // Saving an unrelated field must not write the overridden name to disk as
    // if the user had chosen it.
    saveSettings({ archiveReminderThreshold: 7 });

    expect(storedFile().projectName).toBeUndefined();
    expect(storedFile().archiveReminderThreshold).toBe(7);
  });

  it('leaves the stored secret alone when the field is submitted empty', () => {
    saveSettings({ syncToken: 'a-shared-secret' });
    // The page never shows the token, so saving the rest of the form must not
    // wipe it with the empty value it renders.
    saveSettings({ syncUrl: 'https://hartask.example.com', syncToken: '' });

    expect(storedFile().syncToken).toBe('a-shared-secret');
    expect(storedFile().syncUrl).toBe('https://hartask.example.com');
  });

  it('rejects a negative threshold', () => {
    expect(() => saveSettings({ archiveReminderThreshold: -1 })).toThrow(/non-negative/i);
  });

  it('truncates a fractional threshold to a whole number of tasks', () => {
    expect(saveSettings({ archiveReminderThreshold: 4.8 }).archiveReminderThreshold).toBe(4);
  });
});

describe('listSettings', () => {
  it('separates what can be edited from what is read at boot', () => {
    const settings = listSettings();
    const editable = settings.filter((setting) => setting.editable).map((setting) => setting.key);
    const readOnly = settings.filter((setting) => !setting.editable).map((setting) => setting.key);

    expect(editable).toEqual([
      'port',
      'projectName',
      'archiveReminderThreshold',
      'autoArchive',
      'syncUrl',
      'syncToken',
      'syncProjectId',
      'chatProvider',
      'chatBaseUrl',
      'chatModel',
      'chatApiKey',
      'chatWrites'
    ]);
    expect(readOnly).toEqual(['host', 'allowedHosts', 'database', 'projectRoot']);
  });

  it('never hands back the sync token, only whether one is set', () => {
    saveSettings({ syncToken: 'a-shared-secret' });

    const view = listSettings().find((setting) => setting.key === 'syncToken');
    expect(view?.secret).toBe(true);
    expect(view?.value).toBe('configurado');
    expect(JSON.stringify(listSettings())).not.toContain('a-shared-secret');
  });

  it('reports the environment variable that is winning, so the page can warn', () => {
    process.env.HARTASK_ARCHIVE_REMINDER_THRESHOLD = '2';
    resetConfigCache();

    const threshold = listSettings().find((s) => s.key === 'archiveReminderThreshold');
    expect(threshold?.override).toEqual({
      name: 'HARTASK_ARCHIVE_REMINDER_THRESHOLD',
      value: '2'
    });
  });

  it('reports no override when the variable is absent', () => {
    const threshold = listSettings().find((s) => s.key === 'archiveReminderThreshold');
    expect(threshold?.override).toBeNull();
  });

  // The masking above only covered a token read from the file. A token coming
  // from the environment travelled out through `override.value` instead, which
  // is how the settings page ended up printing it on screen.
  it('does not leak a token that comes from the environment', () => {
    process.env.HARTASK_SYNC_TOKEN = 'a-secret-from-the-env';
    resetConfigCache();

    const view = listSettings().find((setting) => setting.key === 'syncToken');
    expect(view?.override?.name).toBe('HARTASK_SYNC_TOKEN');
    expect(view?.override?.value).toBe('configurado');
    expect(JSON.stringify(listSettings())).not.toContain('a-secret-from-the-env');
  });
});

describe('redactedConfig', () => {
  it('says a token is configured without saying what it is', () => {
    saveSettings({ syncToken: 'a-shared-secret' });

    expect(redactedConfig().syncToken).toBe('configurado');
    expect(JSON.stringify(redactedConfig())).not.toContain('a-shared-secret');
  });

  it('redacts a token that comes from the environment too', () => {
    process.env.HARTASK_SYNC_TOKEN = 'a-secret-from-the-env';
    resetConfigCache();

    expect(JSON.stringify(redactedConfig())).not.toContain('a-secret-from-the-env');
  });

  it('reports an absent token as absent rather than as configured', () => {
    expect(redactedConfig().syncToken).toBe('sin configurar');
  });

  it('leaves everything that is not a secret alone', () => {
    saveSettings({ syncUrl: 'https://hartask.example.com', projectName: 'Demo' });

    expect(redactedConfig().syncUrl).toBe('https://hartask.example.com');
    expect(redactedConfig().projectName).toBe('Demo');
  });
});


describe('the port', () => {
  it('defaults to the one Hartask has always used', () => {
    expect(loadConfig().port).toBe(43127);
  });

  it('can be changed, which is the whole point of a second project', () => {
    expect(saveSettings({ port: 43128 }).port).toBe(43128);
    expect(storedFile().port).toBe(43128);
  });

  // The launcher hands the resolved port down, so what the app reports is the
  // port it is actually served on and not a value nobody checked.
  it('lets the launcher answer win over the file', () => {
    saveSettings({ port: 43128 });
    process.env.HARTASK_PORT = '43555';
    resetConfigCache();

    expect(loadConfig().port).toBe(43555);
  });

  it('reports the variable that is winning, like every other setting', () => {
    process.env.HARTASK_PORT = '43555';
    resetConfigCache();

    const view = listSettings().find((setting) => setting.key === 'port');
    expect(view?.override?.name).toBe('HARTASK_PORT');
  });

  // A port that cannot be served would only surface as a server that refuses
  // to start, long after the value was typed.
  it('refuses a port nothing could listen on', () => {
    expect(() => saveSettings({ port: 80 })).toThrow(/between 1024 and 65535/i);
    expect(() => saveSettings({ port: 70000 })).toThrow(/between 1024 and 65535/i);
    expect(() => saveSettings({ port: 43128.7 })).not.toThrow();
  });

  it('says it applies on restart, rather than implying it is already live', () => {
    const view = listSettings().find((setting) => setting.key === 'port');
    expect(view?.editable).toBe(true);
    expect(view?.note).toMatch(/reiniciar/i);
  });
});

describe('chat settings', () => {
  it('never hands back the chat key, from the file or from the environment', () => {
    saveSettings({ chatProvider: 'groq', chatApiKey: 'gsk-file-secret' });
    process.env.HARTASK_CHAT_API_KEY = 'gsk-env-secret';
    resetConfigCache();

    const view = listSettings().find((setting) => setting.key === 'chatApiKey');
    expect(view?.secret).toBe(true);
    expect(view?.value).toBe('configurado');
    expect(view?.override?.value).toBe('configurado');
    const everything = JSON.stringify([listSettings(), redactedConfig()]);
    expect(everything).not.toContain('gsk-file-secret');
    expect(everything).not.toContain('gsk-env-secret');
  });

  it('keeps the stored key when the field is empty, and forgets it only when asked', () => {
    saveSettings({ chatApiKey: 'gsk-file-secret' });
    saveSettings({ chatModel: 'llama-3.3-70b-versatile', chatApiKey: '' });
    expect(storedFile().chatApiKey).toBe('gsk-file-secret');

    saveSettings({ clearChatApiKey: true });
    expect(storedFile().chatApiKey).toBeUndefined();
  });

  it('refuses a provider it does not know, a URL it cannot fetch and a write mode that does not exist', () => {
    expect(() => saveSettings({ chatProvider: 'nope' })).toThrow(/chatProvider/);
    expect(() => saveSettings({ chatBaseUrl: 'file:///etc/passwd' })).toThrow(/http/);
    expect(() => saveSettings({ chatBaseUrl: 'not a url' })).toThrow(/URL/);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => saveSettings({ chatWrites: 'yolo' as any })).toThrow(/chatWrites/);
  });

  it('keeps the stored write mode when the environment names one that does not exist', () => {
    saveSettings({ chatWrites: 'read' });
    process.env.HARTASK_CHAT_WRITES = 'everything';
    resetConfigCache();

    // Falling back to auto on a typo would hand the chat the board.
    expect(loadConfig().chatWrites).toBe('read');
  });
});

describe('where the chat key may go', () => {
  it('forgets the stored key when the provider or the URL changes without a new one', () => {
    saveSettings({ chatProvider: 'groq', chatApiKey: 'gsk-for-groq' });
    saveSettings({ chatProvider: 'groq', chatModel: 'llama-3.3-70b-versatile' });
    expect(storedFile().chatApiKey).toBe('gsk-for-groq');

    // Same key, new address: the key is not carried over to it.
    saveSettings({ chatProvider: 'custom', chatBaseUrl: 'https://elsewhere.example/v1' });
    expect(storedFile().chatApiKey).toBeUndefined();

    saveSettings({ chatProvider: 'openai', chatBaseUrl: '', chatApiKey: 'sk-new' });
    expect(storedFile().chatApiKey).toBe('sk-new');
  });

  it('refuses a key with characters no key has, without quoting it', () => {
    let message = '';
    try {
      saveSettings({ chatApiKey: 'sk-abc\ndef' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/chatApiKey/);
    expect(message).not.toContain('sk-abc');
  });

  it('refuses a base URL that carries a credential, a query or a fragment', () => {
    expect(() => saveSettings({ chatBaseUrl: 'https://user:pass@proxy.example/v1' })).toThrow(/user/);
    expect(() => saveSettings({ chatBaseUrl: 'https://proxy.example/v1?key=abc' })).toThrow(/query/);
  });

  it("sends a provider's own variable only to that provider's own host", () => {
    process.env.GROQ_API_KEY = 'gsk-from-the-shell';
    saveSettings({ chatProvider: 'groq' });
    expect(resolveChatSettings()).toMatchObject({ ready: true, apiKey: 'gsk-from-the-shell', keySource: 'GROQ_API_KEY' });

    saveSettings({ chatProvider: 'groq', chatBaseUrl: 'https://proxy.example/openai/v1' });
    expect(resolveChatSettings()).toMatchObject({ ready: false, apiKey: '' });
  });

  it("resolves the key in Hartask's usual order: its own variable, the file, the provider's variable", () => {
    process.env.GROQ_API_KEY = 'gsk-from-the-shell';
    saveSettings({ chatProvider: 'groq', chatApiKey: 'gsk-in-the-file' });
    expect(resolveChatSettings()).toMatchObject({ apiKey: 'gsk-in-the-file', keySource: 'hartask.config.json' });

    process.env.HARTASK_CHAT_API_KEY = 'gsk-for-hartask';
    resetConfigCache();
    expect(resolveChatSettings()).toMatchObject({ apiKey: 'gsk-for-hartask', keySource: 'HARTASK_CHAT_API_KEY' });

    delete process.env.HARTASK_CHAT_API_KEY;
    saveSettings({ clearChatApiKey: true });
    expect(resolveChatSettings()).toMatchObject({ apiKey: 'gsk-from-the-shell', keySource: 'GROQ_API_KEY' });
  });

  it('says where the key came from, never what it is', () => {
    process.env.GROQ_API_KEY = 'gsk-from-the-shell';
    saveSettings({ chatProvider: 'groq' });

    const status = chatStatus();
    expect(status).toMatchObject({ ready: true, key: 'configurado', key_source: 'GROQ_API_KEY' });
    expect(JSON.stringify(status)).not.toContain('gsk-from-the-shell');
  });

  it('is off until a provider is chosen', () => {
    expect(resolveChatSettings()).toMatchObject({ ready: false, reason: expect.stringMatching(/apagado/) });
  });
});

describe('where Hartask listens, as the settings page shows it', () => {
  afterEach(() => {
    delete process.env.HARTASK_HOST;
    delete process.env.HARTASK_ALLOWED_HOSTS;
    resetConfigCache();
  });

  it('defaults to this machine only, and says so read-only', () => {
    const host = listSettings().find((setting) => setting.key === 'host');
    expect(host).toMatchObject({ value: '127.0.0.1', editable: false });
    expect(listSettings().find((setting) => setting.key === 'allowedHosts')?.value).toBe('(ninguno)');
  });

  it('shows what the environment chose, the same way the launcher reads it', () => {
    process.env.HARTASK_HOST = '0.0.0.0';
    process.env.HARTASK_ALLOWED_HOSTS = 'hartask.example.com, otra.lan';
    resetConfigCache();

    expect(loadConfig()).toMatchObject({ host: '0.0.0.0', allowedHosts: ['hartask.example.com', 'otra.lan'] });
    expect(listSettings().find((setting) => setting.key === 'host')?.override?.name).toBe('HARTASK_HOST');
  });
});
