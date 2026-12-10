import Link from 'next/link';
import { Chat } from '@/components/chat';
import { chatStatus, resolveChatSettings } from '@/lib/hartask/chat/settings';
import { HartaskToolbox, type ChatTool } from '@/lib/hartask/chat/tools';
import type { ChatWriteMode } from '@/lib/hartask/config';
import { toChatItems } from '@/lib/hartask/chat/view';
import {
  getConversation,
  listConversations,
  listMessages,
  pendingToolCalls
} from '@/lib/hartask/repositories/chat';
import { deleteConversationAction } from './actions';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Chat · Hartask' };

/** What each tool does here, in the write mode that is set. */
function kindLabel(kind: ChatTool['kind'], writes: ChatWriteMode): string {
  if (kind === 'read') return 'lee';
  if (writes === 'read') return 'escribe · apagado en solo lectura';
  if (kind === 'instructional') return 'escribe · siempre con tu aprobación';
  return writes === 'auto' ? 'escribe' : 'escribe · con tu aprobación';
}

const WRITES_LABEL = {
  ask: 'pide aprobación antes de cada cambio',
  auto: 'cambia el board sin preguntar',
  read: 'solo lectura'
} as const;

function NotConfigured({ reason }: { reason: string | null }) {
  return (
    <article className="card notice stack">
      <span>
        <strong>El chat no está listo</strong>
        <div className="muted small">{reason}</div>
      </span>
      <Link href="/settings#chat" className="button">
        Configurar el chat
      </Link>
    </article>
  );
}

export default async function ChatPage({
  searchParams
}: {
  searchParams: Promise<{ c?: string }>;
}) {
  const params = await searchParams;
  const requested = Number(params.c);
  const conversation =
    Number.isInteger(requested) && requested > 0 ? getConversation(requested) : null;

  const settings = resolveChatSettings();
  const status = chatStatus();
  const conversations = listConversations();

  // The tools are listed from the server the chat will actually use, so this
  // page can never describe a capability the chat does not have.
  const toolbox = await HartaskToolbox.open();
  const tools = toolbox.tools;
  await toolbox.close();
  const destructive = new Set(tools.filter((tool) => tool.destructive).map((tool) => tool.name));

  const items = conversation
    ? toChatItems(listMessages(conversation.id), {
        pending: pendingToolCalls(conversation.id),
        destructive: (name) => destructive.has(name)
      })
    : [];

  return (
    <section className="stack sections">
      <header className="section-head">
        <h1>Chat</h1>
        <p className="muted small">
          {status.ready
            ? `${status.provider?.label} · ${status.model} · ${WRITES_LABEL[settings.writes]}`
            : 'Habla con un modelo que explora y maneja este board con las tools de Hartask.'}
        </p>
      </header>

      {!status.ready ? <NotConfigured reason={status.reason} /> : null}

      <div className="chat-layout">
        <aside className="card stack chat-side">
          <Link href="/chat" className="chip">
            Nueva conversación
          </Link>
          {conversations.length ? (
            <ul className="chat-conversations">
              {conversations.map((entry) => (
                <li key={entry.id} aria-current={entry.id === conversation?.id ? 'page' : undefined}>
                  <Link href={`/chat?c=${entry.id}`} title={entry.title}>
                    {entry.title}
                  </Link>
                  <form action={deleteConversationAction}>
                    <input type="hidden" name="id" value={entry.id} />
                    <input
                      type="hidden"
                      name="current"
                      value={entry.id === conversation?.id ? '1' : '0'}
                    />
                    <button
                      type="submit"
                      className="icon-button"
                      title="Borrar la conversación"
                      aria-label={`Borrar la conversación ${entry.title}`}
                    >
                      <span aria-hidden="true">×</span>
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">Todavía no hay conversaciones.</p>
          )}

          <details>
            <summary className="small">Qué puede hacer</summary>
            <ul className="plain small">
              {tools.map((tool) => (
                <li key={tool.name}>
                  <code>{tool.name.replace(/^hartask_/, '')}</code>{' '}
                  <span className="muted">{kindLabel(tool.kind, settings.writes)}</span>
                </li>
              ))}
            </ul>
            <p className="muted small">
              Solo ve lo que guarda Hartask: no lee ni edita el código. Lo que cambia en las
              tasks queda en su historia firmado como <code>chat</code>; las notas, el Project
              Context y los prompts todavía no llevan firma.
            </p>
          </details>
        </aside>

        {/* No key: the component tells a conversation it started itself from
            one the person navigated to, and a key would remount it and lose
            what only the browser holds when its own first turn ends. */}
        <Chat
          conversationId={conversation?.id ?? null}
          initialItems={items}
          ready={status.ready}
          writes={settings.writes}
        />
      </div>

      {status.ready ? (
        <p className="muted small">
          Lo que el chat lee del board se envía a {status.provider?.label} para responder.
        </p>
      ) : null}
    </section>
  );
}
