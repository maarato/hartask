'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { MAX_MESSAGE_LENGTH } from '@/lib/hartask/chat/limits';
import type { ChatDecision, ChatStreamEvent } from '@/lib/hartask/chat/loop';
import type { ChatItem } from '@/lib/hartask/chat/view';

/**
 * The chat tab's conversation.
 *
 * The third client component, after the nav and the Mermaid renderer, and for
 * a reason the server cannot answer: a turn takes many seconds and several tool
 * calls, and the person should watch it happen — the text as it is written, each
 * tool as it runs, the approval the moment a write needs one. A server render
 * answers once, at the end, with a blank page in between.
 *
 * Everything durable stays on the server. This component only draws what the
 * stream says, and when a turn ends it takes the stored conversation back from
 * the server, which wins over anything it drew on its own.
 */

type Props = {
  conversationId: number | null;
  initialItems: ChatItem[];
  ready: boolean;
  /** What the chat may change, so the empty state promises only that. */
  writes: 'ask' | 'auto' | 'read';
};

type ToolItem = Extract<ChatItem, { kind: 'tool' }>;

const EMPTY_STATE = {
  ask: 'También puede crear y actualizar tasks y notas; cada cambio te lo enseña antes.',
  auto: 'También puede crear y actualizar tasks y notas. Lo que leerán otros agentes te lo enseña antes.',
  read: 'Está en solo lectura: no cambia nada del board.'
} as const;

let counter = 0;
const nextKey = () => `live-${(counter += 1)}`;

/** `hartask_update_task` reads better as `update_task` on a card. */
function shortName(name: string): string {
  return name.replace(/^hartask_/, '');
}

function prettyArguments(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

const STATE_LABEL: Record<ToolItem['state'], string> = {
  pending: 'espera tu aprobación',
  running: 'ejecutando',
  ok: 'hecho',
  error: 'falló',
  declined: 'rechazado'
};

/**
 * Applies a change to the most recent card for a call id. Ids are unique in a
 * conversation, but a card from an older turn must never be the one that
 * changes: that is the card a person would approve without meaning to.
 */
function updateLatestCall(
  items: ChatItem[],
  ids: Set<string>,
  change: (item: ToolItem) => ToolItem
): ChatItem[] {
  const next = [...items];
  for (let index = next.length - 1; index >= 0; index -= 1) {
    const item = next[index];
    if (item.kind === 'user') break; // Only the turn in progress can change.
    if (item.kind === 'tool' && ids.has(item.id)) {
      next[index] = change(item);
      ids.delete(item.id);
      if (!ids.size) break;
    }
  }
  return next;
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

/**
 * Models write markdown, so the common parts are drawn: paragraphs, lists,
 * headings, code and bold. Never as HTML — the text is built into elements,
 * and nothing in it can load a URL. A link stays readable text, because an
 * image or link written by a model that read the board could carry the board
 * somewhere else the moment it rendered. Task ids become links into the board.
 */
function inline(text: string, keyBase: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\bTASK-[A-Z]*\d+\b)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    const key = `${keyBase}-${index++}`;
    if (token.startsWith('`')) nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    else if (token.startsWith('**')) {
      // The inner text cannot hold another `**`, so this always ends.
      nodes.push(<strong key={key}>{inline(token.slice(2, -2), key)}</strong>);
    } else {
      nodes.push(
        <Link key={key} href={`/tasks/${token}`} className="task-link">
          {token}
        </Link>
      );
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;
  let key = 0;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const k = `p${key++}`;
    blocks.push(
      <p key={k}>
        {paragraph.map((line, i) => (
          <Fragment key={i}>
            {i > 0 ? <br /> : null}
            {inline(line, `${k}-${i}`)}
          </Fragment>
        ))}
      </p>
    );
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const k = `l${key++}`;
    const items = list.items.map((item, i) => <li key={i}>{inline(item, `${k}-${i}`)}</li>);
    // The first number is kept, so a list broken by a blank line or a code
    // block still counts on from where it was.
    blocks.push(
      list.ordered ? (
        <ol key={k} start={list.start}>
          {items}
        </ol>
      ) : (
        <ul key={k}>{items}</ul>
      )
    );
    list = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (line.trimStart().startsWith('```')) {
      flushParagraph();
      flushList();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) code.push(lines[i++]);
      blocks.push(<pre key={`c${key++}`}>{code.join('\n')}</pre>);
      continue;
    }

    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);

    if (heading) {
      flushParagraph();
      flushList();
      const k = `h${key++}`;
      blocks.push(<h4 key={k}>{inline(heading[1], k)}</h4>);
    } else if (bullet || numbered) {
      flushParagraph();
      const ordered = Boolean(numbered);
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, start: numbered ? Number(numbered[1]) : 1, items: [] };
      list.items.push(bullet ? bullet[1] : numbered![2]);
    } else if (!line.trim()) {
      flushParagraph();
      // A blank line between two items of the same list does not end it.
      let ahead = i + 1;
      while (ahead < lines.length && !lines[ahead].trim()) ahead += 1;
      const following = lines[ahead] ?? '';
      const continues =
        list !== null &&
        (list.ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/).test(following);
      if (!continues) flushList();
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  flushList();

  return <div className="chat-text">{blocks}</div>;
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

function ToolCard({
  item,
  busy,
  onDecide
}: {
  item: ToolItem;
  busy: boolean;
  onDecide: (id: string, decision: ChatDecision) => void;
}) {
  const args = prettyArguments(item.arguments);
  return (
    <div className="chat-tool" data-state={item.state}>
      <details open={item.state === 'pending'}>
        <summary>
          <span className="chat-tool-name">{shortName(item.name)}</span>
          <span className="badge" data-chat-state={item.state}>
            {STATE_LABEL[item.state]}
          </span>
          {item.destructive ? <span className="muted small">reemplaza lo que había</span> : null}
        </summary>
        {args !== '{}' ? <pre className="chat-pre">{args}</pre> : null}
        {item.preview ? (
          <pre className="chat-pre chat-result">{prettyArguments(item.preview)}</pre>
        ) : null}
      </details>
      {item.state === 'pending' ? (
        <div className="row chat-approval">
          <button type="button" disabled={busy} onClick={() => onDecide(item.id, 'approve')}>
            Aprobar
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => onDecide(item.id, 'decline')}
          >
            Rechazar
          </button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

export function Chat({ conversationId: initialId, initialItems, ready, writes }: Props) {
  const router = useRouter();
  const [items, setItems] = useState<ChatItem[]>(initialItems);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);

  /**
   * The conversation this instance is drawing. A ref, not state: the request a
   * click sends must name the conversation as it is now, not as it was when the
   * callback was created.
   */
  const conversation = useRef<number | null>(initialId);
  /** The run in progress. A run that is no longer this one has been superseded. */
  const controller = useRef<AbortController | null>(null);
  /** Errors and notices of the last run: the server does not store them. */
  const notices = useRef<ChatItem[]>([]);
  /** The server render last taken in, to tell a new one from a re-render. */
  const rendered = useRef(initialItems);
  const log = useRef<HTMLDivElement | null>(null);
  /** Whether the log follows new text. Scrolling up to read stops it. */
  const pinned = useRef(true);

  // A layout effect, so the scroll happens in the same task as the render: a
  // frame in between would deliver a scroll event measured against the grown
  // log, and the log would stop following an answer nobody scrolled away from.
  useLayoutEffect(() => {
    const element = log.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [items]);

  // Leaving the page mid-turn stops it, rather than letting it spend tokens unseen.
  useEffect(() => () => controller.current?.abort(), []);

  /**
   * A new server render. Either the person went to another conversation —
   * a sidebar link, "Nueva conversación", a deletion — and this one starts
   * over, or the server caught up with the conversation already on screen, and
   * its stored version replaces what was drawn along the way.
   */
  useEffect(() => {
    if (rendered.current === initialItems) return;
    rendered.current = initialItems;

    // The URL still names this conversation but the server has none: it was
    // deleted from another tab. That is not the person going elsewhere, so
    // what is on screen stays — the error that said so included — and the next
    // message starts a new conversation.
    const named = new URLSearchParams(window.location.search).get('c');
    if (initialId === null && conversation.current !== null && named === String(conversation.current)) {
      conversation.current = null;
      window.history.replaceState(null, '', '/chat');
      return;
    }

    if (initialId !== conversation.current) {
      const running = controller.current;
      controller.current = null; // So the aborted run knows it was not "Detener".
      running?.abort();
      conversation.current = initialId;
      notices.current = [];
      pinned.current = true;
      setItems(initialItems);
      setInput('');
      setBusy(false);
      return;
    }
    // A run in progress refreshes when it ends; its stream is the newer truth.
    if (controller.current) return;
    setItems([...initialItems, ...notices.current]);
  }, [initialId, initialItems]);

  const apply = useCallback((event: ChatStreamEvent) => {
    switch (event.type) {
      case 'conversation':
        conversation.current = event.id;
        // The URL follows, so a reload comes back to this conversation.
        window.history.replaceState(null, '', `/chat?c=${event.id}`);
        return;
      case 'text':
        setItems((current) => {
          const last = current[current.length - 1];
          if (last?.kind === 'assistant') {
            return [...current.slice(0, -1), { ...last, text: last.text + event.delta }];
          }
          return [...current, { kind: 'assistant', key: nextKey(), text: event.delta }];
        });
        return;
      case 'tool_call':
        setItems((current) => [
          ...current,
          {
            kind: 'tool',
            key: nextKey(),
            id: event.call.id,
            name: event.call.name,
            arguments: event.call.arguments,
            state: event.needs_approval ? 'pending' : 'running',
            preview: null,
            destructive: event.destructive
          }
        ]);
        return;
      case 'tool_result':
        setItems((current) =>
          updateLatestCall(current, new Set([event.id]), (item) => ({
            ...item,
            state: event.status,
            preview: event.preview
          }))
        );
        return;
      case 'approval':
        setItems((current) =>
          updateLatestCall(current, new Set(event.calls.map((call) => call.id)), (item) => ({
            ...item,
            state: 'pending'
          }))
        );
        return;
      case 'notice':
      case 'error': {
        const notice: ChatItem = {
          kind: 'notice',
          key: nextKey(),
          text: event.message,
          tone: event.type === 'error' ? 'error' : 'info'
        };
        notices.current.push(notice);
        setItems((current) => [...current, notice]);
        return;
      }
      case 'done':
        return;
    }
  }, []);

  const run = useCallback(
    async (body: Record<string, unknown>) => {
      // One at a time: a second click while a run is open does nothing.
      if (controller.current) return;
      const abort = new AbortController();
      controller.current = abort;
      notices.current = [];
      setBusy(true);
      const current = () => controller.current === abort;

      try {
        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversation_id: conversation.current, ...body }),
          signal: abort.signal
        });
        if (!response.ok || !response.body) {
          const failure = (await response.json().catch(() => null)) as { error?: string } | null;
          if (current()) {
            apply({ type: 'error', message: failure?.error ?? `El servidor respondió ${response.status}.` });
          }
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done || !current()) break;
          buffer += decoder.decode(value, { stream: true });
          let newline = buffer.indexOf('\n');
          while (newline !== -1) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (line) {
              try {
                apply(JSON.parse(line) as ChatStreamEvent);
              } catch {
                // A line cut in half by a dropped connection: skip it.
              }
            }
            newline = buffer.indexOf('\n');
          }
        }
      } catch (error) {
        // Superseded by a move to another conversation: nothing to say here.
        if (!current()) return;
        if ((error as Error).name === 'AbortError') {
          apply({ type: 'notice', message: 'Detenido.' });
        } else {
          apply({ type: 'error', message: `Se cortó la conexión: ${(error as Error).message}` });
        }
      } finally {
        if (current()) {
          controller.current = null;
          setBusy(false);
          // Brings the stored conversation back, and the list on the side with
          // a new title or a new order.
          router.refresh();
        }
      }
    },
    [apply, router]
  );

  const send = () => {
    const message = input.trim();
    if (!message || busy) return;
    setInput('');
    pinned.current = true;
    setItems((current) => [
      // A new message answers any pending approval with a no, server-side; the
      // cards say so now instead of after the refresh.
      ...current.map((item) =>
        item.kind === 'tool' && item.state === 'pending' ? { ...item, state: 'declined' as const } : item
      ),
      { kind: 'user', key: nextKey(), text: message }
    ]);
    void run({ message });
  };

  const decide = (id: string, decision: ChatDecision) => {
    if (busy) return;
    setItems((current) =>
      updateLatestCall(current, new Set([id]), (item) => ({
        ...item,
        state: decision === 'approve' ? 'running' : 'declined'
      }))
    );
    void run({ decisions: { [id]: decision } });
  };

  return (
    <div className="chat card">
      <div
        className="chat-log"
        ref={log}
        // Announced once the turn settles, not token by token.
        aria-live="polite"
        aria-busy={busy}
        onScroll={(event) => {
          const element = event.currentTarget;
          pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
        }}
      >
        {items.length === 0 ? (
          <p className="muted chat-empty">
            Pregunta por el proyecto: qué está en curso, qué está bloqueado, qué dice una task o un
            documento. {EMPTY_STATE[writes]}
          </p>
        ) : null}
        {items.map((item) => {
          if (item.kind === 'user') {
            return (
              <div key={item.key} className="chat-msg chat-user">
                <RichText text={item.text} />
              </div>
            );
          }
          if (item.kind === 'assistant') {
            return (
              <div key={item.key} className="chat-msg chat-assistant">
                <RichText text={item.text} />
              </div>
            );
          }
          if (item.kind === 'notice') {
            return (
              <p
                key={item.key}
                className={`chat-notice small ${item.tone === 'error' ? 'blocked' : 'muted'}`}
              >
                {item.text}
              </p>
            );
          }
          return <ToolCard key={item.key} item={item} busy={busy} onDecide={decide} />;
        })}
        {busy ? <p className="muted small chat-thinking">Trabajando…</p> : null}
      </div>

      <form
        className="chat-input"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends; Shift+Enter is a new line. Not while an IME is composing.
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
          placeholder={ready ? 'Escribe un mensaje…' : 'El chat no está configurado.'}
          rows={2}
          maxLength={MAX_MESSAGE_LENGTH}
          disabled={!ready}
          aria-label="Mensaje"
        />
        {/* Two buttons in two places. One button that turned from Enviar into
            Detener under the cursor made a double click send and then stop. */}
        {busy ? (
          <button type="button" className="secondary" onClick={() => controller.current?.abort()}>
            Detener
          </button>
        ) : null}
        <button type="submit" disabled={!ready || busy || !input.trim()}>
          Enviar
        </button>
      </form>
    </div>
  );
}
