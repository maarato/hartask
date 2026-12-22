/**
 * One client for every provider the chat can use.
 *
 * OpenRouter, Groq, DeepSeek, Qwen, OpenAI, Mistral, Gemini, Ollama and LM
 * Studio all answer the same request — POST {base}/chat/completions with
 * `tools` — so the differences between them are a base URL and a handful of
 * quirks, not a client each. The quirks of the wire format are handled here;
 * the ones that belong to a provider are named in its preset.
 *
 * No SDK: a dependency per vendor for one HTTP call each is a lot of surface
 * for a local tool, and the OpenAI SDK would still need every quirk below.
 */

export type ProviderToolCall = {
  id: string;
  name: string;
  arguments: string;
  /**
   * Whatever the provider attached to the call that it expects back verbatim
   * — Gemini's thought signature. Opaque here.
   */
  extra?: unknown;
};

export type ProviderMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: {
        id: string;
        type: 'function';
        function: { name: string; arguments: string };
        extra_content?: unknown;
      }[];
    }
  | { role: 'tool'; tool_call_id: string; content: string };

export type ProviderTool = {
  type: 'function';
  function: { name: string; description: string; parameters?: Record<string, unknown> };
};

export type ProviderRequest = {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: ProviderMessage[];
  tools: ProviderTool[];
  signal?: AbortSignal;
  /** Fields the preset adds to the body for this model. */
  extraBody?: Record<string, unknown>;
  /**
   * How long the provider may stay silent before the call is given up. Idle
   * time, not total: a long answer that keeps arriving is fine, a connection
   * that sends nothing is not.
   */
  idleTimeoutMs?: number;
};

/** What one model turn produced, once the stream is over. */
export type ProviderTurn = {
  content: string;
  reasoning: string;
  toolCalls: ProviderToolCall[];
  finishReason: string | null;
};

export type ProviderEvent =
  | { type: 'text'; delta: string }
  | { type: 'reasoning'; delta: string }
  | { type: 'turn'; turn: ProviderTurn };

/**
 * A failure the person can act on. The message is written for them — which
 * setting to look at — and never carries the request, so it cannot carry the
 * key either.
 */
export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** Anything a fetch can be swapped for, so the tests drive the stream. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

function abortError(): Error {
  const error = new Error('The chat was stopped');
  error.name = 'AbortError';
  return error;
}

/** Joins without doubling or dropping the slash, whatever the setting ends with. */
export function completionsUrl(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '')}/chat/completions`;
}

export const DEFAULT_IDLE_TIMEOUT_MS = 120_000;

/** A single SSE line longer than this is not a chat stream. */
const LINE_LIMIT = 1_000_000;

/** Arguments past this are not a tool call anyone meant to make. */
const ARGUMENTS_LIMIT = 100_000;

/** How much of a provider's error body is worth showing. */
const ERROR_DETAIL_LENGTH = 400;

/** A provider's message as text, whatever shape it came in. */
function asText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return undefined;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

/**
 * The message inside a provider's error body. Every provider wraps it
 * differently: { error: { message } } for most, { detail } for Mistral, a root
 * array for Gemini.
 */
function errorDetail(body: string): string {
  let detail = body.trim();
  try {
    let parsed: unknown = JSON.parse(body);
    if (Array.isArray(parsed)) parsed = parsed[0];
    // Every field is read as unknown: Mistral nests a list under `message`, and
    // an error about an error would hide the one the person needs to see.
    const shaped = (parsed ?? {}) as { error?: unknown; message?: unknown; detail?: unknown };
    const fromError =
      typeof shaped.error === 'string'
        ? shaped.error
        : asText((shaped.error as { message?: unknown } | undefined)?.message);
    detail = fromError ?? asText(shaped.message) ?? asText(shaped.detail) ?? detail;
  } catch {
    // Not JSON: an HTML error page or plain text. Shown as it came, trimmed.
  }
  return detail.replace(/\s+/g, ' ').slice(0, ERROR_DETAIL_LENGTH);
}

function describeFailure(status: number, body: string): string {
  const detail = errorDetail(body);
  const aboutKey = /api[ _-]?key|authenticat|unauthori[sz]ed/i.test(detail);

  const hint =
    status === 401 || aboutKey
      ? 'El proveedor rechazó la clave. Revisa la clave del chat en Configuración (en Qwen, la clave es de una región).'
      : status === 403
        ? 'El proveedor rechazó la petición (por la cuenta, la región o el contenido); el motivo va entre paréntesis.'
        : status === 402
        ? 'No queda saldo en la cuenta del proveedor.'
        : status === 404
          ? 'El proveedor no encontró ese modelo o esa URL. Revisa el modelo y la URL base en Configuración.'
          : status === 413
            ? 'La conversación ya no cabe en lo que el proveedor acepta. Empieza una conversación nueva.'
            : status === 429
              ? 'El proveedor está limitando las peticiones. Espera un poco y vuelve a intentarlo.'
              : status === 400 || status === 422
                ? 'El proveedor no aceptó la petición. Si el mensaje habla de tools o funciones, ese modelo no sabe usarlas: elige otro.'
                : `El proveedor respondió ${status}.`;

  return detail ? `${hint} (${detail})` : hint;
}

type CallFragment = {
  index?: number;
  id?: string | null;
  function?: { name?: string | null; arguments?: string | null };
  extra_content?: unknown;
};

type ContentPart = { type?: string; text?: string; thinking?: unknown };

type ChunkPart = {
  content?: string | ContentPart[] | null;
  reasoning_content?: string | null;
  reasoning?: string | null;
  tool_calls?: CallFragment[];
};

type StreamChunk = {
  choices?: { delta?: ChunkPart; message?: ChunkPart; finish_reason?: string | null }[];
  error?: { message?: unknown } | string;
};

/**
 * Mistral sends content as a list of chunks when its model reasons — thinking
 * and text — and switches between a list and a string inside one stream.
 */
function splitContent(content: ChunkPart['content']): { text: string; thinking: string } {
  if (typeof content === 'string') return { text: content, thinking: '' };
  if (!Array.isArray(content)) return { text: '', thinking: '' };
  let text = '';
  let thinking = '';
  for (const part of content) {
    if (part.type === 'text' && typeof part.text === 'string') text += part.text;
    else if (part.type === 'thinking') {
      const inner = part.thinking;
      if (typeof inner === 'string') thinking += inner;
      else if (Array.isArray(inner)) {
        for (const piece of inner as ContentPart[]) {
          if (typeof piece.text === 'string') thinking += piece.text;
        }
      }
    }
  }
  return { text, thinking };
}

/**
 * Builds the calls out of their fragments.
 *
 * Streaming splits a call across chunks: the first carries the id and the
 * name, the rest slices of the arguments, and `index` says which call a slice
 * belongs to. Providers bend each part of that. Ollama and Gemini send a call
 * whole; Qwen sends an empty id and a null name on every later fragment;
 * Gemini has been seen without `index` at all. So: by index when there is one,
 * else by id, else a fragment that names a function starts a new call and one
 * that does not continues the last. An id or a name is set once and never
 * overwritten by an empty value.
 */
class CallAccumulator {
  private readonly calls: { id: string; name: string; arguments: string; extra?: unknown }[] = [];
  private readonly byIndex = new Map<number, number>();

  add(fragment: CallFragment) {
    let slot: number | undefined;
    if (typeof fragment.index === 'number') {
      slot = this.byIndex.get(fragment.index);
      if (slot === undefined) {
        slot = this.calls.push({ id: '', name: '', arguments: '' }) - 1;
        this.byIndex.set(fragment.index, slot);
      }
    } else if (fragment.id) {
      const found = this.calls.findIndex((call) => call.id === fragment.id);
      slot = found !== -1 ? found : this.calls.push({ id: '', name: '', arguments: '' }) - 1;
    } else if (fragment.function?.name || !this.calls.length) {
      slot = this.calls.push({ id: '', name: '', arguments: '' }) - 1;
    } else {
      slot = this.calls.length - 1;
    }

    const call = this.calls[slot];
    if (fragment.id && !call.id) call.id = fragment.id;
    if (fragment.function?.name && !call.name) call.name = fragment.function.name;
    if (fragment.extra_content !== undefined && call.extra === undefined) {
      call.extra = fragment.extra_content;
    }
    if (fragment.function?.arguments) {
      call.arguments += fragment.function.arguments;
      if (call.arguments.length > ARGUMENTS_LIMIT) {
        throw new ProviderError('El modelo mandó una llamada a una tool desproporcionada; se cortó.');
      }
    }
  }

  done(): ProviderToolCall[] {
    const seen = new Set<string>();
    return this.calls
      .filter((call) => call.name)
      .map((call, position) => {
        // A provider that sends no id still needs one, and one that reuses an
        // id inside a turn would have two results answer the same call: the
        // tool message is matched to its call by id alone.
        let id = call.id || `call${position + 1}`;
        while (seen.has(id)) id = `${id}x${position + 1}`;
        seen.add(id);
        return {
          id,
          name: call.name,
          // An empty string is how several providers say "no arguments".
          arguments: call.arguments.trim() ? call.arguments : '{}',
          ...(call.extra !== undefined ? { extra: call.extra } : {})
        };
      });
  }
}

/**
 * Sends one request and yields the turn as it arrives: text and reasoning as
 * deltas, then the complete turn last.
 *
 * Whether the model wants tools is decided by whether it sent any calls, not
 * by finish_reason: Gemini has answered "stop" with calls in hand, and Groq
 * sometimes sends no finish_reason at all.
 */
export async function* streamCompletion(
  request: ProviderRequest,
  fetchImpl: FetchLike = fetch
): AsyncGenerator<ProviderEvent> {
  const body: Record<string, unknown> = {
    ...request.extraBody,
    model: request.model,
    messages: request.messages,
    stream: true
  };
  // An empty list is refused by some providers; no tools means no field.
  if (request.tools.length) body.tools = request.tools;

  // Silence is the failure to watch for, so the clock restarts on every chunk.
  const idleMs = request.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const idle = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(), idleMs);
    // A pending timer must not keep a process alive that has nothing else to do.
    (timer as { unref?: () => void }).unref?.();
  };
  const signal = request.signal ? AbortSignal.any([request.signal, idle.signal]) : idle.signal;
  const stopped = () => {
    if (request.signal?.aborted) return abortError();
    return new ProviderError(`El proveedor dejó de responder durante ${Math.round(idleMs / 1000)} s.`);
  };

  arm();
  try {
    let response: Response;
    try {
      response = await fetchImpl(completionsUrl(request.baseUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
          ...(request.apiKey ? { Authorization: `Bearer ${request.apiKey}` } : {})
        },
        body: JSON.stringify(body),
        signal,
        // A redirect would re-send the board, and the key, to wherever it points.
        redirect: 'error',
        cache: 'no-store'
      });
    } catch {
      if (signal.aborted) throw stopped();
      // The cause is not quoted: Node words a bad header by quoting its value,
      // and the Authorization header's value is the key.
      throw new ProviderError(
        `No se pudo conectar con ${request.baseUrl}. Si es un servidor local (Ollama, LM Studio), ¿está arrancado? Si no, revisa la URL base.`
      );
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new ProviderError(describeFailure(response.status, text), response.status);
    }

    const calls = new CallAccumulator();
    let content = '';
    let reasoning = '';
    let finishReason: string | null = null;

    const absorb = function* (chunk: StreamChunk): Generator<ProviderEvent> {
      // OpenRouter reports a failure after the 200 as a chunk with an error.
      if (chunk.error) {
        const raw =
          typeof chunk.error === 'string' ? chunk.error : (chunk.error as { message?: unknown }).message;
        const message = asText(raw)?.replace(/\s+/g, ' ').slice(0, ERROR_DETAIL_LENGTH);
        throw new ProviderError(`El proveedor cortó la respuesta: ${message ?? 'error sin detalle'}`);
      }
      for (const choice of chunk.choices ?? []) {
        const part = choice.delta ?? choice.message;
        if (part) {
          const { text, thinking } = splitContent(part.content);
          // DeepSeek, Qwen and LM Studio call it reasoning_content; OpenRouter,
          // Groq and Ollama, reasoning; Mistral puts it in the content list.
          const thought = (part.reasoning_content ?? part.reasoning ?? '') + thinking;
          if (thought) {
            reasoning += thought;
            yield { type: 'reasoning', delta: thought };
          }
          if (text) {
            content += text;
            yield { type: 'text', delta: text };
          }
          for (const fragment of part.tool_calls ?? []) calls.add(fragment);
        }
        if (choice.finish_reason) finishReason = choice.finish_reason;
      }
    };

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('text/event-stream')) {
      // A provider that ignored stream:true answers the whole turn at once.
      const text = await response.text();
      let parsed: StreamChunk;
      try {
        parsed = JSON.parse(text) as StreamChunk;
      } catch {
        throw new ProviderError(
          'La respuesta del proveedor no se pudo leer. ¿La URL base apunta a una API compatible con OpenAI?'
        );
      }
      yield* absorb(parsed);
    } else {
      if (!response.body) throw new ProviderError('El proveedor respondió sin cuerpo.');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finished = false;

      // Stopping is the reader's job as well as fetch's. Not every fetch errors
      // a body it already handed over when its signal fires, and a read waiting
      // on a provider that went quiet would otherwise wait forever.
      const stop = () => {
        reader.cancel().catch(() => undefined);
      };
      signal.addEventListener('abort', stop, { once: true });

      const lines = function* (final: boolean): Generator<string> {
        let newline = buffer.indexOf('\n');
        while (newline !== -1) {
          yield buffer.slice(0, newline).replace(/\r$/, '');
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
        }
        if (final && buffer) {
          yield buffer;
          buffer = '';
        }
      };

      const handle = function* (line: string): Generator<ProviderEvent> {
        // Comments (": OPENROUTER PROCESSING", ": keep-alive") and event names
        // carry nothing.
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data) return;
        if (data === '[DONE]') {
          finished = true;
          return;
        }
        let chunk: StreamChunk;
        try {
          chunk = JSON.parse(data) as StreamChunk;
        } catch {
          // One malformed line should not lose the turn around it.
          return;
        }
        yield* absorb(chunk);
      };

      try {
        while (!finished && !signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          arm();
          buffer += decoder.decode(value, { stream: true });
          if (buffer.length > LINE_LIMIT && buffer.indexOf('\n') === -1) {
            throw new ProviderError('El proveedor mandó una línea sin fin; no parece un stream de chat.');
          }
          for (const line of lines(false)) {
            yield* handle(line);
            if (finished) break;
          }
        }
        // A cancelled read ends like a finished one; it must not pass for a turn.
        if (signal.aborted) throw stopped();
        buffer += decoder.decode();
        for (const line of lines(true)) yield* handle(line);
      } catch (error) {
        // Node's fetch errors the body when its signal fires, so a pending read
        // rejects with a bare AbortError instead of ending: same cause, same words.
        if (signal.aborted) throw stopped();
        throw error;
      } finally {
        signal.removeEventListener('abort', stop);
        reader.releaseLock();
        // Stop the download if the loop above left early.
        await response.body.cancel().catch(() => undefined);
      }
    }

    yield {
      type: 'turn',
      turn: { content, reasoning, toolCalls: calls.done(), finishReason }
    };
  } finally {
    clearTimeout(timer);
  }
}
