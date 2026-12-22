import type { ChatMessage, ChatToolCall, ChatToolStatus } from '@/lib/hartask/types';

/**
 * A conversation as the chat tab draws it.
 *
 * The stored rows are in the provider's shape, where a call and its result are
 * two messages apart. The page wants them as one card, so the server joins
 * them before handing the list to the browser, and the browser appends to the
 * same shape as the stream arrives.
 *
 * Plain data only: this crosses from a server component into a client one.
 */
export type ChatToolState = ChatToolStatus | 'pending' | 'running';

export type ChatItem =
  | { kind: 'user'; key: string; text: string }
  | { kind: 'assistant'; key: string; text: string }
  | {
      kind: 'tool';
      key: string;
      id: string;
      name: string;
      arguments: string;
      state: ChatToolState;
      preview: string | null;
      destructive: boolean;
    }
  | { kind: 'notice'; key: string; text: string; tone: 'info' | 'error' };

/** What the browser shows of a result: enough to see what happened. */
const PREVIEW_LENGTH = 4_000;

export function toChatItems(
  messages: ChatMessage[],
  options: { pending?: ChatToolCall[]; destructive?: (name: string) => boolean } = {}
): ChatItem[] {
  const pending = new Set((options.pending ?? []).map((call) => call.id));
  const lastWithCalls = messages.map((message) => message.tool_calls.length > 0).lastIndexOf(true);

  const items: ChatItem[] = [];
  for (const [index, message] of messages.entries()) {
    if (message.role === 'user') {
      items.push({ kind: 'user', key: `m${message.id}`, text: message.content ?? '' });
      continue;
    }
    if (message.role !== 'assistant') continue;

    if (message.content?.trim()) {
      items.push({ kind: 'assistant', key: `m${message.id}`, text: message.content });
    }
    // A call is answered by the tool rows right after its own message, the way
    // the provider sees it, never by a row from another turn that shares an id.
    const results = new Map<string, ChatMessage>();
    for (let next = index + 1; next < messages.length && messages[next].role === 'tool'; next += 1) {
      const answer = messages[next];
      if (answer.tool_call_id) results.set(answer.tool_call_id, answer);
    }
    for (const call of message.tool_calls) {
      const result = results.get(call.id);
      items.push({
        kind: 'tool',
        key: `c${message.id}-${call.id}`,
        id: call.id,
        name: call.name,
        arguments: call.arguments,
        // Only the last turn can be waiting; an older unanswered call was lost.
        state:
          result?.tool_status ??
          (index === lastWithCalls && pending.has(call.id) ? 'pending' : 'error'),
        preview: result?.content?.slice(0, PREVIEW_LENGTH) ?? null,
        destructive: options.destructive?.(call.name) ?? false
      });
    }
  }
  return items;
}
