import { NextResponse } from 'next/server';
import { loadConfig } from '@/lib/hartask/config';
import { isJson, requestRefusal } from '@/lib/hartask/guard';
import { chatStatus } from '@/lib/hartask/chat/settings';
import { runChatTurn, type ChatDecision, type ChatStreamEvent } from '@/lib/hartask/chat/loop';

export const dynamic = 'force-dynamic';
// better-sqlite3 and the MCP server both need Node; the edge runtime has neither.
export const runtime = 'nodejs';

/**
 * Whether the chat is set up, and with what. Never the key: whether one is
 * configured, and from which variable when it came from the environment.
 */
export async function GET() {
  return NextResponse.json(chatStatus());
}

function parseDecisions(value: unknown): Record<string, ChatDecision> | null | 'invalid' {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return 'invalid';
  const out: Record<string, ChatDecision> = {};
  for (const [id, decision] of Object.entries(value)) {
    if (decision !== 'approve' && decision !== 'decline') return 'invalid';
    out[id] = decision;
  }
  return out;
}

/**
 * One turn, streamed as NDJSON: one event per line, as it happens.
 *
 * A route handler rather than a server action, because an action answers once
 * and this has to keep answering while the model works. NDJSON rather than
 * text/event-stream because Next compresses text/* responses, and compression
 * buffers; application/x-ndjson with no-transform reaches the browser as sent.
 */
export async function POST(request: Request) {
  // The middleware applies the same rules to every request; they are checked
  // again here because this route spends the user's key, and a matcher edited
  // later must not be what stands between a page elsewhere and that. Unlike
  // the rest of the API, a body with no content type is refused as well.
  const refusal =
    requestRefusal(
      { method: 'POST', pathname: '/api/chat', headers: request.headers },
      loadConfig().allowedHosts
    ) ??
    (isJson(request.headers)
      ? null
      : { status: 415, error: 'El cuerpo tiene que ser JSON (Content-Type: application/json).' });
  if (refusal) return NextResponse.json({ error: refusal.error }, { status: refusal.status });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const conversationId = body.conversation_id;
  if (
    conversationId !== undefined &&
    conversationId !== null &&
    !(typeof conversationId === 'number' && Number.isInteger(conversationId) && conversationId > 0)
  ) {
    return NextResponse.json({ error: '`conversation_id` must be a positive integer' }, { status: 400 });
  }
  if (body.message !== undefined && body.message !== null && typeof body.message !== 'string') {
    return NextResponse.json({ error: '`message` must be a string' }, { status: 400 });
  }
  const decisions = parseDecisions(body.decisions);
  if (decisions === 'invalid') {
    return NextResponse.json(
      { error: '`decisions` maps call ids to "approve" or "decline"' },
      { status: 400 }
    );
  }
  const message = typeof body.message === 'string' ? body.message : null;
  if (!message?.trim() && !decisions) {
    return NextResponse.json({ error: '`message` or `decisions` is required' }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (event: ChatStreamEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          // The browser went away; the turn still finishes and is stored.
          open = false;
        }
      };

      try {
        await runChatTurn(
          {
            conversationId: (conversationId as number | null | undefined) ?? null,
            message,
            decisions
          },
          emit,
          { signal: request.signal }
        );
      } catch (error) {
        emit({ type: 'error', message: `El chat falló: ${(error as Error).message}` });
      } finally {
        if (open) {
          open = false;
          try {
            controller.close();
          } catch {
            // Already closed by a cancelled reader.
          }
        }
      }
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no'
    }
  });
}
