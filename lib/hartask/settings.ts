import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isChatPreset } from '@/lib/hartask/chat/presets';
import {
  configPath,
  ENV_KEYS,
  isChatWriteMode,
  envOverrideFor,
  loadConfig,
  readStoredConfig,
  resetConfigCache,
  type EnvBackedKey,
  type HartaskConfig
} from '@/lib/hartask/config';

/**
 * Settings live in hartask.config.json rather than in SQLite. The loader
 * already resolves env > file > default, so writing the file keeps that chain
 * intact; a settings table would have added a fourth level to it.
 *
 * Only values that take effect immediately are editable. Port, database and
 * project root are read at boot, so offering them here would let someone save
 * a change that silently does nothing until a restart.
 */
export const EDITABLE_KEYS = [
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
] as const;
export type EditableKey = (typeof EDITABLE_KEYS)[number];

export type SettingView = {
  key: keyof HartaskConfig;
  label: string;
  value: string | number | boolean;
  editable: boolean;
  /** A secret: settable, never read back. The value is replaced by a marker. */
  secret?: boolean;
  /**
   * Present when an environment variable is winning over the stored value.
   * A secret's value is masked here too: the marker only says a variable is
   * set, because a value read back is a value that can leak.
   */
  override: { name: string; value: string } | null;
  note?: string;
};

/** The one place that decides a secret is never handed back. */
const SECRET_KEYS = new Set<keyof HartaskConfig>(['syncToken', 'chatApiKey']);

function mask(configured: boolean): string {
  return configured ? 'configurado' : 'sin configurar';
}

const LABELS: Record<keyof HartaskConfig, string> = {
  projectName: 'Nombre del proyecto',
  archiveReminderThreshold: 'Umbral de recordatorio de archivado',
  autoArchive: 'Archivar automáticamente al pasar el umbral',
  syncUrl: 'Hartask remoto con el que sincronizar',
  syncToken: 'Secreto compartido de sincronización',
  syncProjectId: 'Proyecto en el almacén remoto',
  chatProvider: 'Proveedor del chat',
  chatBaseUrl: 'URL base del proveedor',
  chatModel: 'Modelo',
  chatApiKey: 'Clave del proveedor',
  chatWrites: 'Qué puede cambiar el chat',
  port: 'Puerto',
  host: 'Dirección donde escucha',
  allowedHosts: 'Nombres permitidos además de localhost y las IP',
  database: 'Base de datos',
  projectRoot: 'Raíz del proyecto',
  harnessScan: 'Escaneo del harness'
};

const RESTART_NOTE = 'Se lee al arrancar; cambiarlo aquí no tendría efecto hasta reiniciar.';

/**
 * Not editable here on purpose: opening the board to the network is something
 * to decide in the file or the environment, not with a click on the page that
 * the network would then reach.
 */
const HOST_NOTE =
  'Se elige al arrancar. 127.0.0.1 es solo este equipo; 0.0.0.0 abre el board a la red local, ' +
  'donde cualquiera puede leerlo y cambiarlo. Se cambia con HARTASK_HOST o host en el archivo.';

/**
 * The port is the one editable setting that does not take effect immediately:
 * Next binds it before any of this runs, so the launcher reads it at boot. The
 * note says that plainly instead of implying the change is already live.
 */
const PORT_NOTE = 'Se aplica al reiniciar el servidor: el puerto se elige antes de arrancar.';

const ENV_BACKED = new Set<string>(Object.keys(ENV_KEYS));

function overrideFor(key: keyof HartaskConfig) {
  const override = ENV_BACKED.has(key) ? envOverrideFor(key as EnvBackedKey) : null;
  if (!override) return null;
  // The masking below used to live only on `value`, so the secret escaped
  // through the override instead. Both paths go through the same rule now.
  return SECRET_KEYS.has(key) ? { ...override, value: mask(Boolean(override.value)) } : override;
}

export function listSettings(): SettingView[] {
  const config = loadConfig();

  const editable: SettingView[] = EDITABLE_KEYS.map((key) => ({
    key,
    label: LABELS[key],
    // A secret is reported as configured or not, never handed back.
    value: SECRET_KEYS.has(key) ? mask(Boolean(config[key])) : config[key],
    editable: true,
    secret: SECRET_KEYS.has(key),
    ...(key === 'port' ? { note: PORT_NOTE } : {}),
    override: overrideFor(key)
  }));

  const readOnly: SettingView[] = (['host', 'allowedHosts', 'database', 'projectRoot'] as const).map(
    (key) => {
      const value = config[key];
      return {
        key,
        label: LABELS[key],
        // A list reads as one line; none at all is said, not left blank.
        value: Array.isArray(value) ? value.join(', ') || '(ninguno)' : value,
        editable: false,
        override: overrideFor(key),
        note: key === 'host' ? HOST_NOTE : RESTART_NOTE
      };
    }
  );

  return [...editable, ...readOnly];
}

/**
 * The effective configuration with its secrets replaced by markers.
 *
 * `GET /api/settings` hands this to whoever asks, and nothing about reaching
 * the port proves the caller should hold the sync token.
 */
export function redactedConfig(): HartaskConfig {
  const config = loadConfig();
  const redacted = { ...config };
  for (const key of SECRET_KEYS) {
    if (typeof redacted[key] === 'string') {
      (redacted as Record<string, unknown>)[key] = mask(Boolean(config[key]));
    }
  }
  return redacted;
}

export type SettingsPatch = Partial<Pick<HartaskConfig, EditableKey>> & {
  /** Forgets the stored chat key. An empty chatApiKey cannot say that: it means "keep it". */
  clearChatApiKey?: boolean;
};

/** A base URL the server will fetch: http or https, or nothing for the preset's own. */
function checkBaseUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('chatBaseUrl must be a full URL, such as https://openrouter.ai/api/v1');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('chatBaseUrl must be an http or https URL');
  }
  // A credential in the URL would be shown back on every page that names the
  // URL; the key has a field of its own for that reason.
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('chatBaseUrl cannot carry a user, a password, a query or a fragment');
  }
  return trimmed;
}

/**
 * What a key can look like. Anything else is a paste gone wrong — a newline, a
 * space, an invisible character — and fetch would reject it with an error that
 * quotes the whole value, so it is refused here, without being quoted.
 */
export function isUsableKey(value: string): boolean {
  return /^[!-~]+$/.test(value);
}

/**
 * Merges the patch into what the file already holds — never into the effective
 * config — so an environment override is not accidentally written to disk as
 * if the user had chosen it.
 */
export function saveSettings(patch: SettingsPatch): HartaskConfig {
  const stored = readStoredConfig();
  const next: Partial<HartaskConfig> = { ...stored };

  if (patch.projectName !== undefined) next.projectName = patch.projectName;
  if (patch.autoArchive !== undefined) next.autoArchive = patch.autoArchive;
  if (patch.syncUrl !== undefined) next.syncUrl = patch.syncUrl;
  if (patch.syncProjectId !== undefined) next.syncProjectId = patch.syncProjectId;
  if (patch.chatProvider !== undefined) {
    // Empty turns the chat off; anything else has to be a preset the chat knows.
    if (patch.chatProvider && !isChatPreset(patch.chatProvider)) {
      throw new Error(`chatProvider is not a known provider: ${patch.chatProvider}`);
    }
    next.chatProvider = patch.chatProvider;
  }
  if (patch.chatBaseUrl !== undefined) next.chatBaseUrl = checkBaseUrl(patch.chatBaseUrl);
  // A stored key belongs to the provider it was entered for. Pointing the chat
  // somewhere else without entering a key again would hand the old one to
  // the new address on the next message, so the old one is forgotten instead.
  const movedProvider = (next.chatProvider ?? '') !== (stored.chatProvider ?? '');
  const movedUrl = (next.chatBaseUrl ?? '') !== (stored.chatBaseUrl ?? '');
  if ((movedProvider || movedUrl) && !patch.chatApiKey) delete next.chatApiKey;
  if (patch.chatModel !== undefined) next.chatModel = patch.chatModel.trim();
  if (patch.chatWrites !== undefined) {
    if (!isChatWriteMode(patch.chatWrites)) {
      throw new Error('chatWrites must be ask, auto or read');
    }
    next.chatWrites = patch.chatWrites;
  }
  // Same rule as the sync token: the field is never pre-filled, so empty keeps
  // what is stored, and forgetting it is its own explicit choice.
  if (patch.clearChatApiKey) delete next.chatApiKey;
  else if (patch.chatApiKey) {
    const key = patch.chatApiKey.trim();
    if (!isUsableKey(key)) {
      throw new Error('chatApiKey has characters a key cannot have (spaces, line breaks or invisible ones)');
    }
    next.chatApiKey = key;
  }
  // An empty submission leaves the stored secret alone, so saving the rest of
  // the form does not wipe a token the page never showed.
  if (patch.syncToken) next.syncToken = patch.syncToken;
  if (patch.port !== undefined) {
    const port = Math.trunc(patch.port);
    // Below 1024 needs privileges and above 65535 does not exist, so either is
    // a typo that would only surface as a server that refuses to start.
    if (!Number.isFinite(port) || port < 1024 || port > 65535) {
      throw new Error('port must be a whole number between 1024 and 65535');
    }
    next.port = port;
  }
  if (patch.archiveReminderThreshold !== undefined) {
    const threshold = Math.trunc(patch.archiveReminderThreshold);
    if (!Number.isFinite(threshold) || threshold < 0) {
      throw new Error('archiveReminderThreshold must be a non-negative number');
    }
    next.archiveReminderThreshold = threshold;
  }

  const file = configPath();
  mkdirSync(dirname(file), { recursive: true });

  // Write then rename, so an interrupted save cannot leave the config file
  // half written and unparseable.
  const temp = join(dirname(file), `.${Date.now()}.hartask.config.tmp`);
  writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  renameSync(temp, file);

  resetConfigCache();
  return loadConfig();
}
