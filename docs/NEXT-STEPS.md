# Suggested implementation order

## Done

1. ~~Add a SQLite repository layer around `better-sqlite3`.~~
   `lib/db/client.ts` (connection, WAL, foreign keys, schema bootstrap),
   `lib/hartask/config.ts`, `lib/hartask/types.ts` and
   `lib/hartask/repositories/{projects,tasks}.ts`.
2. ~~Seed one project row and basic sample tasks.~~
   `npm run db:seed` (idempotent: skipped when tasks already exist). The project
   row is also created automatically by `ensureProject()` on first request.
3. ~~Replace the Tasks UI samples with DB-backed data.~~
   `/tasks` renders the `parent_id` hierarchy from SQLite and mutates through
   server actions; `/api/tasks`, `/api/tasks/[id]` and `/api/context` return
   real rows.
4. ~~Implement the handoff repository and wire `/summary` and `/api/handoff` to
   `project_handoff`.~~
   `lib/hartask/repositories/handoff.ts` is append-only: each checkpoint is a
   new row and the current handoff is the latest one, so the project keeps the
   trail of how its state was understood over time. `/api/context` now returns
   it, which makes that endpoint a real cold-start briefing.

Hartask's own backlog is loaded into Hartask with
`node scripts/dev/load-roadmap.mjs` against a running server. That script is
project-specific dev tooling and writes over the HTTP API, which is the same
path an agent uses; `db:seed` stays generic because Hartask is meant to be
copied into other repositories.

5. ~~Write an AGENTS.md that points at the interface that exists.~~
   `AGENTS.bootstrap.example.md` now documents the HTTP API instead of MCP
   tools that do not exist, the repository has its own `AGENTS.md`, and
   `lib/hartask/contract.ts` separates the durable rules from what is callable
   today. `/api/mcp` no longer advertises unimplemented tools.

6. ~~Implement the task detail view.~~
   `/tasks/[id]` accepts a public id or a row id, and shows the task's own
   notes and its complete event timeline, with status transitions rendered from
   the recorded payload. The board links to it from each public id.

7. ~~Add a settings page.~~
   `/settings` writes `hartask.config.json`, chosen over a settings table
   because the loader already resolves env > file > default and a table would
   have added a fourth level to that chain. Only values that take effect
   immediately are editable; port, database and project root are read at boot
   and are shown read-only. A value being overridden by an environment variable
   is flagged on the field, because otherwise it would save and appear to do
   nothing.

## Next

7. ~~Implement Prompt Stack and the atomic `claim_next_prompt` transaction.~~
   `lib/hartask/repositories/prompts.ts`. The claim runs in an IMMEDIATE
   transaction: a deferred one takes its write lock only at the UPDATE, leaving
   a window where another connection could read the same row as READY. Claiming
   marks a prompt CLAIMED, following the lifecycle in the README; the open run
   row is what says execution is in flight.
8. ~~Implement prompt runs.~~
   A failed attempt returns the prompt to the queue by default and keeps the
   attempt, because the queue exists for instructions that need several tries.
   `retry: false` gives up instead.
9. ~~Replace the `/api/mcp` placeholder with a real MCP Streamable HTTP endpoint
   on the same port.~~
   `/mcp` and `/api/mcp` mount the same server. The SDK's own transport wants
   Node's IncomingMessage/ServerResponse, which an App Router handler does not
   have, so `lib/mcp/transport.ts` bridges one message in and one out and lets
   the SDK own every protocol decision. Stateless: each POST is a complete
   exchange.
10. ~~Expose semantic Hartask MCP tools over the repositories.~~
   14 tools and six `hartask://` resources. `hartask_create_task` and
   `hartask_create_prompt` are not in the README's list — an oversight there,
   since `docs/FIRST-RUN.md` asks an agent to migrate an existing task file and
   without them it could only read.
11. ~~Implement the project harness scanner.~~
    `lib/hartask/harness/scanner.ts` classifies by path, and expands a settings
    file into the MCP servers and hook events it declares — listing only the
    file would hide what the agent can actually reach. Scan paths hang off
    `projectRoot` so one setting decides where the project is. A rescan replaces
    rather than merges, or a component deleted from disk would stay in the view
    forever, and the scan summary keeps the count of changed hashes.
    `hartask_get_harness` is now offered, and reports an unscanned project as
    unscanned rather than as empty.
12. ~~Add generated Mermaid diagrams for Summary and Harness.~~ **Done.**
    Harness draws itself from the scan, so the picture cannot drift from the
    disk; Summary draws whatever ```mermaid block the Project Context contains.
    Both degrade to the diagram source rather than to an empty box.
13. ~~Add adapters for Claude and Cursor.~~ **Done.** A role defined in Hartask
    is written into the same paths the scanner reads — `.claude/agents/<slug>.md`
    and `.cursor/rules/<slug>.mdc` — so the next scan finds what was exported.
    It is the one thing Hartask writes into a project it otherwise only
    observes, so it never happens as a side effect: the page shows the exact
    path and the exact text, and writing is its own submit.
    Codex is not a destination. The scanner matches a `.codex/` directory and
    nothing inside it, so there is no slot anyone verified.
14. Inject the Hartask bootstrap into an existing `AGENTS.md`. Editing a file
    the user wrote is a different decision from creating one in a conventional
    slot, and needs an answer for what happens on the second run.
15. Add Stop/session-end integration where a host supports hooks.

## Auto-archive

Off by default: a board emptying itself unprompted has to be something the user
chose. When on, it runs after a mutation that can raise the archivable count —
creating a task, changing a status, or lowering the threshold — because the
count can only cross the threshold when something changes, and a page render
must not mutate state. Restoring a task raises the count too but does not
re-trigger it; archiving straight back would be the feature fighting the user.

Archiving is attributed to `auto-archive` on each event, so a board that
emptied itself is distinguishable from one someone cleared by hand.

The MCP tools follow the same rule as the HTTP routes: `hartask_create_task`,
`hartask_claim_task` and a status change through `hartask_update_task` run it;
restoring through `hartask_archive_task` does not. Before the chat, MCP never
ran it at all, which nobody had noticed because nothing wrote the board through
MCP while someone watched.

## Chat

A `/chat` tab where a person talks to a model about the board. Off until a
provider is chosen on `/settings`.

- **One client, every provider.** OpenRouter, Groq, DeepSeek, Qwen, OpenAI,
  Mistral, Gemini, Ollama and LM Studio all speak `POST /chat/completions` with
  tools. What each one bends is written in its preset
  (`lib/hartask/chat/presets.ts`), verified against each provider's
  documentation on 2026-12-09: Groq refuses `name` on a tool message, Mistral
  wants nine-character call ids, Gemini 3+ refuses a turn whose thought
  signature did not come back, DeepSeek with thinking on refuses a history
  without every earlier turn's reasoning (so its preset turns thinking off, and
  the OpenRouter preset does the same for DeepSeek models), and OpenAI's models
  from 5.1 on take tools on this endpoint only with `reasoning_effort: "none"`.
  Each of these has a test.
- **Its hands are the MCP tools.** The chat connects to the same server `/mcp`
  serves, in process, and offers the model those tools. It reads no source
  code and runs no command. `CHAT_TOOL_POLICY` classifies every tool — read,
  write, instructional (always asks, even in `auto`: Project Context,
  checkpoints, shared documents, prompts, because every later agent reads
  them), or denied (sync, claiming or closing prompts, duplicates). A test
  fails when the server registers a tool the map does not name. Prompts the
  chat queues are always DRAFT: a READY prompt is work a coding agent would
  run on the chat's word.
- **Writes wait for the person** by default (`chatWrites: ask`). A pending
  call is not a column: it is an assistant message whose calls no tool row
  answers yet, so the pause survives a reload and a second tab. One turn runs
  at a time per conversation, which is also what makes an approval single-use.
  Call ids are made unique across the conversation before they are stored: a
  provider that sends none would otherwise give every round's first call the
  same id, and an approval on an old card would run the new call.
- **Conversations are local rows** (`chat_conversations`, `chat_messages`),
  never synced: nothing under `lib/hartask/sync` lists them. What the chat
  changed on the board did sync, through the same tools and events as anyone
  else's change, signed `chat`.
- **The key** is a secret like the sync token, scrubbed from every error
  message, forgotten when the provider or URL changes without a new one, and a
  provider's own variable is only sent to that provider's host. The route
  applies the same gate as the rest of the app (see Security, below) and on top
  of it refuses any body not declared as JSON, including one with no type.
- **New MCP read tools** came with it, because exploring the project needed
  them and every MCP client benefits: `hartask_list_prompts` (every status, not
  only the queue), `hartask_list_handoffs`, and `category`, `include_archived`
  and `compact` on `hartask_list_tasks`. The briefing now carries the shared
  context index that `hartask_get_context_doc` had always said it did.

Known gaps of the chat:

- **Not verified against a real provider in the change that added it.** It
  ran end to end — browser, route, stream, approvals, tools, database — against
  a local mock that speaks the protocol, and every quirk above has a test, but
  no request went to a hosted model. The first real conversation with each
  provider is the remaining check.
- **`PATCH /api/settings` used to answer with the raw config**, sync token
  included, while `GET` redacted it. Found while adding the chat's key, and
  fixed for both secrets.
- **Reasoning is never sent back.** Fine for every preset as configured, but a
  model on OpenRouter that reasons by default and is not DeepSeek may refuse a
  turn after a tool call without its `reasoning_details`. Choose another model,
  or add the passthrough.
- **Some writes are not attributed.** `hartask_add_note` records no author,
  `hartask_write_project_context` records no event and `hartask_create_prompt`
  neither, so a change the chat made through them looks like anyone's.
- **Agent roles are out of reach.** `hartask_get_context_doc` reads documents,
  not the roles on `/agents`.
- **A local model that writes a tool call as text** (LM Studio without native
  tool support) is shown as text; nothing detects it.

## Known gaps in the current layer

- The scanner only looks at project scope. User-level skills and agents, under
  the home directory, are not read: that is outside the project, and reading it
  should be something the user turns on rather than a default.
- There is no filesystem watcher, so the harness is what the last scan found.

- The repository layer and the MCP tools are covered by `npm test`, and the
  chat's two routes are; the other API routes and the UI are not. Those were
  verified by hand against a running server, which is weaker.
- Notes are not events. Adding a note does not record a `task_events` row, so
  the timeline shows what happened to a task, not what was written about it.
  The detail view lists both, side by side.
- `tasks`, `prompts` and `project_handoff` have no `project_id`: Hartask is
  single-project by design, so the `projects` table holds exactly one row. If
  multi-project is ever wanted, that is a schema migration, not a config change.
- `listTaskTree()` promotes a task to root level when its parent is filtered out
  of the result set, so a filtered view never hides tasks silently.
- Status transitions are unconstrained, and TASK-031 decided to leave them that
  way rather than leaving the question open. The board's own history settled it:
  of 116 recorded transitions 88 skipped a state and none ran backwards, so
  enforcing the chain would reject most ordinary use while preventing something
  that has never happened. The reasoning is in the shared context `decisions`,
  and a test over all 42 ordered pairs keeps a state machine from arriving
  quietly.
- An agent can only reach Hartask while the dev server is running. A `hartask`
  CLI would remove that dependency for much less work than MCP, and does not
  break the "never touch the database directly" rule, because the CLI is
  Hartask.

## Security

Hartask has no accounts, by design: whoever reaches the port is the person at
the keyboard. Three things made that deal weaker than it sounds, and the chat
review found all three, because the chat is the first feature that spends
someone's money and sends the board to a third party.

- **It listens on this machine only.** Next listens on every interface unless
  told otherwise, so anyone on the same network could read and change the
  board — and, with the chat, spend its key. `scripts/serve.mjs` now passes
  `-H` with `host` from the config (`HARTASK_HOST`), `127.0.0.1` by default.
  `0.0.0.0` opens it to the network for whoever chooses that; it is read-only on
  `/settings`, because the page the network would reach is not where to decide
  it. The launcher's resolution lives in `scripts/listen.mjs` and is tested.
- **One gate in front of every request** (`middleware.ts`, rules in
  `lib/hartask/guard.ts`, Node runtime so it can read the config):
  - Every request, reads included, must name this machine in `Host`:
    localhost, `*.localhost`, a bare IP address, or a name in `allowedHosts`
    (`HARTASK_ALLOWED_HOSTS`). That is what stops DNS rebinding, where a page
    on another domain points that domain at 127.0.0.1 and becomes same-origin
    with itself — Origin checks pass it, and it could read the whole board. A
    bare IP is safe to allow because a rebinding needs a domain.
  - A write from a browser must come from Hartask's own pages: a
    `Sec-Fetch-Site` of another site, or an `Origin` that is not this host
    (`null` included), is refused. Before, every POST route, `/mcp` included,
    parsed a `text/plain` body as JSON, so any page the person visited could
    write the board — queue a READY prompt for a coding agent, for one.
  - A write to `/api/*` or `/mcp` that carries a body must declare it as JSON,
    and one that declares another type is refused even without a body. A write
    with neither passes: `curl -X POST /api/harness`. A browser can send a body
    with no type at all (an untyped Blob), so against another site the rule
    above is what holds and this one is a second layer. Encoded paths
    (`/%61pi/...`) are judged as the path they route to.
  - Behind a proxy that rewrites `Host` to its upstream (nginx's default), the
    Origin is also compared with `X-Forwarded-Host`, as Next does for its own
    server actions — as long as that name is one Hartask answers to.
  - A sync peer's `POST /api/sync` with an `Authorization` header skips the
    host rule: it arrives under the serving instance's public name and the
    route checks the secret itself. A browser cannot add that header to a
    cross-site request without a preflight, which this server never answers.
  - Programs that are not browsers send none of these headers and pass as
    before. They could forge them all; what keeps them out is the loopback
    default.
- **A Content-Security-Policy** (`next.config.mjs`): images and requests only
  to the app itself, no framing, forms only to itself. Text on the board — a
  task, a document, a chat answer — can no longer make the browser send the
  board elsewhere; Mermaid fetches an image node's URL while drawing whatever
  its security level, which was the concrete way (seen blocked in a browser).
  Scripts and styles stay `'unsafe-inline'` because Next writes inline scripts;
  development adds `'unsafe-eval'` and the HMR socket.
- **The launcher reads the `.env` files.** `scripts/serve.mjs` loads `.env.local`
  and the rest the way Next does before deciding the address, so `HARTASK_HOST`
  there means what `/settings` says it means; the child still gets the
  untouched environment and loads them itself.

Known gaps:

- A program on the same network can forge every header, so the gate is not
  access control for an instance that listens on `0.0.0.0`. An instance
  reachable from the internet still needs authentication in front of it
  (`docs/SYNC.md`).
- `allowedHosts` and `host` are read at boot. The middleware keeps its own copy
  of the config, which saving `/settings` does not refresh.
- `script-src` keeps `'unsafe-inline'`, so the CSP does not stop an inline
  script injected into a page. A per-request nonce would close it: the
  middleware already runs on every page and the pages are dynamic, so what
  remains is moving the policy from `next.config.mjs` into the middleware and
  putting the nonce on each request's header.

## Sync

Bidirectional sync. Two shapes, chosen by the configured URL: a passive
libSQL/Turso database, or another Hartask instance over HTTP. The merge engine
always runs locally against local SQLite, so the passive store needs no logic
of its own — read its rows, merge here, write the result back. Full setup in
`docs/SYNC.md`.

- Identity is `uuid` + `origin` + a Lamport counter per row. Ordering does not
  use wall clocks, which would let a machine with a fast clock win every
  conflict.
- Only tasks can conflict. Notes, events and handoffs are append-only, and
  nothing is ever deleted, so there are no tombstones.
- Conflicts are last-write-wins per row, not per field. Two origins editing
  different fields of one task keep one version; the other is recorded as a
  `SYNC_CONFLICT` event so nothing is lost silently.
- `public_id` is a label, not a global id. After pairing each origin mints in
  its own prefixed range. Tasks created before two origins ever met can carry
  different labels on each side, because renaming an existing task would break
  every reference to it. The uuid always agrees, and `getTaskByRef` takes
  either.
- Exporting marks rows as agreed before the peer has accepted them. If A's
  version beats B's and B receives it later, B applies it without flagging a
  conflict. Detecting that needs version vectors rather than one clock per row.
  Convergence is unaffected.
- A second machine must be told the project uuid it is joining
  (`HARTASK_SYNC_PROJECT_ID`); every database mints its own, so without it the
  machine syncs an empty scope of its own. Pointing it at another project from a
  database that already has tasks is refused, since that is how two boards get
  merged into one and no later sync can separate them.
- Claiming is atomic within an instance and only advisory across synced
  machines; a double claim is recorded as `SYNC_DOUBLE_CLAIM`.
- The atomic claim is tested single-process. Two processes racing for the same
  prompt is not covered by an automated test — the same gap as the API routes.
- `harness_components` and `harness_scans` stay local on purpose: they describe
  files on one machine's disk.
- Every exchange sends the full changeset. Resending is idempotent, so this is
  correct but not minimal; a per-peer cursor would trade that for state that
  has to stay right across failed exchanges.
