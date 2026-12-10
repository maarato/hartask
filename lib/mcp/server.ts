import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { autoArchiveIfEnabled } from '@/lib/hartask/auto-archive';
import { syncSettings } from '@/lib/hartask/config';
import { HARTASK_AGENT_CONTRACT } from '@/lib/hartask/contract';
import { redactedConfig } from '@/lib/hartask/settings';
import { onboarding } from '@/lib/hartask/onboarding';
import {
  lastHarnessScan,
  listHarnessComponents,
  runHarnessScan
} from '@/lib/hartask/repositories/harness';
import { createHandoff, getLatestHandoff, listHandoffs } from '@/lib/hartask/repositories/handoff';
import {
  claimNextPrompt,
  completePrompt,
  createPrompt,
  failPrompt,
  listPrompts
} from '@/lib/hartask/repositories/prompts';
import { contextIndex, getContext, writeContext } from '@/lib/hartask/repositories/contexts';
import { ensureProject, updateProjectSummary } from '@/lib/hartask/repositories/projects';
import {
  addNote,
  archiveTask,
  countTasksByStatus,
  createTask,
  getCurrentTask,
  getTaskByRef,
  listEvents,
  listNotes,
  listTaskTree,
  recordEvent,
  setTaskStatus,
  unarchiveTask,
  updateTask
} from '@/lib/hartask/repositories/tasks';
import { listOrigins } from '@/lib/hartask/sync/identity';
import { isRemoteStoreUrl, SyncRefusedError } from '@/lib/hartask/sync/remote';
import { lastSync, runSync } from '@/lib/hartask/sync/run';
import { PROMPT_STATUSES, TASK_STATUSES, type TaskNode } from '@/lib/hartask/types';

/**
 * Hartask over MCP.
 *
 * The tools are the semantic operations the README asks for — complete_task,
 * not query_sql. An agent depends on Hartask's concepts, so the database schema
 * stays free to change underneath it.
 *
 * create_task and create_prompt are not in the README's list, which is an
 * oversight there rather than a decision: docs/FIRST-RUN.md tells an agent to
 * migrate an existing task file, and without them it could only read.
 */

const json = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }]
});

const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] });

/**
 * Hints for MCP clients about what a tool does. The spec's defaults assume the
 * worst — not read-only, destructive — so only what is true is said here:
 * READ_ONLY on tools that change nothing, ADDITIVE on writes that only append.
 *
 * hartask_get_harness is not marked read-only: with rescan it rewrites the
 * stored scan, and a hint that is true only sometimes is not a hint.
 */
const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const ADDITIVE = { destructiveHint: false, openWorldHint: false } as const;

/**
 * A task tree reduced to what a list is for: telling tasks apart and seeing
 * where each one stands. The full row is one hartask_get_task away, and a
 * large board in full does not fit in a small model's context.
 */
type CompactTask = {
  public_id: string;
  title: string;
  status: string;
  category: string | null;
  next_action: string | null;
  blocked_reason: string | null;
  children?: CompactTask[];
};

function compactTree(nodes: TaskNode[]): CompactTask[] {
  return nodes.map((node) => ({
    public_id: node.public_id,
    title: node.title,
    status: node.status,
    category: node.category,
    next_action: node.next_action,
    blocked_reason: node.blocked_reason,
    ...(node.children.length ? { children: compactTree(node.children) } : {})
  }));
}

const failure = (message: string) => ({
  content: [{ type: 'text' as const, text: message }],
  isError: true
});

/**
 * The cold-start briefing an MCP client gets.
 *
 * Not the same shape as GET /api/context, which answers the same question in
 * more detail for a caller that asked for it directly. Two shapes is a choice;
 * two shapes that disagree is a bug, and one did — this one reported the prompt
 * queue while the route still said the queue did not exist.
 */
function briefing() {
  const project = ensureProject();
  const handoff = getLatestHandoff();
  const current = getCurrentTask();
  const counts = countTasksByStatus();
  const queued = listPrompts({ status: ['READY'] });

  return {
    project: { name: project.name, context: project.summary },
    current_task: current && {
      id: current.public_id,
      title: current.title,
      status: current.status,
      next_action: current.next_action
    },
    task_counts: counts,
    handoff: handoff && {
      at: handoff.created_at,
      what_was_done: handoff.what_was_done,
      current_state: handoff.current_state,
      next_step: handoff.next_step,
      known_problems: handoff.known_problems?.split('\n').filter(Boolean) ?? [],
      important_files: handoff.important_files
    },
    queued_prompts: queued.length,
    // The index, never the bodies. hartask_get_context_doc promises it rides
    // here, and an agent that has to already know a document exists in order
    // to find it never reads one.
    contexts: contextIndex(),
    recent_events: listEvents({ limit: 10 }).map((event) => ({
      at: event.created_at,
      type: event.event_type,
      summary: event.summary
    })),
    onboarding: onboarding()
  };
}

export function createHartaskMcpServer(): McpServer {
  const server = new McpServer(
    { name: 'hartask', version: '0.1.0' },
    { instructions: HARTASK_AGENT_CONTRACT, capabilities: { tools: {}, resources: {} } }
  );

  // -------------------------------------------------------------------------
  // Session and context
  // -------------------------------------------------------------------------

  server.registerTool(
    'hartask_start_session',
    {
      description:
        'The cold-start briefing: what this project is, what was being worked on, what is next, and what is queued. Call this before substantial work.',
      annotations: READ_ONLY,
      inputSchema: {}
    },
    async () => json(briefing())
  );

  server.registerTool(
    'hartask_get_context',
    {
      description: 'The same project state as hartask_start_session. Use either.',
      annotations: READ_ONLY,
      inputSchema: {}
    },
    async () => json(briefing())
  );

  // -------------------------------------------------------------------------
  // Tasks
  // -------------------------------------------------------------------------

  server.registerTool(
    'hartask_list_tasks',
    {
      description:
        'The task board, as a hierarchy. Archived tasks are excluded unless asked for. ' +
        'On a large board, filter, or pass compact for titles and states only.',
      annotations: READ_ONLY,
      inputSchema: {
        status: z.array(z.enum(TASK_STATUSES)).optional().describe('Filter by status'),
        include_closed: z.boolean().optional().describe('Defaults to true'),
        category: z
          .string()
          .nullable()
          .optional()
          .describe('Only this area, e.g. "sync"; null for tasks with no category'),
        include_archived: z.boolean().optional().describe('Also list archived tasks'),
        compact: z
          .boolean()
          .optional()
          .describe('Id, title, status, category, next action and blocker only')
      }
    },
    async ({ status, include_closed, category, include_archived, compact }) => {
      const tree = listTaskTree({
        status,
        includeClosed: include_closed ?? true,
        category,
        includeArchived: include_archived ?? false
      });
      return json({ counts: countTasksByStatus(), tasks: compact ? compactTree(tree) : tree });
    }
  );

  server.registerTool(
    'hartask_create_task',
    {
      description:
        'Create a task. Use parent_id to nest it under another, which is how a goal gets its steps.',
      annotations: ADDITIVE,
      inputSchema: {
        title: z.string(),
        description: z.string().optional(),
        status: z.enum(TASK_STATUSES).optional().describe('Defaults to BACKLOG'),
        next_action: z.string().optional(),
        parent_id: z.string().optional().describe('Public or numeric id of the parent task'),
        priority: z.number().optional(),
        category: z
          .string()
          .nullable()
          .optional()
          .describe(
            'Area label, e.g. "sync". Omit it on a subtask to take the one from its parent; pass null for no area. Reuses an existing spelling if one matches'
          ),
        agent_id: z.string().optional()
      }
    },
    async ({ title, description, status, next_action, parent_id, priority, category, agent_id }) => {
      const parent = parent_id ? getTaskByRef(parent_id) : null;
      if (parent_id && !parent) return failure(`Parent task not found: ${parent_id}`);
      const created = createTask({
        title,
        description,
        status,
        nextAction: next_action,
        parentId: parent?.id ?? null,
        priority,
        category,
        agentId: agent_id ?? 'mcp'
      });
      // The same rule the HTTP routes follow: after a mutation that can raise
      // the archivable count, never during a read. Restoring is not one.
      autoArchiveIfEnabled();
      return json(created);
    }
  );

  server.registerTool(
    'hartask_get_task',
    {
      description: 'One task with its notes and its full event history.',
      annotations: READ_ONLY,
      inputSchema: { id: z.string().describe('Public id such as TASK-001, or the numeric id') }
    },
    async ({ id }) => {
      const task = getTaskByRef(id);
      if (!task) return failure(`Task not found: ${id}`);
      return json({ task, notes: listNotes(task.id), events: listEvents({ taskId: task.id }) });
    }
  );

  server.registerTool(
    'hartask_claim_task',
    {
      description: 'Take a task and mark it in progress, before starting work on it.',
      annotations: ADDITIVE,
      inputSchema: {
        id: z.string(),
        agent_id: z.string().optional().describe('Who is taking it')
      }
    },
    async ({ id, agent_id }) => {
      const task = getTaskByRef(id);
      if (!task) return failure(`Task not found: ${id}`);
      const claimed = setTaskStatus(task.id, 'IN_PROGRESS', { agentId: agent_id ?? 'mcp' });
      autoArchiveIfEnabled();
      return json(claimed);
    }
  );

  server.registerTool(
    'hartask_update_task',
    {
      description:
        'Change a task. A status transition is recorded as an event on its own; renaming is not.',
      inputSchema: {
        id: z.string(),
        status: z.enum(TASK_STATUSES).optional(),
        title: z.string().optional(),
        description: z.string().nullable().optional(),
        next_action: z.string().optional(),
        blocked_reason: z.string().optional().describe('Why it is blocked, when status is BLOCKED'),
        priority: z.number().optional(),
        category: z
          .string()
          .nullable()
          .optional()
          .describe('Area label. Pass null to take the task out of its category'),
        agent_id: z.string().optional()
      }
    },
    async ({
      id,
      status,
      title,
      description,
      next_action,
      blocked_reason,
      priority,
      category,
      agent_id
    }) => {
      const task = getTaskByRef(id);
      if (!task) return failure(`Task not found: ${id}`);
      const updated = updateTask(task.id, {
        status,
        title,
        description,
        nextAction: next_action,
        blockedReason: blocked_reason,
        priority,
        category,
        agentId: agent_id ?? 'mcp'
      });
      if (status) autoArchiveIfEnabled();
      return json(updated);
    }
  );

  server.registerTool(
    'hartask_archive_task',
    {
      description:
        'Take a finished or abandoned task off the board, or put it back. Archiving is ' +
        'orthogonal to status: it hides a task without changing whether it was done. Only a ' +
        'root task in DONE or BACKLOG can be archived, and it takes its subtasks with it.',
      inputSchema: {
        id: z.string(),
        restore: z.boolean().optional().describe('Put it back on the board instead'),
        agent_id: z.string().optional()
      }
    },
    async ({ id, restore, agent_id }) => {
      const task = getTaskByRef(id);
      if (!task) return failure(`Task not found: ${id}`);
      try {
        return json(
          restore
            ? unarchiveTask(task.id, agent_id ?? 'mcp')
            : archiveTask(task.id, agent_id ?? 'mcp')
        );
      } catch (error) {
        // A subtask, or a task that is still open: the rule is the caller's to
        // respect, so it is named rather than swallowed.
        return failure((error as Error).message);
      }
    }
  );

  server.registerTool(
    'hartask_write_project_context',
    {
      description:
        'Replace the Project Context: what this project IS, short enough to read in a minute. ' +
        'It is the whole text, not an append. Change it for a real architectural or product ' +
        'shift — where you left off is a handoff, and how a part works is a shared context ' +
        '(hartask_write_context_doc).',
      annotations: { destructiveHint: true },
      inputSchema: { context: z.string() }
    },
    async ({ context }) => json(updateProjectSummary(context))
  );

  server.registerTool(
    'hartask_add_note',
    {
      description: 'Write a note on a task. Notes are what was written; events are what happened.',
      annotations: ADDITIVE,
      inputSchema: { id: z.string(), body: z.string() }
    },
    async ({ id, body }) => {
      const task = getTaskByRef(id);
      if (!task) return failure(`Task not found: ${id}`);
      return json(addNote(task.id, body, 'agent'));
    }
  );

  server.registerTool(
    'hartask_record_event',
    {
      description:
        'Record something meaningful that happened. Meaningful, not every file write: status transitions are recorded automatically.',
      annotations: ADDITIVE,
      inputSchema: {
        event_type: z.string().describe('Such as TEST_FAILED or DECISION_MADE'),
        summary: z.string().optional(),
        task_id: z.string().optional(),
        agent_id: z.string().optional()
      }
    },
    async ({ event_type, summary, task_id, agent_id }) => {
      const task = task_id ? getTaskByRef(task_id) : null;
      if (task_id && !task) return failure(`Task not found: ${task_id}`);
      return json(
        recordEvent({
          taskId: task?.id ?? null,
          eventType: event_type,
          summary,
          agentId: agent_id ?? 'mcp'
        })
      );
    }
  );

  // -------------------------------------------------------------------------
  // Prompt Stack
  // -------------------------------------------------------------------------

  server.registerTool(
    'hartask_create_prompt',
    {
      description:
        'Queue an instruction for an agent to execute. Created as DRAFT unless status says READY, so nothing is claimable by accident.',
      annotations: ADDITIVE,
      inputSchema: {
        prompt: z.string().describe('The instruction itself'),
        title: z.string().optional(),
        task_id: z.string().optional().describe('The task this prompt serves'),
        status: z.enum(['DRAFT', 'READY']).optional(),
        priority: z.number().optional()
      }
    },
    async ({ prompt, title, task_id, status, priority }) => {
      const task = task_id ? getTaskByRef(task_id) : null;
      if (task_id && !task) return failure(`Task not found: ${task_id}`);
      return json(
        createPrompt({ prompt, title, taskId: task?.id ?? null, status, priority })
      );
    }
  );

  server.registerTool(
    'hartask_list_prompts',
    {
      description:
        'The Prompt Stack in queue order, with every status unless filtered. Reading it claims ' +
        'nothing: use hartask_claim_next_prompt to take work.',
      annotations: READ_ONLY,
      inputSchema: {
        status: z.array(z.enum(PROMPT_STATUSES)).optional().describe('Filter by status'),
        task_id: z.string().optional().describe('Only the prompts serving this task')
      }
    },
    async ({ status, task_id }) => {
      const task = task_id ? getTaskByRef(task_id) : null;
      if (task_id && !task) return failure(`Task not found: ${task_id}`);
      return json(listPrompts({ status, taskId: task?.id }));
    }
  );

  server.registerTool(
    'hartask_claim_next_prompt',
    {
      description:
        'Take the next queued prompt. Claim, never get: two agents calling this never receive the same prompt. Finish with complete or fail.',
      inputSchema: { agent_id: z.string().describe('Who is taking the work') }
    },
    async ({ agent_id }) => {
      const claim = claimNextPrompt(agent_id);
      if (!claim) return text('The queue is empty; there is nothing to claim.');
      return json({ prompt: claim.prompt, run: claim.run });
    }
  );

  server.registerTool(
    'hartask_complete_prompt',
    {
      description: 'Close a claimed prompt as done, with what was accomplished.',
      inputSchema: { id: z.string().describe('Prompt uuid or numeric id'), summary: z.string().optional() }
    },
    async ({ id, summary }) => {
      try {
        return json(completePrompt(/^\d+$/.test(id) ? Number(id) : id, summary));
      } catch (error) {
        return failure((error as Error).message);
      }
    }
  );

  server.registerTool(
    'hartask_fail_prompt',
    {
      description:
        'Record a failed attempt. The prompt returns to the queue by default, keeping the attempt; pass retry false to give up on it.',
      inputSchema: {
        id: z.string(),
        error: z.string().describe('What went wrong'),
        retry: z.boolean().optional().describe('Defaults to true')
      }
    },
    async ({ id, error, retry }) => {
      try {
        return json(failPrompt(/^\d+$/.test(id) ? Number(id) : id, error, { retry: retry ?? true }));
      } catch (caught) {
        return failure((caught as Error).message);
      }
    }
  );

  // -------------------------------------------------------------------------
  // Harness
  // -------------------------------------------------------------------------

  server.registerTool(
    'hartask_get_context_doc',
    {
      description:
        'Read one shared context in full. The index of what exists rides in every ' +
        'hartask_get_context briefing, so you never have to guess a slug.',
      annotations: READ_ONLY,
      inputSchema: { slug: z.string() }
    },
    async ({ slug }) => {
      const document = getContext(slug);
      if (!document) {
        return failure(
          `No shared context named ${slug}. The briefing from hartask_get_context lists them.`
        );
      }
      return json(document);
    }
  );

  server.registerTool(
    'hartask_write_context_doc',
    {
      // The boundary lives here and not only in a skill, because a tool
      // description is the one thing an agent reads without fail. An agent that
      // files a checkpoint as a document leaves something that claims to be
      // current and is a snapshot.
      description:
        'Write a shared context: a durable document about how a part of this project ' +
        'works and why, so the next agent does not derive it again. Writing an existing ' +
        'slug corrects that document in place; fields you leave out keep what it already ' +
        'says. Do not use this for: where you left off (that is a handoff, ' +
        'hartask_update_handoff), what you found doing one task (a note on that task, ' +
        'hartask_add_note), or what the project IS (Project Context, which stays short ' +
        'enough to read in a minute). If it would be stale in a week, it is one of those ' +
        'instead.',
      inputSchema: {
        slug: z.string().describe('Short name, e.g. "sync-merge". Reused if it exists'),
        title: z.string().optional().describe('Required the first time'),
        purpose: z
          .string()
          .nullable()
          .optional()
          .describe('One line, shown in every briefing so a reader can tell whether to open it'),
        body: z.string().nullable().optional().describe('Markdown'),
        category: z
          .string()
          .nullable()
          .optional()
          .describe('Same area vocabulary the tasks use, e.g. "sync"'),
        valid_as_of: z
          .string()
          .nullable()
          .optional()
          .describe('Public id of the task this was last true as of, e.g. "TASK-067"'),
        agent_id: z.string().optional()
      }
    },
    async ({ slug, title, purpose, body, category, valid_as_of, agent_id }) => {
      try {
        return json(
          writeContext({
            slug,
            title,
            purpose,
            body,
            category,
            validAsOf: valid_as_of,
            agentId: agent_id ?? 'mcp'
          })
        );
      } catch (error) {
        // A new document with no title, or a slug that is not usable: both are
        // the caller's to fix, so say which rather than failing opaquely.
        return failure((error as Error).message);
      }
    }
  );

  server.registerTool(
    'hartask_get_harness',
    {
      description:
        'What instructions, skills, agents, MCP servers and hooks apply to this project. Reports what was found on disk, not what it means.',
      annotations: { destructiveHint: false, openWorldHint: false },
      inputSchema: {
        rescan: z.boolean().optional().describe('Read the disk again instead of the stored scan')
      }
    },
    async ({ rescan }) => {
      if (rescan) return json(runHarnessScan());

      const scan = lastHarnessScan();
      const components = listHarnessComponents();
      if (!scan) {
        return json({
          components,
          scanned: false,
          hint: 'Nothing has been scanned yet. Call again with rescan true.'
        });
      }
      return json({
        components,
        scanned_at: scan.finished_at ?? scan.started_at,
        summary: JSON.parse(scan.summary_json ?? 'null')
      });
    }
  );

  // -------------------------------------------------------------------------
  // Handoff
  // -------------------------------------------------------------------------

  server.registerTool(
    'hartask_list_handoffs',
    {
      description:
        'Previous checkpoints, newest first: how the state of the project was understood over ' +
        'time. The current one is also in the hartask_start_session briefing.',
      annotations: READ_ONLY,
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional().describe('Defaults to 5')
      }
    },
    async ({ limit }) =>
      json(
        listHandoffs(limit ?? 5).map((handoff) => ({
          at: handoff.created_at,
          source: handoff.source,
          current_task: handoff.current_task && {
            id: handoff.current_task.public_id,
            title: handoff.current_task.title
          },
          what_was_done: handoff.what_was_done,
          current_state: handoff.current_state,
          next_step: handoff.next_step,
          known_problems: handoff.known_problems?.split('\n').filter(Boolean) ?? [],
          important_files: handoff.important_files,
          important_decisions: handoff.important_decisions
        }))
      )
  );

  server.registerTool(
    'hartask_update_handoff',
    {
      description:
        'Write a checkpoint: where the work stands and what comes next. After meaningful progress and before ending a session, not after every tool call.',
      // Append-only: the previous checkpoint stays in the history.
      annotations: ADDITIVE,
      inputSchema: {
        current_task: z.string().optional(),
        done: z.string().optional().describe('What was implemented'),
        current_state: z.string().optional().describe('What works right now'),
        next: z.string().optional().describe('The single next action'),
        problems: z.array(z.string()).optional(),
        important_files: z.array(z.string()).optional(),
        important_decisions: z.string().optional(),
        agent_run_id: z.string().optional()
      }
    },
    async (input) => {
      if (!input.done && !input.current_state && !input.next && !input.problems?.length) {
        return failure('A handoff needs at least one of: done, current_state, next, problems');
      }
      return json(
        createHandoff({
          currentTask: input.current_task,
          whatWasDone: input.done,
          currentState: input.current_state,
          nextStep: input.next,
          knownProblems: input.problems,
          importantFiles: input.important_files,
          importantDecisions: input.important_decisions,
          agentRunId: input.agent_run_id ?? 'mcp'
        })
      );
    }
  );

  // -------------------------------------------------------------------------
  // Sync
  // -------------------------------------------------------------------------

  server.registerTool(
    'hartask_sync',
    {
      description:
        'Merge this board with the configured remote store or peer. Nothing written through ' +
        'these tools leaves this machine until a sync runs, and a sync sends the whole board — ' +
        'so run it after a handoff, and ask the user before the first one.',
      inputSchema: {
        confirm_first_sync: z
          .boolean()
          .optional()
          .describe('Only needed when this instance has never synced. Ask the user first')
      }
    },
    async ({ confirm_first_sync }) => {
      const { url, token } = syncSettings();
      if (!url || (!isRemoteStoreUrl(url) && !token)) {
        return failure(
          'No sync is configured for this project, so there is nowhere to send the board. ' +
            'A person sets HARTASK_SYNC_URL — and a token, unless the URL is a libsql: or ' +
            'file: store — in the environment or on /settings.'
        );
      }

      // Whether the two have ever met is durable state: a remote origin row
      // exists only once a changeset has been applied. Reading it out of a
      // SYNC_COMPLETED event instead would ask for confirmation a second time
      // on a board busy enough to push that event out of the scan.
      const paired = listOrigins().some((origin) => !origin.is_local);
      if (!paired && confirm_first_sync !== true) {
        return failure(
          `This instance has never synced, and the first one uploads the whole board to ${url}. ` +
            `That is the user's call rather than yours: ask, and call again with ` +
            'confirm_first_sync true once they have agreed.'
        );
      }

      try {
        return json({ outcome: await runSync(), last_sync: lastSync() });
      } catch (error) {
        // adopt_project is deliberately not a parameter here. It merges two
        // boards in a way no later sync can undo, and an agent retrying a
        // refusal with the override set is exactly what the guard is for.
        if (error instanceof SyncRefusedError) {
          return failure(
            `${(error as Error).message}

The configuration is wrong rather than the network, ` +
              'and that last override is not available through MCP — a person runs it ' +
              'deliberately with POST /api/sync {"action":"sync","adopt_project":true}.'
          );
        }
        return failure(`Sync failed: ${(error as Error).message}`);
      }
    }
  );

  // -------------------------------------------------------------------------
  // Resources
  // -------------------------------------------------------------------------

  const resource = (uri: string, name: string, description: string, read: () => unknown) =>
    server.registerResource(name, uri, { description, mimeType: 'application/json' }, async () => ({
      contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(read(), null, 2) }]
    }));

  resource('hartask://project', 'project', 'The project and its Project Context', () => {
    const project = ensureProject();
    return { name: project.name, context: project.summary };
  });

  resource('hartask://project/summary', 'summary', 'Project Context plus the last handoff', () => ({
    context: ensureProject().summary,
    handoff: getLatestHandoff()
  }));

  resource('hartask://tasks', 'tasks', 'The task board as a hierarchy', () => listTaskTree());

  resource('hartask://tasks/current', 'current-task', 'The task a session should resume', () =>
    getCurrentTask()
  );

  resource('hartask://prompts/queue', 'prompt-queue', 'Prompts waiting to be claimed', () =>
    listPrompts({ status: ['READY'] })
  );

  resource('hartask://history/recent', 'recent-history', 'What happened lately', () =>
    listEvents({ limit: 50 })
  );

  resource(
    'hartask://contexts',
    'contexts',
    'Shared contexts: durable documents agents write for each other. Index only, no bodies',
    () => contextIndex()
  );

  // A template with a list callback, so a client can enumerate the documents
  // instead of having to be told a slug. The index is what keeps this
  // collection from being written to and never read.
  server.registerResource(
    'context',
    new ResourceTemplate('hartask://contexts/{slug}', {
      list: async () => ({
        resources: contextIndex().map((doc) => ({
          uri: `hartask://contexts/${doc.slug}`,
          name: doc.title,
          description: doc.purpose ?? undefined,
          mimeType: 'application/json'
        }))
      })
    }),
    {
      description: 'One shared context, body included',
      mimeType: 'application/json'
    },
    async (uri, variables) => {
      const slug = String(variables.slug);
      const document = getContext(slug);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(
              document ?? { error: `No shared context named ${slug}` },
              null,
              2
            )
          }
        ]
      };
    }
  );

  // Read, never write. An agent that knows the archive threshold and whether a
  // store is configured makes better decisions; one that can change the sync
  // URL or rename the project makes a change the user never saw happen.
  resource(
    'hartask://settings',
    'settings',
    'The effective configuration, secrets redacted. Read-only: only the user changes it',
    () => redactedConfig()
  );

  resource(
    'hartask://harness',
    'harness',
    'Instructions, skills, agents, MCP servers and hooks found in this project',
    () => ({ components: listHarnessComponents(), scanned_at: lastHarnessScan()?.finished_at ?? null })
  );

  return server;
}

/**
 * The tools this server registers, for the discovery response at GET /mcp.
 *
 * Hand-written and kept honest by a test that compares it against what
 * tools/list actually answers, in both directions. The comment here used to
 * claim the two could not disagree, which nothing enforced — a tool added to
 * one list and not the other left discovery lying, quietly.
 */
export function hartaskToolNames(): string[] {
  return [
    'hartask_start_session',
    'hartask_get_context',
    'hartask_list_tasks',
    'hartask_create_task',
    'hartask_get_task',
    'hartask_claim_task',
    'hartask_update_task',
    'hartask_add_note',
    'hartask_record_event',
    'hartask_create_prompt',
    'hartask_list_prompts',
    'hartask_claim_next_prompt',
    'hartask_complete_prompt',
    'hartask_fail_prompt',
    'hartask_update_handoff',
    'hartask_list_handoffs',
    'hartask_archive_task',
    'hartask_write_project_context',
    'hartask_sync',
    'hartask_get_context_doc',
    'hartask_write_context_doc',
    'hartask_get_harness'
  ];
}

