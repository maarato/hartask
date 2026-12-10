import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ChatWriteMode } from '@/lib/hartask/config';
import { createHartaskMcpServer } from '@/lib/mcp/server';
import type { ProviderTool } from '@/lib/hartask/chat/provider';

/**
 * The chat's hands are Hartask's own MCP tools.
 *
 * Not a second list of operations: the chat connects to the same server an
 * external agent reaches at /mcp, in process, and offers the model whatever
 * that server registers. A tool added there reaches the chat with no change
 * here, and the chat can never do something an agent could not — the rules,
 * the events and the attribution are the ones every agent already gets.
 */

/**
 * What the chat may do with each tool the server registers.
 *
 * - read: runs without asking.
 * - write: asks first, unless the person chose `auto`.
 * - instructional: always asks, even in `auto`. What these write is read by
 *   every agent that comes after — the Project Context, a checkpoint, a shared
 *   document, a prompt — so one sentence planted in a task description and
 *   repeated by the model would become an instruction to all of them.
 * - denied: never offered, and refused if the model names it anyway.
 *
 * Explicit on purpose, and the MCP annotations are not trusted alone: a test
 * fails when the server registers a tool this map does not name, so a new tool
 * reaches the chat only after someone has decided what it is. Until then it is
 * treated as instructional.
 */
export type ToolClass = 'read' | 'write' | 'instructional' | 'denied';

export const CHAT_TOOL_POLICY: Record<string, ToolClass> = {
  hartask_start_session: 'read',
  hartask_list_tasks: 'read',
  hartask_get_task: 'read',
  hartask_list_prompts: 'read',
  hartask_list_handoffs: 'read',
  hartask_get_context_doc: 'read',
  // Read-only here because the chat is not given `rescan` (FORCED_ARGUMENTS).
  hartask_get_harness: 'read',

  hartask_create_task: 'write',
  hartask_update_task: 'write',
  hartask_archive_task: 'write',
  hartask_add_note: 'write',
  hartask_record_event: 'write',

  hartask_write_project_context: 'instructional',
  hartask_update_handoff: 'instructional',
  hartask_write_context_doc: 'instructional',
  hartask_create_prompt: 'instructional',

  // Sends the whole board to another machine. A person does that from
  // /settings; a model told to by text it read on the board must not be able to.
  hartask_sync: 'denied',
  // The prompt queue is work for coding agents. Claiming takes it from them,
  // and completing or failing closes a run some agent is in the middle of.
  hartask_claim_next_prompt: 'denied',
  hartask_complete_prompt: 'denied',
  hartask_fail_prompt: 'denied',
  // Duplicates: hartask_start_session and hartask_update_task say the same.
  // Two names for one call only spends a small model's attention.
  hartask_get_context: 'denied',
  hartask_claim_task: 'denied'
};

export function toolClass(name: string): ToolClass {
  return CHAT_TOOL_POLICY[name] ?? 'instructional';
}

/**
 * Arguments the chat fills in itself and hides from the model. A prompt the
 * chat queues is a DRAFT a person promotes, never READY work a coding agent
 * would pick up on the chat's word; the chat reads the stored harness scan and
 * does not walk the disk.
 */
const FORCED_ARGUMENTS: Record<string, Record<string, unknown>> = {
  hartask_create_prompt: { status: 'DRAFT' },
  hartask_get_harness: { rescan: false }
};

/** Defaults the model may override: a whole board rarely fits a small context. */
const DEFAULT_ARGUMENTS: Record<string, Record<string, unknown>> = {
  hartask_list_tasks: { compact: true }
};

/**
 * Resources the chat does not read. The settings can carry a sync URL with a
 * credential in it and the machine's paths, and none of it answers a question
 * about the work; the task list duplicates hartask_list_tasks without its filters.
 */
const EXCLUDED_RESOURCES = new Set(['hartask://settings', 'hartask://tasks']);

/**
 * Who the board says made a change. Set here rather than left to the model,
 * which would otherwise sign writes with whatever name it thought of.
 */
export const CHAT_AGENT_ID = 'chat';
const SIGNATURE_FIELDS = ['agent_id', 'agent_run_id'];

/** Reads every resource the server publishes; not an MCP tool of its own. */
export const READ_RESOURCE_TOOL = 'hartask_read_resource';

export type ChatTool = {
  name: string;
  description: string;
  /** JSON Schema for the model, without the fields Hartask fills in itself. */
  parameters: Record<string, unknown>;
  kind: Exclude<ToolClass, 'denied'>;
  /** Shorthand for kind === 'read'. */
  readOnly: boolean;
  /** Replaces what was there rather than adding to it, so the approval says so. */
  destructive: boolean;
  /** Which signature fields the real schema has, to be filled in on the call. */
  signs: string[];
};

/** Whether this tool may run at all in this write mode. */
export function permitted(tool: ChatTool, mode: ChatWriteMode): boolean {
  return tool.kind === 'read' || mode !== 'read';
}

/** Whether a call to this tool waits for the person, in this write mode. */
export function needsApproval(tool: ChatTool, mode: ChatWriteMode): boolean {
  if (!permitted(tool, mode) || tool.kind === 'read') return false;
  if (tool.kind === 'instructional') return true;
  return mode !== 'auto';
}

export type ToolOutcome = { ok: boolean; text: string };

/** Fields that identify a row for sync. They cost tokens and tell the model nothing. */
const NOISE_KEYS = new Set(['uuid', 'origin', 'lamport', 'synced_lamport']);

/**
 * A large board does not fit in a small model's context. Past this the output
 * is cut, and the model is told how to ask for less rather than left to guess
 * why the list stops.
 */
export const TOOL_OUTPUT_LIMIT = 24_000;

function stripNoise(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripNoise);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (NOISE_KEYS.has(key)) continue;
      out[key] = stripNoise(entry);
    }
    return out;
  }
  return value;
}

/** Compact JSON without the sync fields, cut to the limit with a way forward. */
export function compactOutput(text: string, limit = TOOL_OUTPUT_LIMIT): string {
  let compact = text;
  try {
    compact = JSON.stringify(stripNoise(JSON.parse(text)));
  } catch {
    // Plain text, such as "The queue is empty": already as short as it gets.
  }
  if (compact.length <= limit) return compact;
  return (
    `${compact.slice(0, limit)}\n[Cortado: la respuesta tenía ${compact.length} caracteres. ` +
    'Pide menos: filtra por status, usa include_closed false o lee una task concreta.]'
  );
}

/**
 * JSON Schema keywords some providers refuse in a tool definition. Gemini's
 * OpenAI endpoint rejects `$schema` and `additionalProperties`, and none of
 * them changes what a model can send.
 */
const UNSUPPORTED_SCHEMA_KEYS = new Set(['$schema', 'additionalProperties']);

function cleanSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cleanSchema);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (UNSUPPORTED_SCHEMA_KEYS.has(key)) continue;
      out[key] = cleanSchema(entry);
    }
    return out;
  }
  return value;
}

/**
 * `"type": ["string", "null"]` is how zod writes a field that may be null. Some
 * providers (Gemini among them) accept one type per field, so for those the
 * null is dropped: the model can still leave the field out, and loses only the
 * explicit null that clears it.
 */
function singleTypes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(singleTypes);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === 'type' && Array.isArray(entry)) {
        const concrete = entry.filter((type) => type !== 'null');
        out.type = concrete.length === 1 ? concrete[0] : concrete;
      } else {
        out[key] = singleTypes(entry);
      }
    }
    return out;
  }
  return value;
}

/** The schema the model sees: the real one, minus what Hartask fills in itself. */
export function schemaForModel(
  inputSchema: Record<string, unknown>,
  options: { hidden?: string[]; singleTypes?: boolean } = {}
): {
  parameters: Record<string, unknown>;
  signs: string[];
} {
  let schema = cleanSchema(inputSchema) as Record<string, unknown>;
  if (options.singleTypes) schema = singleTypes(schema) as Record<string, unknown>;
  const properties = { ...((schema.properties as Record<string, unknown> | undefined) ?? {}) };
  const signs = SIGNATURE_FIELDS.filter((field) => field in properties);
  const hidden = [...signs, ...(options.hidden ?? [])];
  for (const field of hidden) delete properties[field];

  const required = Array.isArray(schema.required)
    ? (schema.required as string[]).filter((field) => !hidden.includes(field))
    : [];

  const parameters: Record<string, unknown> = { ...schema, type: 'object', properties };
  if (required.length) parameters.required = required;
  else delete parameters.required;
  return { parameters, signs };
}

/**
 * One connection to Hartask's MCP server for the length of one chat request.
 * Close it when the request ends.
 */
export class HartaskToolbox {
  private constructor(
    private readonly client: Client,
    private readonly closeServer: () => Promise<void>,
    readonly tools: ChatTool[],
    private readonly geminiSchemas: boolean
  ) {}

  /**
   * Every write mode offers the same tools. Read-only refuses a write when it
   * is called rather than hiding it: a model that saw a tool earlier in the
   * conversation calls it again, and Groq rejects the whole turn when the tool
   * it names is not in the list.
   */
  static async open(options: { geminiSchemas?: boolean } = {}): Promise<HartaskToolbox> {
    const server = createHartaskMcpServer();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);

    const client = new Client({ name: 'hartask-chat', version: '0.1.0' });
    await client.connect(clientSide);

    try {
      const listed = await client.listTools();
      const tools: ChatTool[] = [];

      for (const tool of listed.tools) {
        const kind = toolClass(tool.name);
        if (kind === 'denied') continue;

        const { parameters, signs } = schemaForModel(
          tool.inputSchema as unknown as Record<string, unknown>,
          {
            hidden: Object.keys(FORCED_ARGUMENTS[tool.name] ?? {}),
            singleTypes: options.geminiSchemas
          }
        );
        tools.push({
          name: tool.name,
          description: tool.description ?? tool.name,
          parameters,
          kind,
          readOnly: kind === 'read',
          // The spec's default is destructive; only an explicit false means it adds.
          destructive: kind !== 'read' && tool.annotations?.destructiveHint !== false,
          signs
        });
      }

      tools.push(await resourceTool(client));
      return new HartaskToolbox(client, () => server.close(), tools, options.geminiSchemas === true);
    } catch (error) {
      await client.close().catch(() => undefined);
      await server.close().catch(() => undefined);
      throw error;
    }
  }

  find(name: string): ChatTool | undefined {
    return this.tools.find((tool) => tool.name === name);
  }

  forProvider(): ProviderTool[] {
    return this.tools.map((tool) => {
      const empty = !Object.keys((tool.parameters.properties as object | undefined) ?? {}).length;
      return {
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          // Gemini refuses an object with no properties; a tool that takes
          // nothing simply has no parameters there.
          ...(empty && this.geminiSchemas ? {} : { parameters: tool.parameters })
        }
      };
    });
  }

  /**
   * Runs a call the loop has already decided may run. The arguments are what
   * the model sent; the signature is added here, over anything it sent.
   */
  async call(name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
    const tool = this.find(name);
    if (!tool) return { ok: false, text: `No existe la tool ${name} en este chat.` };

    if (name === READ_RESOURCE_TOOL) {
      // Checked in the form the server will resolve: the URL parser drops tabs
      // and line breaks and lowercases the scheme, so `hartask://set<TAB>tings`
      // must be refused as what it becomes, not passed as what it looks like.
      let uri = '';
      try {
        uri = new URL(typeof args.uri === 'string' ? args.uri : '').href;
      } catch {
        // Not a URL at all: refused below.
      }
      if (!uri.startsWith('hartask://') || EXCLUDED_RESOURCES.has(uri)) {
        return { ok: false, text: 'uri has to be one of the hartask:// resources listed in the tool.' };
      }
      try {
        const result = await this.client.readResource({ uri });
        const text = result.contents
          .map((content) => ('text' in content && typeof content.text === 'string' ? content.text : ''))
          .join('\n');
        return { ok: true, text: compactOutput(text) };
      } catch (error) {
        return { ok: false, text: (error as Error).message };
      }
    }

    // Defaults under what the model sent, the forced fields and the signature
    // over it: whatever the model put there, these are what the server gets.
    const signed: Record<string, unknown> = {
      ...DEFAULT_ARGUMENTS[name],
      ...args,
      ...FORCED_ARGUMENTS[name]
    };
    for (const field of tool.signs) signed[field] = CHAT_AGENT_ID;

    try {
      const result = await this.client.callTool({ name, arguments: signed });
      const content = Array.isArray(result.content) ? result.content : [];
      const text = content
        .map((part: { type?: string; text?: unknown }) =>
          part.type === 'text' && typeof part.text === 'string' ? part.text : ''
        )
        .join('\n');
      return { ok: result.isError !== true, text: compactOutput(text) };
    } catch (error) {
      // A schema the arguments do not satisfy lands here, worded by the SDK.
      // The model reads it and can correct itself on the next round.
      return { ok: false, text: (error as Error).message };
    }
  }

  async close(): Promise<void> {
    await this.client.close().catch(() => undefined);
    await this.closeServer().catch(() => undefined);
  }
}

/**
 * The resources the server publishes, offered as one read tool.
 *
 * Several things the board holds have no tool of their own — the prompt
 * queue, the recent history, the index of documents — because
 * an MCP client reads them as resources. A chat model only knows tools, so
 * this is the one door to all of them, listed from what the server actually
 * serves rather than from a copy here.
 */
async function resourceTool(client: Client): Promise<ChatTool> {
  const [resources, templates] = await Promise.all([
    client.listResources(),
    client.listResourceTemplates()
  ]);

  const lines = [
    ...resources.resources
      .filter((resource) => !EXCLUDED_RESOURCES.has(resource.uri))
      .map((resource) => `- ${resource.uri}: ${resource.description ?? resource.name}`),
    ...templates.resourceTemplates.map(
      (template) => `- ${template.uriTemplate}: ${template.description ?? template.name}`
    )
  ];

  return {
    name: READ_RESOURCE_TOOL,
    description:
      'Read one of the resources this Hartask publishes. Use it for what has no tool of its ' +
      'own, such as the prompt queue or the recent history. Available:\n' +
      lines.join('\n'),
    parameters: {
      type: 'object',
      properties: {
        uri: { type: 'string', description: 'One of the hartask:// URIs listed above' }
      },
      required: ['uri']
    },
    kind: 'read',
    readOnly: true,
    destructive: false,
    signs: []
  };
}
