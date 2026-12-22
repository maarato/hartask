/**
 * The providers the chat knows, as the defaults a person would otherwise look
 * up: where the API is, which variable usually holds the key, a few models that
 * call tools well, and the quirks of each one's dialect.
 *
 * Every one of them speaks the OpenAI chat completions protocol, so a preset is
 * configuration rather than code — but each bends it somewhere, and those bends
 * are written down here, next to the provider, instead of as special cases in
 * the client. Verified against each provider's documentation on 2026-12-09.
 *
 * The model lists go stale; that is why the model is a free text setting and
 * these are only suggestions. The first one is what an empty setting uses.
 */
export type ChatPreset = {
  id: string;
  label: string;
  baseUrl: string;
  /** The variable the provider's own tools read the key from. */
  keyEnv: string;
  /** Local servers answer without one. */
  requiresKey: boolean;
  models: string[];
  /**
   * Extra fields for the request body, by model. Each entry is a field the
   * provider needs for tools to work with that model at all, never a tuning.
   */
  bodyFor?: (model: string) => Record<string, unknown>;
  /**
   * What an assistant message that only called tools carries as content. The
   * spec says null; servers that render it through a chat template choke on
   * null and accept an empty string.
   */
  emptyContent?: null | '';
  /**
   * Gemini accepts a subset of JSON Schema: one type per field, and no object
   * with an empty list of properties.
   */
  geminiSchemas?: boolean;
  /**
   * Gemini 3 and later sign each turn that calls tools, and refuse the next
   * request unless the signature comes back with it.
   */
  replaysThoughtSignatures?: boolean;
  /** Mistral accepts only tool call ids of exactly nine letters and digits. */
  nineCharacterIds?: boolean;
  /** One line for the settings page: what to know before picking it. */
  note?: string;
};

/**
 * OpenAI's newest models (5.1 onwards) take tools on chat completions only
 * without reasoning. The original GPT-5 refuses `none`, so it is left alone.
 */
const openAiBody = (model: string): Record<string, unknown> =>
  /^gpt-(5\.\d|[6-9]|\d{2,})/.test(model.replace(/^openai\//, '')) ? { reasoning_effort: 'none' } : {};

export const CHAT_PRESETS: ChatPreset[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyEnv: 'OPENROUTER_API_KEY',
    requiresKey: true,
    models: [
      'anthropic/claude-haiku-5.5',
      'z-ai/glm-5.3-flash',
      'deepseek/deepseek-v4.1-flash-1017',
      'openai/gpt-6-luna'
    ],
    // DeepSeek reasons by default there too, and refuses a tools request whose
    // earlier turns come back without their reasoning. This client never sends
    // reasoning back, so it is turned off, as the DeepSeek preset does.
    bodyFor: (model) =>
      /^~?deepseek\/deepseek-v4/.test(model) ? { reasoning: { effort: 'none' } } : {},
    note: 'Un solo endpoint para cientos de modelos. Elige uno con soporte de tools; los que razonan por defecto pueden fallar tras una llamada.'
  },
  {
    id: 'groq',
    label: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    keyEnv: 'GROQ_API_KEY',
    requiresKey: true,
    models: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b'],
    note: 'Muy rápido. Si el modelo escribe mal una llamada, Groq la rechaza entera (tool_use_failed): reintenta o cambia de modelo.'
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    keyEnv: 'DEEPSEEK_API_KEY',
    requiresKey: true,
    models: ['deepseek-flash', 'deepseek-v4-pro'],
    // Thinking is on by default, and with tools it refuses any request that
    // does not send every earlier turn's reasoning back. Off, the turn is
    // faster and the history is the plain one every other provider gets.
    bodyFor: () => ({ thinking: { type: 'disabled' } })
  },
  {
    id: 'qwen',
    label: 'Qwen (Alibaba Cloud Model Studio)',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    keyEnv: 'DASHSCOPE_API_KEY',
    requiresKey: true,
    models: ['qwen3.8-flash', 'qwen3.7-plus', 'qwen4-max'],
    note: 'Endpoint de Singapur. La clave es de una región: China usa https://dashscope.aliyuncs.com/compatible-mode/v1 y EE. UU. https://dashscope-us.aliyuncs.com/compatible-mode/v1.'
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    keyEnv: 'OPENAI_API_KEY',
    requiresKey: true,
    models: ['gpt-5.4-mini', 'gpt-6-luna', 'gpt-5.6-luna'],
    bodyFor: openAiBody,
    note: 'Algunos modelos 6.x solo usan tools con la Responses API y no sirven aquí.'
  },
  {
    id: 'mistral',
    label: 'Mistral',
    baseUrl: 'https://api.mistral.ai/v1',
    keyEnv: 'MISTRAL_API_KEY',
    requiresKey: true,
    models: ['mistral-small-latest', 'mistral-large-latest', 'ministral-8b-latest'],
    nineCharacterIds: true
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyEnv: 'GEMINI_API_KEY',
    requiresKey: true,
    models: ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
    geminiSchemas: true,
    replaysThoughtSignatures: true
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    baseUrl: 'http://localhost:11434/v1',
    keyEnv: 'OLLAMA_API_KEY',
    requiresKey: false,
    models: ['qwen3.8:27b', 'gpt-oss:20b', 'qwen3:8b'],
    emptyContent: '',
    note: 'Nada sale de esta máquina. El modelo tiene que estar descargado y tener la etiqueta tools; con un contexto pequeño, Ollama corta el historial sin avisar.'
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (local)',
    baseUrl: 'http://localhost:1234/v1',
    keyEnv: 'LM_API_TOKEN',
    requiresKey: false,
    models: ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
    emptyContent: '',
    note: 'Nada sale de esta máquina. Usa un modelo con soporte nativo de tools (el martillo); los demás a veces escriben la llamada como texto.'
  },
  {
    id: 'custom',
    label: 'Otro compatible con OpenAI',
    baseUrl: '',
    keyEnv: 'HARTASK_CHAT_API_KEY',
    requiresKey: false,
    models: [],
    emptyContent: '',
    note: 'Cualquier API compatible con /chat/completions: pon la URL base y el modelo.'
  }
];

export function chatPreset(id: string): ChatPreset | null {
  return CHAT_PRESETS.find((preset) => preset.id === id) ?? null;
}

export function isChatPreset(id: string): boolean {
  return chatPreset(id) !== null;
}
