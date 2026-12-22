import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Runs before the test module is imported, so the config module reads this
 * path the first time it is asked. Each test file gets its own temporary
 * database: the repositories are exercised against real SQLite, never against
 * the project's own board.
 */
const dir = mkdtempSync(join(tmpdir(), 'hartask-test-'));

process.env.HARTASK_DATABASE = join(dir, 'hartask.sqlite');
// The settings module writes this file, so it must never be the project's own.
process.env.HARTASK_CONFIG = join(dir, 'hartask.config.json');

// The chat is off unless a test turns it on. A provider or a key exported in
// the developer's shell would otherwise switch it on, and a route test would
// call the real API with the developer's key.
for (const name of [
  'HARTASK_CHAT_PROVIDER',
  'HARTASK_CHAT_BASE_URL',
  'HARTASK_CHAT_MODEL',
  'HARTASK_CHAT_API_KEY',
  'HARTASK_CHAT_WRITES',
  'HARTASK_ALLOWED_HOSTS',
  'HARTASK_HOST',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'DEEPSEEK_API_KEY',
  'DASHSCOPE_API_KEY',
  'OPENAI_API_KEY',
  'MISTRAL_API_KEY',
  'GEMINI_API_KEY',
  'OLLAMA_API_KEY',
  'LM_API_TOKEN'
]) {
  delete process.env[name];
}

// Deliberately not HARTASK_PROJECT_NAME: that variable overrides the config
// file, and the settings tests need to observe what the file actually holds.
