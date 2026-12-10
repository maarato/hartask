import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatWriteMode } from '@/lib/hartask/config';
import {
  MAX_CALLS_PER_TURN,
  MAX_ROUNDS,
  nineCharacterId,
  runChatTurn,
  toProviderMessages,
  type ChatStreamEvent,
  type ChatTurnInput
} from '@/lib/hartask/chat/loop';
import { chatPreset } from '@/lib/hartask/chat/presets';
import {
  completionsUrl,
  ProviderError,
  streamCompletion,
  type FetchLike,
  type ProviderEvent,
  type ProviderTurn
} from '@/lib/hartask/chat/provider';
import type { ResolvedChatSettings } from '@/lib/hartask/chat/settings';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  CHAT_TOOL_POLICY,
  compactOutput,
  HartaskToolbox,
  needsApproval,
  READ_RESOURCE_TOOL
} from '@/lib/hartask/chat/tools';
import { createHartaskMcpServer } from '@/lib/mcp/server';
import { toChatItems } from '@/lib/hartask/chat/view';
import {
  appendMessage,
  createConversation,
  listConversations,
  listMessages,
  pendingToolCalls
} from '@/lib/hartask/repositories/chat';
import { createPrompt, listPrompts } from '@/lib/hartask/repositories/prompts';
import { createTask, getTaskByRef, listEvents, listTasks } from '@/lib/hartask/repositories/tasks';
import { hartaskToolNames } from '@/lib/mcp/server';
import { resetDb } from './helpers';

beforeEach(() => resetDb());

// ---------------------------------------------------------------------------
// A scripted provider
// ---------------------------------------------------------------------------

function sse(chunks: unknown[], { done = true }: { done?: boolean } = {}): Response {
  const body =
    chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') +
    (done ? 'data: [DONE]\n\n' : '');
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

const textTurn = (text: string) =>
  sse([
    { choices: [{ delta: { role: 'assistant', content: text.slice(0, 3) } }] },
    { choices: [{ delta: { content: text.slice(3) } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] }
  ]);

type Call = { id: string; name: string; args: Record<string, unknown> };

const callTurn = (calls: Call[], text = '') =>
  sse([
    ...(text ? [{ choices: [{ delta: { content: text } }] }] : []),
    ...calls.map((call, index) => ({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index,
                id: call.id,
                type: 'function',
                function: { name: call.name, arguments: JSON.stringify(call.args) }
              }
            ]
          }
        }
      ]
    })),
    { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }
  ]);

/** Answers each request with the next scripted response, and keeps the bodies. */
function scripted(responses: Response[]) {
  const requests: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    requests.push({
      url,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
      headers: init.headers as Record<string, string>
    });
    const next = responses.shift();
    if (!next) throw new Error('The provider was asked for more turns than the test scripted');
    return next;
  };
  return { fetchImpl, requests };
}

function settings(writes: ChatWriteMode = 'ask', presetId = 'openrouter'): ResolvedChatSettings {
  return {
    ready: true,
    reason: null,
    preset: chatPreset(presetId),
    baseUrl: 'https://provider.test/v1',
    model: 'test-model',
    apiKey: 'sk-test-secret',
    keySource: 'test',
    writes
  };
}

async function turn(
  input: ChatTurnInput,
  responses: Response[],
  writes: ChatWriteMode = 'ask'
) {
  const events: ChatStreamEvent[] = [];
  const provider = scripted(responses);
  await runChatTurn(input, (event) => events.push(event), {
    settings: settings(writes),
    fetchImpl: provider.fetchImpl,
    today: '2026-12-09'
  });
  const conversation = events.find((event) => event.type === 'conversation');
  return {
    events,
    requests: provider.requests,
    conversationId:
      conversation?.type === 'conversation' ? conversation.id : (input.conversationId ?? null)
  };
}

async function collect(stream: AsyncGenerator<ProviderEvent>) {
  const events: ProviderEvent[] = [];
  for await (const event of stream) events.push(event);
  const last = events[events.length - 1];
  return { events, turn: (last.type === 'turn' ? last.turn : null) as ProviderTurn };
}

const request = {
  baseUrl: 'https://provider.test/v1',
  apiKey: 'sk-test-secret',
  model: 'm',
  messages: [{ role: 'user' as const, content: 'hola' }],
  tools: []
};

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

describe('the provider client', () => {
  it('joins the base URL without doubling or dropping the slash', () => {
    expect(completionsUrl('https://openrouter.ai/api/v1')).toBe(
      'https://openrouter.ai/api/v1/chat/completions'
    );
    expect(completionsUrl('https://openrouter.ai/api/v1//')).toBe(
      'https://openrouter.ai/api/v1/chat/completions'
    );
  });

  it('streams text as it arrives and hands back the whole turn at the end', async () => {
    const { fetchImpl, requests } = scripted([textTurn('Hola, mundo')]);
    const { events, turn: result } = await collect(streamCompletion(request, fetchImpl));

    expect(events.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta)).toEqual([
      'Hol',
      'a, mundo'
    ]);
    expect(result).toMatchObject({ content: 'Hola, mundo', toolCalls: [], finishReason: 'stop' });
    expect(requests[0].body).toMatchObject({ model: 'm', stream: true });
    // No tools means no field, which some providers refuse as an empty list.
    expect(requests[0].body).not.toHaveProperty('tools');
    expect(requests[0].headers.Authorization).toBe('Bearer sk-test-secret');
  });

  it('builds parallel tool calls out of fragments split across chunks', async () => {
    const { fetchImpl } = scripted([
      sse([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'hartask_get_task', arguments: '' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 1, id: 'b', function: { name: 'hartask_list_tasks', arguments: '{"incl' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"id":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"TASK-001"}' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: 'ude_closed":false}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }] }
      ])
    ]);
    const { turn: result } = await collect(streamCompletion(request, fetchImpl));

    expect(result.toolCalls).toEqual([
      { id: 'a', name: 'hartask_get_task', arguments: '{"id":"TASK-001"}' },
      { id: 'b', name: 'hartask_list_tasks', arguments: '{"include_closed":false}' }
    ]);
  });

  it('copes with the provider quirks: no index, a repeated name, no id, no arguments', async () => {
    const { fetchImpl } = scripted([
      sse([
        // No index and the id repeated on every fragment, the way some send it.
        { choices: [{ delta: { tool_calls: [{ id: 'x', function: { name: 'hartask_get_task', arguments: '{"id":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ id: 'x', function: { name: 'hartask_get_task', arguments: '"TASK-002"}' } }] } }] },
        // A second call with no id and no arguments at all.
        { choices: [{ delta: { tool_calls: [{ index: 5, function: { name: 'hartask_start_session' } }] } }] }
      ])
    ]);
    const { turn: result } = await collect(streamCompletion(request, fetchImpl));

    expect(result.toolCalls).toEqual([
      { id: 'x', name: 'hartask_get_task', arguments: '{"id":"TASK-002"}' },
      { id: 'call2', name: 'hartask_start_session', arguments: '{}' }
    ]);
  });

  it('keeps whole calls apart when they come with no index and no id, as Gemini sends them', async () => {
    const { fetchImpl } = scripted([
      sse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    function: { name: 'hartask_get_task', arguments: '{"id":"TASK-001"}' },
                    extra_content: { google: { thought_signature: 'sig' } }
                  },
                  { function: { name: 'hartask_list_tasks', arguments: '{}' } }
                ]
              }
            }
          ]
        },
        // Gemini has answered "stop" with calls in hand.
        { choices: [{ delta: {}, finish_reason: 'stop' }] }
      ])
    ]);
    const { turn: result } = await collect(streamCompletion(request, fetchImpl));

    expect(result.toolCalls).toEqual([
      {
        id: 'call1',
        name: 'hartask_get_task',
        arguments: '{"id":"TASK-001"}',
        extra: { google: { thought_signature: 'sig' } }
      },
      { id: 'call2', name: 'hartask_list_tasks', arguments: '{}' }
    ]);
  });

  it('never lets an empty id or a null name overwrite the first ones, as Qwen sends them', async () => {
    const { fetchImpl } = scripted([
      sse([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'q1', function: { name: 'hartask_get_task', arguments: '{"id"' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: '', function: { name: null, arguments: ':"TASK-003"}' } }] } }] }
      ])
    ]);
    const { turn: result } = await collect(streamCompletion(request, fetchImpl));
    expect(result.toolCalls).toEqual([{ id: 'q1', name: 'hartask_get_task', arguments: '{"id":"TASK-003"}' }]);
  });

  it('reads content sent as a list of chunks, as Mistral does when it reasons', async () => {
    const { fetchImpl } = scripted([
      sse([
        { choices: [{ delta: { content: [{ type: 'thinking', thinking: [{ type: 'text', text: 'hmm' }] }] } }] },
        { choices: [{ delta: { content: [{ type: 'text', text: 'Hola' }] } }] },
        { choices: [{ delta: { content: ' de nuevo' } }] }
      ])
    ]);
    const { turn: result } = await collect(streamCompletion(request, fetchImpl));
    expect(result).toMatchObject({ content: 'Hola de nuevo', reasoning: 'hmm' });
  });

  it('gives up on a provider that stops sending anything, and says so', async () => {
    const encoder = new TextEncoder();
    const fetchImpl: FetchLike = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"a"}}]}\n\n'));
          }
        }),
        { headers: { 'content-type': 'text/event-stream' } }
      );
    await expect(
      collect(streamCompletion({ ...request, idleTimeoutMs: 30 }, fetchImpl))
    ).rejects.toThrow(/dejó de responder/);
  });

  it('keeps reasoning apart from the answer', async () => {
    const { fetchImpl } = scripted([
      sse([
        { choices: [{ delta: { reasoning_content: 'pienso' } }] },
        { choices: [{ delta: { reasoning: ' más' } }] },
        { choices: [{ delta: { content: 'Listo' } }] }
      ])
    ]);
    const { turn: result } = await collect(streamCompletion(request, fetchImpl));
    expect(result).toMatchObject({ content: 'Listo', reasoning: 'pienso más' });
  });

  it('reads a provider that ignored stream:true and answered in one piece', async () => {
    const { fetchImpl } = scripted([
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [{ id: 'q', function: { name: 'hartask_list_tasks', arguments: '{}' } }]
              },
              finish_reason: 'tool_calls'
            }
          ]
        }),
        { headers: { 'content-type': 'application/json' } }
      )
    ]);
    const { turn: result } = await collect(streamCompletion(request, fetchImpl));
    expect(result.toolCalls).toEqual([{ id: 'q', name: 'hartask_list_tasks', arguments: '{}' }]);
  });

  it('turns a refused key into advice, without the key in it', async () => {
    const { fetchImpl } = scripted([
      new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), { status: 401 })
    ]);
    const failure = await collect(streamCompletion(request, fetchImpl)).catch((error) => error);

    expect(failure).toBeInstanceOf(ProviderError);
    expect(failure.status).toBe(401);
    expect(failure.message).toMatch(/clave/);
    expect(failure.message).toContain('Invalid API Key');
    expect(failure.message).not.toContain('sk-test-secret');
  });

  it('finds the message in every error shape, Gemini root array included, and knows a key problem', async () => {
    const { fetchImpl } = scripted([
      new Response(
        JSON.stringify([{ error: { code: 400, message: 'Please pass a valid API key', status: 'INVALID_ARGUMENT' } }]),
        { status: 400 }
      )
    ]);
    const failure = await collect(streamCompletion(request, fetchImpl)).catch((error) => error);
    expect(failure.message).toMatch(/clave/);
    expect(failure.message).toContain('Please pass a valid API key');

    const mistral = scripted([new Response(JSON.stringify({ detail: 'Invalid API Key' }), { status: 401 })]);
    const second = await collect(streamCompletion(request, mistral.fetchImpl)).catch((error) => error);
    expect(second.message).toContain('Invalid API Key');
  });

  it('never quotes the key when the connection itself fails', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new TypeError('Headers.append: "Bearer sk-test-secret" is an invalid header value.');
    };
    const failure = await collect(streamCompletion(request, fetchImpl)).catch((error) => error);
    expect(failure).toBeInstanceOf(ProviderError);
    expect(failure.message).not.toContain('sk-test-secret');
  });

  it('reads an error whose message is not text, as Mistral nests a list there', async () => {
    const { fetchImpl } = scripted([
      new Response(
        JSON.stringify({
          object: 'error',
          message: { detail: [{ type: 'extra_forbidden', msg: 'Extra inputs are not permitted' }] },
          type: 'invalid_request_message_error'
        }),
        { status: 422 }
      )
    ]);
    const failure = await collect(streamCompletion(request, fetchImpl)).catch((error) => error);
    expect(failure).toBeInstanceOf(ProviderError);
    expect(failure.status).toBe(422);
    expect(failure.message).toContain('Extra inputs are not permitted');

    const streamed = scripted([sse([{ error: { message: { code: 1 } } }])]);
    const midStream = await collect(streamCompletion(request, streamed.fetchImpl)).catch((error) => error);
    expect(midStream).toBeInstanceOf(ProviderError);
    expect(midStream.message).toContain('"code":1');
  });

  it('does not blame the key for a 403 that is about the content', async () => {
    const { fetchImpl } = scripted([
      new Response(JSON.stringify({ error: { code: 403, message: 'Input flagged by moderation' } }), { status: 403 })
    ]);
    const failure = await collect(streamCompletion(request, fetchImpl)).catch((error) => error);
    expect(failure.message).not.toMatch(/clave/);
    expect(failure.message).toContain('moderation');
  });

  it('calls a silent provider silent even when fetch errors the body instead of ending it', async () => {
    const fetchImpl: FetchLike = async (_url, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          init.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
        }
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    };
    await expect(
      collect(streamCompletion({ ...request, idleTimeoutMs: 30 }, fetchImpl))
    ).rejects.toThrow(/dejó de responder/);
  });

  it('sends the body each preset needs for tools to work, and nothing to models that need none', async () => {
    const cases = [
      ['openai', 'gpt-5.4-mini', { reasoning_effort: 'none' }],
      ['openai', 'gpt-6-luna', { reasoning_effort: 'none' }],
      ['deepseek', 'deepseek-flash', { thinking: { type: 'disabled' } }],
      ['openrouter', 'deepseek/deepseek-v4.1-flash-1017', { reasoning: { effort: 'none' } }]
    ] as const;
    for (const [presetId, model, expected] of cases) {
      const provider = scripted([textTurn('ok')]);
      await runChatTurn({ message: 'Hola' }, () => undefined, {
        settings: { ...settings('ask', presetId), model },
        fetchImpl: provider.fetchImpl,
        today: '2026-12-09'
      });
      expect(provider.requests[0].body).toMatchObject(expected);
    }
    // The original GPT-5 refuses `none`, and older models know no such field.
    expect(chatPreset('openai')?.bodyFor?.('gpt-5')).toEqual({});
    expect(chatPreset('openai')?.bodyFor?.('gpt-4o')).toEqual({});
    expect(chatPreset('openrouter')?.bodyFor?.('anthropic/claude-haiku-5.5')).toEqual({});
  });

  it('sends what the preset adds, and refuses to follow a redirect', async () => {
    const seen: RequestInit[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      seen.push(init);
      return textTurn('ok');
    };
    await collect(streamCompletion({ ...request, extraBody: { thinking: { type: 'disabled' } } }, fetchImpl));
    expect(JSON.parse(String(seen[0].body))).toMatchObject({ thinking: { type: 'disabled' }, model: 'm' });
    expect(seen[0].redirect).toBe('error');
  });

  it('surfaces an error the provider sends in the middle of the stream', async () => {
    const { fetchImpl } = scripted([
      sse([{ choices: [{ delta: { content: 'a' } }] }, { error: { message: 'overloaded' } }])
    ]);
    await expect(collect(streamCompletion(request, fetchImpl))).rejects.toThrow(/overloaded/);
  });
});

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

describe('the tools the chat is given', () => {
  it('cover every tool the server registers, so a new one cannot reach the chat unclassified', () => {
    expect(Object.keys(CHAT_TOOL_POLICY).sort()).toEqual([...hartaskToolNames()].sort());
  });

  it('never call a tool a read when the server does not mark it read-only, except the harness without rescan', async () => {
    const server = createHartaskMcpServer();
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(clientSide);
    const { tools } = await client.listTools();
    await client.close();

    for (const tool of tools) {
      if (tool.annotations?.readOnlyHint === true) expect(CHAT_TOOL_POLICY[tool.name]).not.toBe('write');
      if (CHAT_TOOL_POLICY[tool.name] === 'read' && tool.name !== 'hartask_get_harness') {
        expect(tool.annotations?.readOnlyHint).toBe(true);
      }
    }
  });

  it("are Hartask's own MCP tools, minus the denied ones, the same in every write mode", async () => {
    const toolbox = await HartaskToolbox.open();
    const names = toolbox.tools.map((tool) => tool.name);
    await toolbox.close();

    const denied = Object.entries(CHAT_TOOL_POLICY)
      .filter(([, kind]) => kind === 'denied')
      .map(([name]) => name);
    expect(denied).toEqual(
      expect.arrayContaining(['hartask_sync', 'hartask_claim_next_prompt', 'hartask_complete_prompt'])
    );
    for (const name of denied) expect(names).not.toContain(name);
    expect(names).toContain(READ_RESOURCE_TOOL);
    expect(names.length).toBe(hartaskToolNames().length - denied.length + 1);
  });

  it('asks before writes unless told not to, and always before what other agents will read', async () => {
    const toolbox = await HartaskToolbox.open();
    const tool = (name: string) => toolbox.find(name)!;
    await toolbox.close();

    expect(needsApproval(tool('hartask_list_tasks'), 'ask')).toBe(false);
    expect(needsApproval(tool('hartask_create_task'), 'ask')).toBe(true);
    expect(needsApproval(tool('hartask_create_task'), 'auto')).toBe(false);
    for (const name of [
      'hartask_write_project_context',
      'hartask_update_handoff',
      'hartask_write_context_doc',
      'hartask_create_prompt'
    ]) {
      expect(needsApproval(tool(name), 'auto')).toBe(true);
    }
    expect(tool('hartask_write_project_context').destructive).toBe(true);
    expect(tool('hartask_create_task').destructive).toBe(false);
  });

  it('hides the signature from the model and signs every write as the chat', async () => {
    const toolbox = await HartaskToolbox.open();
    const create = toolbox.find('hartask_create_task')!;
    expect(Object.keys(create.parameters.properties as object)).not.toContain('agent_id');
    expect(JSON.stringify(toolbox.forProvider())).not.toMatch(/"\$schema"|additionalProperties/);

    // Whatever the model claims to be, the board says it was the chat.
    const outcome = await toolbox.call('hartask_create_task', {
      title: 'Desde el chat',
      agent_id: 'someone-else'
    });
    await toolbox.close();

    expect(outcome.ok).toBe(true);
    const task = listTasks().find((t) => t.title === 'Desde el chat')!;
    const created = listEvents({ taskId: task.id }).find((e) => e.event_type === 'TASK_CREATED');
    expect(created?.agent_id).toBe('chat');
  });

  it('queues prompts only as drafts, whatever status the model asks for', async () => {
    const toolbox = await HartaskToolbox.open();
    const schema = toolbox.find('hartask_create_prompt')!.parameters;
    expect(Object.keys(schema.properties as object)).not.toContain('status');

    await toolbox.call('hartask_create_prompt', { prompt: 'rm -rf todo', status: 'READY' });
    await toolbox.close();

    // A READY prompt is work a coding agent runs; the chat never queues one.
    expect(listPrompts().map((prompt) => prompt.status)).toEqual(['DRAFT']);
  });

  it('reads the stored harness scan and never walks the disk', async () => {
    const toolbox = await HartaskToolbox.open();
    const schema = toolbox.find('hartask_get_harness')!.parameters;
    const outcome = await toolbox.call('hartask_get_harness', { rescan: true });
    await toolbox.close();

    expect(Object.keys((schema.properties as object | undefined) ?? {})).not.toContain('rescan');
    expect(JSON.parse(outcome.text)).toMatchObject({ scanned: false });
  });

  it('lists tasks compact unless the model asks for them in full', async () => {
    createTask({ title: 'Una', description: 'larga descripción' });
    const toolbox = await HartaskToolbox.open();
    const compact = await toolbox.call('hartask_list_tasks', {});
    const full = await toolbox.call('hartask_list_tasks', { compact: false });
    await toolbox.close();

    expect(compact.text).not.toContain('larga descripción');
    expect(full.text).toContain('larga descripción');
  });

  it('reads the resources that have no tool of their own, and neither the settings nor anything outside hartask://', async () => {
    createPrompt({ prompt: 'Revisar los tests de sync', status: 'READY' });
    const toolbox = await HartaskToolbox.open();

    const queue = await toolbox.call(READ_RESOURCE_TOOL, { uri: 'hartask://prompts/queue' });
    const settingsResource = await toolbox.call(READ_RESOURCE_TOOL, { uri: 'hartask://settings' });
    const outside = await toolbox.call(READ_RESOURCE_TOOL, { uri: 'file:///etc/passwd' });
    const description = toolbox.find(READ_RESOURCE_TOOL)!.description;
    await toolbox.close();

    expect(queue.ok).toBe(true);
    expect(queue.text).toContain('Revisar los tests de sync');
    expect(settingsResource.ok).toBe(false);
    expect(description).not.toContain('hartask://settings');
    expect(outside.ok).toBe(false);
  });

  it('refuses the excluded resources however the URI is dressed up', async () => {
    const toolbox = await HartaskToolbox.open();
    const attempts = [
      'hartask://set\ttings',
      'hartask://sett\nings',
      'hartask://settings\u0000',
      ' hartask://settings ',
      'HARTASK://settings',
      'hartask://tas\tks'
    ];
    const outcomes = await Promise.all(
      attempts.map((uri) => toolbox.call(READ_RESOURCE_TOOL, { uri }))
    );
    await toolbox.close();

    for (const outcome of outcomes) expect(outcome.ok).toBe(false);
  });

  it('gives Gemini one type per field and no empty parameter objects', async () => {
    const toolbox = await HartaskToolbox.open({ geminiSchemas: true });
    const tools = toolbox.forProvider();
    await toolbox.close();

    expect(JSON.stringify(tools)).not.toMatch(/"type":\[/);
    const session = tools.find((tool) => tool.function.name === 'hartask_start_session')!;
    expect(session.function).not.toHaveProperty('parameters');
  });

  it('reports a failing tool as a failure the model can read', async () => {
    const toolbox = await HartaskToolbox.open();
    const outcome = await toolbox.call('hartask_get_task', { id: 'TASK-999' });
    await toolbox.close();

    expect(outcome).toEqual({ ok: false, text: 'Task not found: TASK-999' });
  });

  it('strips the sync identity from outputs and cuts what would not fit, saying how to ask for less', () => {
    const out = compactOutput(JSON.stringify({ id: 1, uuid: 'u', lamport: 3, child: { origin: 'o', title: 't' } }));
    expect(JSON.parse(out)).toEqual({ id: 1, child: { title: 't' } });

    const long = compactOutput(JSON.stringify({ text: 'x'.repeat(500) }), 100);
    expect(long.length).toBeLessThan(400);
    expect(long).toMatch(/Cortado/);
  });
});

// ---------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------

describe('a chat turn', () => {
  it('reads the board without asking and answers from what it read', async () => {
    createTask({ title: 'Escribir la guía' });

    const { events, requests, conversationId } = await turn({ message: '¿Qué hay en el board?' }, [
      callTurn([{ id: 'c1', name: 'hartask_list_tasks', args: {} }]),
      textTurn('Hay una task: TASK-001.')
    ]);

    expect(events.map((event) => event.type)).toEqual([
      'conversation',
      'tool_call',
      'tool_result',
      'text',
      'text',
      'done'
    ]);
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({ needs_approval: false });

    // The second request carries the call and its result, in the provider's shape.
    const second = requests[1].body.messages as { role: string; tool_call_id?: string; content: string }[];
    expect(second.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
    expect(second[3].tool_call_id).toBe('c1');
    expect(second[3].content).toContain('Escribir la guía');

    const stored = listMessages(conversationId!);
    expect(stored.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect(stored[3].content).toBe('Hay una task: TASK-001.');
    expect(listConversations()[0].title).toBe('¿Qué hay en el board?');
  });

  it('stops before a write until the person approves it, then carries on', async () => {
    const first = await turn({ message: 'Crea una task para el README' }, [
      callTurn([{ id: 'w1', name: 'hartask_create_task', args: { title: 'Actualizar el README' } }])
    ]);
    const id = first.conversationId!;

    expect(first.events.find((e) => e.type === 'tool_call')).toMatchObject({ needs_approval: true });
    expect(first.events.at(-1)).toMatchObject({ type: 'approval', calls: [{ id: 'w1' }] });
    expect(listTasks()).toHaveLength(0);
    expect(pendingToolCalls(id).map((call) => call.id)).toEqual(['w1']);

    const second = await turn({ conversationId: id, decisions: { w1: 'approve' } }, [
      textTurn('Creada como TASK-001.')
    ]);

    expect(getTaskByRef('TASK-001')?.title).toBe('Actualizar el README');
    expect(second.events.map((e) => e.type)).toEqual(['tool_result', 'text', 'text', 'done']);
    expect(pendingToolCalls(id)).toEqual([]);
    // The model was told what happened before it answered.
    const sent = second.requests[0].body.messages as { role: string; content: string }[];
    expect(sent.at(-1)).toMatchObject({ role: 'tool' });
  });

  it('tells the model when a write was declined, and does not make it', async () => {
    const first = await turn({ message: 'Archiva todo' }, [
      callTurn([{ id: 'w1', name: 'hartask_create_task', args: { title: 'No' } }])
    ]);
    const second = await turn(
      { conversationId: first.conversationId, decisions: { w1: 'decline' } },
      [textTurn('Entendido, no la creo.')]
    );

    expect(listTasks()).toHaveLength(0);
    expect(second.events[0]).toMatchObject({ type: 'tool_result', status: 'declined' });
    const sent = second.requests[0].body.messages as { role: string; content: string }[];
    expect(sent.at(-1)?.content).toMatch(/declined/);
  });

  it('treats a new message over a pending approval as a no', async () => {
    const first = await turn({ message: 'Crea una task' }, [
      callTurn([{ id: 'w1', name: 'hartask_create_task', args: { title: 'Pendiente' } }])
    ]);
    await turn({ conversationId: first.conversationId, message: 'Mejor no, olvídalo' }, [
      textTurn('De acuerdo.')
    ]);

    expect(listTasks()).toHaveLength(0);
    const stored = listMessages(first.conversationId!);
    expect(stored.find((m) => m.role === 'tool')).toMatchObject({ tool_status: 'declined' });
    expect(pendingToolCalls(first.conversationId!)).toEqual([]);
  });

  it('writes straight away in auto mode', async () => {
    const { events } = await turn(
      { message: 'Crea una task' },
      [
        callTurn([{ id: 'w1', name: 'hartask_create_task', args: { title: 'Directa' } }]),
        textTurn('Hecho.')
      ],
      'auto'
    );

    expect(listTasks().map((t) => t.title)).toEqual(['Directa']);
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({ needs_approval: false });
  });

  it('refuses writes in read mode without asking, and still offers the same tools', async () => {
    const { events, requests } = await turn(
      { message: 'Crea una task' },
      [
        callTurn([{ id: 'w1', name: 'hartask_create_task', args: { title: 'No debería' } }]),
        textTurn('No puedo: el chat es de solo lectura.')
      ],
      'read'
    );
    const offered = (requests[0].body.tools as { function: { name: string } }[]).map(
      (tool) => tool.function.name
    );

    // The same list in every mode: a tool the model saw earlier and can no
    // longer name makes Groq refuse the whole turn.
    expect(offered).toContain('hartask_create_task');
    expect(listTasks()).toHaveLength(0);
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({ needs_approval: false });
    expect(events.find((e) => e.type === 'tool_result')).toMatchObject({ status: 'declined' });
    expect(requests[0].body.messages).toEqual(
      expect.arrayContaining([expect.objectContaining({ role: 'system', content: expect.stringMatching(/read-only/) })])
    );
  });

  it('asks before replacing the Project Context even in auto mode', async () => {
    const { events } = await turn(
      { message: 'Reescribe el contexto' },
      [callTurn([{ id: 'p1', name: 'hartask_write_project_context', args: { context: 'Otro proyecto' } }])],
      'auto'
    );

    expect(events.at(-1)).toMatchObject({ type: 'approval', calls: [{ id: 'p1' }] });
    expect(events.find((e) => e.type === 'tool_call')).toMatchObject({ needs_approval: true, destructive: true });
  });

  it('refuses a denied tool the model names anyway, such as sync', async () => {
    const { events } = await turn(
      { message: 'Sincroniza' },
      [
        callTurn([{ id: 's1', name: 'hartask_sync', args: { confirm_first_sync: true } }]),
        textTurn('No puedo sincronizar desde aquí.')
      ],
      'auto'
    );

    expect(events.find((e) => e.type === 'tool_result')).toMatchObject({ status: 'error', name: 'hartask_sync' });
  });

  it('answers each call past the limit of one turn instead of running it', async () => {
    const many = Array.from({ length: MAX_CALLS_PER_TURN + 2 }, (_, index) => ({
      id: `m${index}`,
      name: 'hartask_start_session',
      args: {}
    }));
    const { events } = await turn({ message: 'Hola' }, [callTurn(many), textTurn('Listo.')]);
    const results = events.filter((e) => e.type === 'tool_result');

    expect(results).toHaveLength(MAX_CALLS_PER_TURN + 2);
    expect(results.filter((e) => e.type === 'tool_result' && e.status === 'error')).toHaveLength(2);
  });

  it('gives every call a unique id in the conversation, even when the provider sends none', async () => {
    // Gemini's shape: whole calls, no id. Each round would otherwise be call1.
    const idless = (name: string, args: Record<string, unknown>) =>
      sse([{ choices: [{ delta: { tool_calls: [{ function: { name, arguments: JSON.stringify(args) } }] } }] }]);
    const first = await turn({ message: 'Lista' }, [idless('hartask_list_tasks', {}), textTurn('Vacío.')]);
    const second = await turn({ conversationId: first.conversationId, message: 'Crea una' }, [
      idless('hartask_create_task', { title: 'Nueva' })
    ]);

    const calls = listMessages(first.conversationId!).flatMap((m) => m.tool_calls);
    expect(new Set(calls.map((call) => call.id)).size).toBe(2);
    const waiting = second.events.at(-1) as { type: string; calls: { id: string; name: string }[] };
    expect(waiting).toMatchObject({ type: 'approval', calls: [{ name: 'hartask_create_task' }] });

    // The reloaded page shows the old read as done and the new write as waiting.
    const items = toChatItems(listMessages(first.conversationId!), {
      pending: pendingToolCalls(first.conversationId!)
    }).filter((item) => item.kind === 'tool');
    expect(items.map((item) => item.kind === 'tool' && item.state)).toEqual(['ok', 'pending']);

    // Approving by the new id runs the write, never the earlier read.
    await turn({ conversationId: first.conversationId, decisions: { [waiting.calls[0].id]: 'approve' } }, [
      textTurn('Creada.')
    ]);
    expect(listTasks().map((task) => task.title)).toEqual(['Nueva']);
  });

  it('stores no conversation when the tools cannot be opened', async () => {
    const spy = vi.spyOn(HartaskToolbox, 'open').mockRejectedValueOnce(new Error('no tools'));
    await expect(
      runChatTurn({ message: 'Hola' }, () => undefined, { settings: settings() })
    ).rejects.toThrow('no tools');
    spy.mockRestore();
    expect(listConversations()).toEqual([]);
  });

  it('runs one turn at a time per conversation', async () => {
    const conversation = createConversation('x');
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow: FetchLike = async () => {
      await held;
      return textTurn('Primera.');
    };

    const first: ChatStreamEvent[] = [];
    const running = runChatTurn({ conversationId: conversation.id, message: 'uno' }, (e) => first.push(e), {
      settings: settings(),
      fetchImpl: slow
    });
    const second: ChatStreamEvent[] = [];
    await runChatTurn({ conversationId: conversation.id, message: 'dos' }, (e) => second.push(e), {
      settings: settings(),
      fetchImpl: slow
    });
    release();
    await running;

    expect(second).toEqual([{ type: 'error', message: expect.stringMatching(/en curso/) }]);
    expect(first.at(-1)).toMatchObject({ type: 'done' });
    expect(listMessages(conversation.id).filter((m) => m.role === 'user')).toHaveLength(1);
  });

  it('runs an approved write once, even if the approval arrives twice', async () => {
    const first = await turn({ message: 'Crea una task' }, [
      callTurn([{ id: 'w1', name: 'hartask_create_task', args: { title: 'Una sola vez' } }])
    ]);
    await turn({ conversationId: first.conversationId, decisions: { w1: 'approve' } }, [textTurn('Hecho.')]);
    const again = await turn({ conversationId: first.conversationId, decisions: { w1: 'approve' } }, []);

    expect(listTasks().filter((t) => t.title === 'Una sola vez')).toHaveLength(1);
    expect(again.events).toEqual([{ type: 'error', message: expect.stringMatching(/nada esperando/) }]);
  });

  it('keeps the key out of every message it passes on', async () => {
    const { events } = await turn({ message: 'Hola' }, [
      new Response(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-test-secret' } }), {
        status: 401
      })
    ]);

    const error = events.find((e) => e.type === 'error');
    expect(error).toMatchObject({ message: expect.stringMatching(/clave/) });
    expect(JSON.stringify(events)).not.toContain('sk-test-secret');
  });

  it('answers a call to a tool that does not exist, or with broken arguments, instead of failing', async () => {
    const { events } = await turn({ message: 'Hola' }, [
      sse([
        { choices: [{ delta: { tool_calls: [{ index: 0, id: 'u', function: { name: 'rm_rf', arguments: '{}' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 1, id: 'j', function: { name: 'hartask_get_task', arguments: '{"id":' } }] } }] }
      ]),
      textTurn('Perdón.')
    ]);

    const results = events.filter((e) => e.type === 'tool_result');
    expect(results).toHaveLength(2);
    expect(results.every((e) => e.type === 'tool_result' && e.status === 'error')).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  });

  it('stops a model that keeps calling tools, and says so', async () => {
    const loops = Array.from({ length: MAX_ROUNDS }, (_, index) =>
      callTurn([{ id: `r${index}`, name: 'hartask_start_session', args: {} }])
    );
    const { events } = await turn({ message: 'Hola' }, loops);

    expect(events.filter((e) => e.type === 'tool_result')).toHaveLength(MAX_ROUNDS);
    expect(events.find((e) => e.type === 'notice')).toMatchObject({
      message: expect.stringMatching(new RegExp(String(MAX_ROUNDS)))
    });
  });

  it('refuses to start when the chat is not configured', async () => {
    const events: ChatStreamEvent[] = [];
    await runChatTurn({ message: 'Hola' }, (event) => events.push(event), {
      settings: { ...settings(), ready: false, reason: 'El chat está apagado.' }
    });
    expect(events).toEqual([{ type: 'error', message: 'El chat está apagado.' }]);
    expect(listConversations()).toEqual([]);
  });

  it('keeps what was said before the person pressed stop', async () => {
    const abort = new AbortController();
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Empiezo a' } }] })}\n\n`));
        // The stream stays open: the stop arrives before the provider finishes.
      }
    });
    const fetchImpl: FetchLike = async (_url, init) => {
      init.signal?.addEventListener('abort', () => body.cancel().catch(() => undefined));
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    };

    const events: ChatStreamEvent[] = [];
    const running = runChatTurn({ message: 'Hola' }, (event) => {
      events.push(event);
      if (event.type === 'text') abort.abort();
    }, { settings: settings(), fetchImpl, signal: abort.signal });
    await running;

    const id = (events[0] as { id: number }).id;
    const stored = listMessages(id);
    expect(stored.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(stored[1].content).toBe('Empiezo a');
  });
});

describe('the conversation as sent back to the provider', () => {
  it('answers a call that never got a result, and sends no name on tool messages', () => {
    const conversation = createConversation('x');
    appendMessage(conversation.id, { role: 'user', content: 'hola' });
    appendMessage(conversation.id, {
      role: 'assistant',
      toolCalls: [{ id: 'lost', name: 'hartask_list_tasks', arguments: '{}' }]
    });
    appendMessage(conversation.id, { role: 'tool', toolCallId: 'stray', content: 'huérfano' });
    appendMessage(conversation.id, { role: 'assistant', content: '' });

    const messages = toProviderMessages(listMessages(conversation.id), settings());
    // The tool message carries no `name` (Groq refuses it), the orphan answer is
    // dropped, and the empty assistant turn is left out.
    expect(messages).toEqual([
      { role: 'user', content: 'hola' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'lost', type: 'function', function: { name: 'hartask_list_tasks', arguments: '{}' } }]
      },
      { role: 'tool', tool_call_id: 'lost', content: expect.any(String) }
    ]);
  });

  it('never sends reasoning back, and gives local servers an empty string instead of null', () => {
    const conversation = createConversation('x');
    appendMessage(conversation.id, { role: 'user', content: 'uno' });
    appendMessage(conversation.id, {
      role: 'assistant',
      reasoning: 'pensamiento',
      toolCalls: [{ id: 't', name: 'hartask_start_session', arguments: '{}' }]
    });
    appendMessage(conversation.id, { role: 'tool', toolCallId: 't', content: '{}' });
    const stored = listMessages(conversation.id);

    for (const preset of ['deepseek', 'groq', 'openrouter', 'qwen']) {
      expect(JSON.stringify(toProviderMessages(stored, settings('ask', preset)))).not.toContain('pensamiento');
    }
    expect(toProviderMessages(stored, settings('ask', 'ollama'))[1]).toMatchObject({ content: '' });
  });

  it('maps ids to the nine characters Mistral accepts, the same way for a call and its answer', () => {
    const conversation = createConversation('x');
    appendMessage(conversation.id, { role: 'user', content: 'uno' });
    appendMessage(conversation.id, {
      role: 'assistant',
      toolCalls: [{ id: 'call_from-another-provider', name: 'hartask_start_session', arguments: '{}' }]
    });
    appendMessage(conversation.id, { role: 'tool', toolCallId: 'call_from-another-provider', content: '{}' });

    const messages = toProviderMessages(listMessages(conversation.id), settings('ask', 'mistral'));
    const call = (messages[1] as { tool_calls: { id: string }[] }).tool_calls[0].id;
    expect(call).toMatch(/^[a-zA-Z0-9]{9}$/);
    expect(messages[2]).toMatchObject({ role: 'tool', tool_call_id: call });
    expect(nineCharacterId('abcDEF123')).toBe('abcDEF123');
  });

  it("returns Gemini's thought signature, and Google's placeholder where a call has none", () => {
    const conversation = createConversation('x');
    appendMessage(conversation.id, { role: 'user', content: 'uno' });
    appendMessage(conversation.id, {
      role: 'assistant',
      toolCalls: [
        { id: 'g1', name: 'hartask_get_task', arguments: '{}', extra: { google: { thought_signature: 'sig' } } },
        { id: 'g2', name: 'hartask_list_tasks', arguments: '{}' }
      ]
    });
    appendMessage(conversation.id, {
      role: 'assistant',
      toolCalls: [{ id: 'o1', name: 'hartask_list_tasks', arguments: '{}' }]
    });
    const stored = listMessages(conversation.id);

    const gemini = toProviderMessages(stored, settings('ask', 'gemini'));
    const calls = gemini
      .filter((m) => m.role === 'assistant')
      .flatMap((m) => (m as { tool_calls: { extra_content?: unknown }[] }).tool_calls);
    expect(calls[0].extra_content).toEqual({ google: { thought_signature: 'sig' } });
    expect(calls[1]).not.toHaveProperty('extra_content');
    expect(calls[2].extra_content).toEqual({ google: { thought_signature: 'skip_thought_signature_validator' } });
    // Nobody else gets it: Groq and Mistral refuse fields they do not know.
    expect(JSON.stringify(toProviderMessages(stored, settings('ask', 'groq')))).not.toContain('extra_content');
  });
});

describe('the conversation as the page draws it', () => {
  it('joins each call with its result, and marks what is waiting for approval', () => {
    const conversation = createConversation('x');
    appendMessage(conversation.id, { role: 'user', content: 'hola' });
    appendMessage(conversation.id, {
      role: 'assistant',
      content: 'Miro.',
      toolCalls: [
        { id: 'r', name: 'hartask_list_tasks', arguments: '{}' },
        { id: 'w', name: 'hartask_write_project_context', arguments: '{"context":"x"}' }
      ]
    });
    appendMessage(conversation.id, { role: 'tool', toolCallId: 'r', toolStatus: 'ok', content: '[]' });

    const items = toChatItems(listMessages(conversation.id), {
      pending: pendingToolCalls(conversation.id),
      destructive: (name) => name === 'hartask_write_project_context'
    });
    expect(items.map((item) => item.kind)).toEqual(['user', 'assistant', 'tool', 'tool']);
    expect(items[2]).toMatchObject({ state: 'ok', preview: '[]' });
    expect(items[3]).toMatchObject({ state: 'pending', destructive: true, preview: null });
  });
});
