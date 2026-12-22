import { getDb } from '@/lib/db/client';
import type {
  ChatConversation,
  ChatMessage,
  ChatRole,
  ChatToolCall,
  ChatToolStatus
} from '@/lib/hartask/types';

/**
 * Conversations from the chat tab.
 *
 * Deliberately outside everything the board is made of: no uuid, no origin, no
 * events. A conversation is one person exploring, and the parts of it that
 * matter to the project already left a trace of their own — every write went
 * through a Hartask tool, which records what a write from anyone else records.
 */

type MessageRow = Omit<ChatMessage, 'tool_calls'> & { tool_calls_json: string | null };

function parseCalls(json: string | null): ChatToolCall[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (call): call is ChatToolCall =>
        typeof call === 'object' &&
        call !== null &&
        typeof (call as ChatToolCall).id === 'string' &&
        typeof (call as ChatToolCall).name === 'string' &&
        typeof (call as ChatToolCall).arguments === 'string'
    );
  } catch {
    // A malformed row must not take the whole conversation down with it.
    return [];
  }
}

function toMessage(row: MessageRow): ChatMessage {
  const { tool_calls_json, ...rest } = row;
  return { ...rest, tool_calls: parseCalls(tool_calls_json) };
}

/** Long enough to tell conversations apart in a list, short enough to fit one. */
const TITLE_LENGTH = 80;

export function titleFrom(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (!line) return 'Conversación';
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 1)}…` : line;
}

export function createConversation(title: string): ChatConversation {
  const db = getDb();
  const info = db
    .prepare(`INSERT INTO chat_conversations (title) VALUES (?)`)
    .run(titleFrom(title));
  return db
    .prepare(`SELECT * FROM chat_conversations WHERE id = ?`)
    .get(info.lastInsertRowid) as ChatConversation;
}

export function getConversation(id: number): ChatConversation | null {
  return (
    (getDb().prepare(`SELECT * FROM chat_conversations WHERE id = ?`).get(id) as
      | ChatConversation
      | undefined) ?? null
  );
}

/** Most recently active first, which is the one someone is coming back to. */
export function listConversations(limit = 30): ChatConversation[] {
  return getDb()
    .prepare(`SELECT * FROM chat_conversations ORDER BY updated_at DESC, id DESC LIMIT ?`)
    .all(limit) as ChatConversation[];
}

export function deleteConversation(id: number): boolean {
  return getDb().prepare(`DELETE FROM chat_conversations WHERE id = ?`).run(id).changes > 0;
}

export type NewChatMessage = {
  role: ChatRole;
  content?: string | null;
  reasoning?: string | null;
  toolCalls?: ChatToolCall[];
  toolCallId?: string | null;
  toolName?: string | null;
  toolStatus?: ChatToolStatus | null;
  model?: string | null;
};

export function appendMessage(conversationId: number, message: NewChatMessage): ChatMessage {
  const db = getDb();
  const insert = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO chat_messages
           (conversation_id, role, content, reasoning, tool_calls_json,
            tool_call_id, tool_name, tool_status, model)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        conversationId,
        message.role,
        message.content ?? null,
        message.reasoning ?? null,
        message.toolCalls?.length ? JSON.stringify(message.toolCalls) : null,
        message.toolCallId ?? null,
        message.toolName ?? null,
        message.toolStatus ?? null,
        message.model ?? null
      );
    db.prepare(
      `UPDATE chat_conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).run(conversationId);
    return info.lastInsertRowid;
  });

  const id = insert();
  return toMessage(
    db.prepare(`SELECT * FROM chat_messages WHERE id = ?`).get(id) as MessageRow
  );
}

export function listMessages(conversationId: number): ChatMessage[] {
  const rows = getDb()
    .prepare(`SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY id`)
    .all(conversationId) as MessageRow[];
  return rows.map(toMessage);
}

/**
 * The calls still waiting for an answer: those of the last assistant message
 * that asked for tools, minus the ones a tool row already answered.
 *
 * Only the last one can be waiting. The loop never asks the model for another
 * turn while a call is unanswered, and a new user message answers every
 * pending call first — a provider refuses a history with a call left open.
 */
export function pendingToolCalls(conversationId: number): ChatToolCall[] {
  const messages = listMessages(conversationId);
  let last = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === 'assistant' && messages[index].tool_calls.length) {
      last = index;
      break;
    }
  }
  if (last === -1) return [];

  const answered = new Set(
    messages
      .slice(last + 1)
      .filter((message) => message.role === 'tool')
      .map((message) => message.tool_call_id)
  );
  return messages[last].tool_calls.filter((call) => !answered.has(call.id));
}
