import { ENV_KEYS, loadConfig, type ChatWriteMode } from '@/lib/hartask/config';
import { isUsableKey } from '@/lib/hartask/settings';
import { chatPreset, type ChatPreset } from '@/lib/hartask/chat/presets';

/**
 * The chat settings as the chat uses them: the preset's defaults filled in
 * under whatever the user set.
 */
export type ResolvedChatSettings = {
  /** True when a turn can be attempted. `reason` says what is missing otherwise. */
  ready: boolean;
  reason: string | null;
  preset: ChatPreset | null;
  baseUrl: string;
  model: string;
  apiKey: string;
  /** Where the key came from, by name only. Null when there is none. */
  keySource: string | null;
  writes: ChatWriteMode;
};

function hostOf(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Where the key comes from, in order: the chat's own variable, the config
 * file, then the variable the provider's own tools use. The last one is what
 * lets someone who already exports GROQ_API_KEY pick Groq and be done — and it
 * is only ever sent to that provider's own host. A key read from a variable
 * someone set for another purpose must not follow a base URL anywhere else.
 */
function resolveKey(
  preset: ChatPreset | null,
  baseUrl: string
): { key: string; source: string | null } {
  // The order every Hartask setting follows: its own variable, then the file.
  // HARTASK_CHAT_API_KEY names no provider and goes to whichever one is picked,
  // which is why /settings shows the URL it is about to go to.
  const own = process.env[ENV_KEYS.chatApiKey]?.trim();
  if (own) return { key: own, source: ENV_KEYS.chatApiKey };

  const stored = loadConfig().chatApiKey.trim();
  if (stored) return { key: stored, source: 'hartask.config.json' };

  if (preset?.keyEnv && preset.baseUrl && hostOf(baseUrl) === hostOf(preset.baseUrl)) {
    const conventional = process.env[preset.keyEnv]?.trim();
    if (conventional) return { key: conventional, source: preset.keyEnv };
  }
  return { key: '', source: null };
}

export function resolveChatSettings(): ResolvedChatSettings {
  const config = loadConfig();
  const preset = config.chatProvider ? chatPreset(config.chatProvider) : null;
  const baseUrl = (config.chatBaseUrl.trim() || preset?.baseUrl || '').replace(/\/+$/, '');
  const model = config.chatModel.trim() || preset?.models[0] || '';
  const { key, source } = resolveKey(preset, baseUrl);

  let reason: string | null = null;
  if (!config.chatProvider) {
    reason = 'El chat está apagado: elige un proveedor en Configuración.';
  } else if (!preset) {
    reason = `El proveedor configurado (${config.chatProvider}) no es uno que el chat conozca.`;
  } else if (!baseUrl) {
    reason = 'Falta la URL base del proveedor.';
  } else if (!model) {
    reason = 'Falta el modelo.';
  } else if (preset.requiresKey && !key) {
    reason = `Falta la clave de ${preset.label}: ponla en Configuración o en ${preset.keyEnv}.`;
  } else if (key && !isUsableKey(key)) {
    // Named by where it came from, never quoted.
    reason = `La clave de ${source} tiene espacios, saltos de línea u otros caracteres que una clave no lleva.`;
  }

  return {
    ready: reason === null,
    reason,
    preset,
    baseUrl,
    model,
    apiKey: key,
    keySource: source,
    writes: config.chatWrites
  };
}

/** What can be shown to anyone: everything except the key itself. */
export function chatStatus() {
  const settings = resolveChatSettings();
  return {
    ready: settings.ready,
    reason: settings.reason,
    provider: settings.preset && { id: settings.preset.id, label: settings.preset.label },
    // Without any credential a URL might carry, though settings refuse one.
    base_url: settings.baseUrl ? settings.baseUrl.replace(/\/\/[^/@]*@/, '//') : null,
    model: settings.model || null,
    writes: settings.writes,
    key: settings.apiKey ? 'configurado' : 'sin configurar',
    key_source: settings.keySource
  };
}
