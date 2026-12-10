import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);

/**
 * Where the server listens: a port and an address, decided before Next binds
 * either, which is before any of the app's own code runs.
 *
 * The same order as every other setting: the environment, then
 * hartask.config.json, then the default. "The environment" includes the .env
 * files Next loads (.env.local and the rest), which the launcher reads itself
 * with launchEnvironment() — Next would only load them later, inside the
 * child, after the address was already fixed. lib/hartask/config.ts reads the
 * same places, so the settings page shows what is actually being listened on.
 *
 * The address defaults to loopback. Hartask has no accounts, so anyone who can
 * reach the port can read and change the board; listening on the network has
 * to be something a person chose, with HARTASK_HOST=0.0.0.0 or `host` in the
 * file.
 */

export const DEFAULT_PORT = 43127;
export const DEFAULT_HOST = '127.0.0.1';

/** A refusal to start, worded for the person who has to fix it. */
export class ListenError extends Error {}

function validPort(port, source) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new ListenError(
      `${source} is not a usable port (${port}). Use a whole number between 1024 and 65535.`
    );
  }
  return port;
}

/** An address or a name, never something with a scheme, a port or a space in it. */
function validHost(host, source) {
  if (typeof host !== 'string' || !/^[A-Za-z0-9.:\-[\]]+$/.test(host.trim())) {
    throw new ListenError(
      `${source} is not a usable address (${JSON.stringify(host)}). Use 127.0.0.1 for this ` +
        'machine only, or 0.0.0.0 to listen on the network.'
    );
  }
  return host.trim();
}

function storedConfig(env, cwd) {
  const file = resolve(cwd, env.HARTASK_CONFIG || 'hartask.config.json');
  if (!existsSync(file)) return { file, stored: {} };
  try {
    return { file, stored: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (error) {
    // A broken config file should not decide where the server listens.
    console.warn(`[hartask] could not read ${file}: ${error.message}`);
    return { file, stored: {} };
  }
}

/**
 * The environment as Next will see it — the real one, plus the .env files Next
 * loads, with the real one winning — and the real one alone, to hand to the
 * child untouched. Loading the files into the child's starting environment
 * would freeze them there, and Next could no longer reload .env.local in dev.
 * process.env is left as it was found.
 */
export function launchEnvironment(cwd = process.cwd(), dev = true) {
  const { loadEnvConfig } = require('@next/env');
  const inherited = { ...process.env };
  const silent = { info() {}, error: (...args) => console.error(...args) };
  const { combinedEnv } = loadEnvConfig(cwd, dev, silent, true);
  const combined = { ...combinedEnv };

  for (const key of Object.keys(process.env)) {
    if (!(key in inherited)) delete process.env[key];
  }
  Object.assign(process.env, inherited);
  return { inherited, combined };
}

export function resolveListen(env = process.env, cwd = process.cwd()) {
  const { file, stored } = storedConfig(env, cwd);

  const portFromEnv = env.HARTASK_PORT?.trim();
  const port = portFromEnv
    ? validPort(Number(portFromEnv), 'HARTASK_PORT')
    : stored.port !== undefined
      ? validPort(stored.port, `port in ${file}`)
      : DEFAULT_PORT;

  const hostFromEnv = env.HARTASK_HOST?.trim();
  const host = hostFromEnv
    ? validHost(hostFromEnv, 'HARTASK_HOST')
    : stored.host !== undefined
      ? validHost(stored.host, `host in ${file}`)
      : DEFAULT_HOST;

  return { port, host };
}
