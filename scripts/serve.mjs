import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { launchEnvironment, ListenError, resolveListen } from './listen.mjs';

/**
 * Starts Next on the port and address this project is configured for.
 *
 * Both have to be chosen before Next binds them, which is before any of the
 * app's own code runs — so `next dev -p 43127` in package.json was the only
 * thing that ever decided the port, and the `port` in the config file was
 * decoration. That mattered as soon as a second project wanted Hartask at the
 * same time. The address followed for the same reason: Next listens on every
 * interface unless told otherwise, and a board anyone on the network can
 * change is not a default anyone chose. See scripts/listen.mjs.
 */

const mode = process.argv[2] === 'start' ? 'start' : 'dev';

// HARTASK_HOST or HARTASK_PORT in .env.local must mean the same thing here as
// on /settings, so the files are read before deciding — and the child still
// gets the environment as it was, to load them itself.
const { inherited, combined } = launchEnvironment(process.cwd(), mode === 'dev');

let listen;
try {
  listen = resolveListen(combined);
} catch (error) {
  if (!(error instanceof ListenError)) throw error;
  console.error(`[hartask] ${error.message}`);
  process.exit(1);
}
const { port, host } = listen;

// Next's own entry point rather than `npx`: on Windows that would mean
// spawning a .cmd, which Node refuses without a shell, and a shell brings
// quoting rules that have nothing to do with the job.
const nextCli = createRequire(import.meta.url).resolve('next/dist/bin/next');

// The resolved values go to Next and nowhere else. Setting HARTASK_PORT here
// would make the app report an environment override on every boot, and then
// tell the user their saved port cannot take effect — which would be a new
// lie in place of the old one. The app reads the same file and reaches the
// same answer; the variable stays what it should be, a real user override.
const child = spawn(process.execPath, [nextCli, mode, '-p', String(port), '-H', host], {
  stdio: 'inherit',
  env: inherited
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
