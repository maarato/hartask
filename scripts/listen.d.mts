/** Types for scripts/listen.mjs, which the launcher runs as plain JavaScript. */
export declare const DEFAULT_PORT: number;
export declare const DEFAULT_HOST: string;
export declare class ListenError extends Error {}
export declare function launchEnvironment(
  cwd?: string,
  dev?: boolean
): { inherited: Record<string, string | undefined>; combined: Record<string, string | undefined> };
export declare function resolveListen(
  env?: Record<string, string | undefined>,
  cwd?: string
): { port: number; host: string };
