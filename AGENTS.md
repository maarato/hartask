# Hartask — agent instructions

Hartask is a local, project-scoped continuity and task control plane for humans
and coding agents. Read `README.md` for the methodology and
`docs/NEXT-STEPS.md` for the implementation order.

This repository is Hartask itself, so Hartask runs from the repository root
rather than from a `./hartask/` subfolder. `AGENTS.bootstrap.example.md` is the
file a *consuming* project copies into its own instructions; it is not the file
you follow here.

## Use Hartask while working on Hartask

The board for this project lives in Hartask. Start the server with
`npm run start` (or `npm run dev`) and use the HTTP API:

```
GET   /api/context               cold-start briefing: read this first
GET   /api/tasks                 list and hierarchy
PATCH /api/tasks/TASK-001        { status, next_action, blocked_reason, note, agent_id }
POST  /api/handoff               checkpoint before ending meaningful work
```

Move a task to `IN_PROGRESS` before starting it and to `DONE` when it is
finished; status changes record events on their own. Write a handoff checkpoint
after meaningful progress, an important decision, a discovered blocker or a
completed task.

### Where each thing goes

Something filed in the wrong place is worse than something not written down: a
checkpoint saved as a document claims to be current forever, and a durable
decision saved as a checkpoint is buried under the next one within a day.

First, git or a row: **if it has to travel with a clone of the repo it goes in
git** — `README.md`, this file, `docs/` — **and if it describes the ongoing work
of this project it goes in a row.** A convention about how the code is written
is never a shared context; a fresh clone takes this file with it and takes none
of the rows.

Then, among the four:

| | Holds | Shape |
| --- | --- | --- |
| Project Context | What the project **is** | One document, budgeted at a minute to read |
| Shared context | How a **part** works and why | Named documents, corrected in place |
| Handoff | Where you **left off** | A checkpoint, point in time |
| Task note | What you found doing **this task** | Attached to that task |

When it is not obvious: would it be stale in a week? Then it is a handoff or a
note. Before creating a document, read the index that every `GET /api/context`
already carries — correcting one in place is almost always right, and a second
document on the same subject means neither can be trusted.

`docs/WHERE-IT-GOES.md` has the reasoning and the rest of the tests.

Never read or write `data/hartask.sqlite` directly from application code or as
an agent — that is the rule Hartask asks of its own users. Development scripts
under `scripts/` are Hartask, so they may open the database.

If the database is empty, `node scripts/dev/load-roadmap.mjs` reloads this
project's backlog through the API. `npm run db:seed` is the generic product
seed and is not this project's board.

## Configuration

Settings resolve as environment variable, then `hartask.config.json`, then the
defaults in `lib/hartask/config.ts`. `HARTASK_DATABASE` points the instance at
another database — which is how the tests get an isolated one —
`HARTASK_PORT` moves the server, which is how a second project on the same
machine gets a board of its own — `npm run dev` resolves it through
`scripts/serve.mjs` before Next binds the port, so it is a setting and not a
constant in `package.json`. `HARTASK_PROJECT_NAME` renames the project, and
`HARTASK_ARCHIVE_REMINDER_THRESHOLD` sets how many archivable root tasks the
board tolerates before it suggests archiving, and `HARTASK_CONFIG` points at a
different config file — which is how the tests avoid writing the project's own.

`HARTASK_SYNC_URL`, `HARTASK_SYNC_TOKEN` and `HARTASK_SYNC_PROJECT_ID`
configure sync — against a libSQL/Turso store when the URL is `libsql:`/`file:`,
or against another Hartask instance when it is `https:`. See `docs/SYNC.md`. Sync is closed unless the secret is set, and the token is
never returned by the API or rendered in the UI — when adding a setting, decide
whether it is a secret before it reaches a page.

`HARTASK_HOST` (or `host` in the file) is the address the server listens on,
`127.0.0.1` by default; `scripts/serve.mjs` resolves it with the port, before
Next binds either. `0.0.0.0` opens the board to the network, where anyone can
read and change it. `HARTASK_ALLOWED_HOSTS` (or `allowedHosts`) lists names,
besides localhost and bare IP addresses, that Hartask answers to. Both are read
at boot and shown read-only on `/settings`.

Micho Store's board is used from a phone in the workshop, by the PC's IP address
on the home Wi-Fi, so that installation needs `"host": "::"` in its
`hartask.config.json`. The file is not in git: without that line the phone stops
reaching the board, and nothing on the PC looks wrong. `::` listens on IPv4 and
IPv6; `0.0.0.0` is IPv4 only, and on Windows it makes every call a Python script
sends to `localhost` wait about 2 s for the IPv6 one to fail.

`HARTASK_AUTO_ARCHIVE` turns on archiving past the threshold without being
asked. It runs after a mutation, never during a render — a page render must not
change state — and restoring a task deliberately does not re-trigger it.

The chat tab is configured by `chatProvider`, `chatBaseUrl`, `chatModel`,
`chatApiKey` and `chatWrites` (`HARTASK_CHAT_PROVIDER`, `HARTASK_CHAT_BASE_URL`,
`HARTASK_CHAT_MODEL`, `HARTASK_CHAT_API_KEY`, `HARTASK_CHAT_WRITES`). It is off
until a provider is chosen. The key is a secret exactly like the sync token, and
two rules follow it around: a stored key is forgotten when the provider or the
URL changes without a new one, and a provider's own variable (`GROQ_API_KEY`
and the rest in `lib/hartask/chat/presets.ts`) is only ever sent to that
provider's own host. `PATCH /api/settings` refuses every `chat*` key: where the
board goes and what the chat may change is a person's call on `/settings`.
The chat's tools are classified one by one in
`CHAT_TOOL_POLICY` (`lib/hartask/chat/tools.ts`), and a test fails when the MCP
server registers a tool that map does not name — so adding an MCP tool means
deciding whether the chat may read it, write it, write it only with approval,
or not touch it.

`/settings` writes the config file. Only settings that take effect immediately
are editable there; anything read at boot stays read-only. When adding a
setting, decide which of the two it is, and remember that an environment
variable still wins over the file.

## Verifying a change

```bash
npm run typecheck && npm test && npm run build
```

All three must pass. **Stop the dev server first**: `next build` writes over
the same `.next` directory `next dev` is serving from, and the running server
then fails with `Cannot find module './chunks/vendor-chunks/next.js'`. The fix
is to delete `.next` and restart, but not doing it is cheaper. Tests live in `tests/` and run on vitest; each test file
gets its own temporary database through `HARTASK_DATABASE`, set in
`tests/setup.ts`, so they never touch the project's board. They cover the
repository layer: id generation, event recording, ordering, the tree, and the
archiving rules — plus the MCP tools, and the chat end to end against a
scripted provider, including its two HTTP routes. Behaviour asserted in a
commit message belongs in a test.

## Conventions this codebase already follows

- **Repositories own SQL.** Route handlers and pages call
  `lib/hartask/repositories/*`; they never write queries inline.
- **Server-rendered by default.** Pages are server components and mutations go
  through server actions; disclosure uses native `<details>`/`<summary>`,
  including the task cards, which are collapsed by default. There are three
  `'use client'` components, and each says in the file why the server could not
  answer: `components/nav.tsx`, because a layout does not receive the pathname
  and the tab bar has to know which tab is active; `components/mermaid.tsx`,
  because Mermaid draws in the browser; and `components/chat.tsx`, because a
  chat turn streams for many seconds and a server render answers once, at the
  end. That last one is also why the chat mutates through a route handler
  (`/api/chat`, NDJSON) rather than a server action, which cannot stream. The
  test of whether a client component earned its place is that the server
  genuinely cannot answer; reach for one only then, and say why in the file.
  Those three are Hartask's own. On this branch Micho Store adds the ones its
  pages need from the browser: `components/visor-3d.tsx`, because a 3D model is
  drawn by WebGL (it loads three.js only when opened), and small ones for
  photos, carousels, filters and copying a path.
- **`middleware.ts` gates every request**, with the rules in
  `lib/hartask/guard.ts`: the Host must name this machine, a browser's write
  must come from Hartask's own pages, and a body sent to the API must be JSON.
  A new route gets this for free; one that has to answer another host (only
  the sync peer does) or take a file (only the supply photo does, listed in
  `UPLOADS`) is an exception written there, with its reason. Send
  `Content-Type: application/json` when calling the API.
- **Any page or route that reads the database sets `export const dynamic =
  'force-dynamic'`**, otherwise Next tries to prerender it at build time.
- **`better-sqlite3` is a native addon** and is listed in
  `serverExternalPackages` in `next.config.mjs`. It cannot be bundled.
- **Validate at the API boundary** with the guards in `lib/hartask/types.ts`,
  and return 400/404 rather than letting a bad value reach SQLite.
- **Events are meaningful, not exhaustive.** A status transition is an event; a
  rename is not. Do not log every write.
- **Statuses live in one place**: `TASK_STATUSES` in `lib/hartask/types.ts`,
  matching the CHECK constraint in `lib/db/schema.sql`. Change both together.
- **A new column goes in two places**: `lib/db/schema.sql` for fresh databases
  and `ADDED_COLUMNS` in `lib/db/client.ts` for existing ones. Skipping the
  second leaves every current database silently without the column.

## Keep the documentation honest

`README.md` separates what works end to end from what is schema only, and
`docs/NEXT-STEPS.md` tracks the order and the known gaps. When you implement
something, move it between those sections in the same change. Claiming an
unimplemented capability is worse than an empty section, because both a human
and an agent will act on it.
