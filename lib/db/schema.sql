PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

-- Every origin that participates in sync. The one that created the database
-- keeps an empty public_id prefix, so existing task ids never change.
CREATE TABLE IF NOT EXISTS sync_origins (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  public_id_prefix TEXT NOT NULL DEFAULT '',
  is_local INTEGER NOT NULL DEFAULT 0,
  -- Lamport counter, not a wall clock: two machines with skewed clocks must
  -- still agree on which write happened later.
  lamport INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL,
  summary TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- Row ids are per-database; uuid is what identifies a task across origins.
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  -- The clock value this row last agreed on with a peer. A row whose lamport
  -- has moved past it was edited locally since the last sync, which is what
  -- separates a real conflict from simply receiving the peer's newer version.
  synced_lamport INTEGER NOT NULL DEFAULT 0,
  public_id TEXT UNIQUE NOT NULL,
  parent_id INTEGER REFERENCES tasks(id),
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'BACKLOG' CHECK(status IN ('BACKLOG','READY','IN_PROGRESS','BLOCKED','REVIEW','DONE','CANCELLED')),
  priority INTEGER NOT NULL DEFAULT 0,
  next_action TEXT,
  blocked_reason TEXT,
  -- Optional label grouping tasks by the part of the product they touch.
  -- Nullable on purpose: a task without one is normal, not incomplete.
  category TEXT,
  -- Orthogonal to status: archiving hides a task from the board without
  -- losing whether it was finished or abandoned.
  archived_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS task_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  author_type TEXT NOT NULL DEFAULT 'agent',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  summary TEXT,
  payload_json TEXT,
  agent_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS prompts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  synced_lamport INTEGER NOT NULL DEFAULT 0,
  task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  title TEXT,
  prompt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK(status IN ('DRAFT','READY','CLAIMED','RUNNING','DONE','FAILED','CANCELLED')),
  priority INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  claimed_by TEXT,
  claimed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS prompt_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  synced_lamport INTEGER NOT NULL DEFAULT 0,
  prompt_id INTEGER NOT NULL REFERENCES prompts(id) ON DELETE CASCADE,
  agent_id TEXT,
  status TEXT NOT NULL DEFAULT 'RUNNING',
  summary TEXT,
  error TEXT,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS project_handoff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  current_task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
  what_was_done TEXT,
  current_state TEXT,
  next_step TEXT,
  known_problems TEXT,
  important_files_json TEXT,
  important_decisions TEXT,
  source TEXT NOT NULL DEFAULT 'agent-generated',
  agent_run_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS harness_components (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT,
  runtime TEXT,
  scope TEXT,
  metadata_json TEXT,
  content_hash TEXT,
  last_scan_at TEXT
);

CREATE TABLE IF NOT EXISTS harness_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT,
  summary_json TEXT
);

-- Shared contexts: documents an agent writes for the next agent, and for the
-- one on another machine. Rows rather than files on disk, so they sync, carry
-- an event trail, and are addressable in a store that holds several projects.
--
-- The boundary that keeps this from duplicating the repo's own docs: anything
-- that must travel with a clone belongs in git; this table is for what
-- describes the ongoing work of one project.
CREATE TABLE IF NOT EXISTS shared_contexts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT,
  origin TEXT,
  lamport INTEGER NOT NULL DEFAULT 0,
  synced_lamport INTEGER NOT NULL DEFAULT 0,
  -- Addressed by slug, not by row id: the same document on two machines has
  -- two row ids and one slug, and the slug is what an agent asks for.
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  -- One line, carried in listings so a reader can tell whether to open it
  -- without paying for the body.
  purpose TEXT,
  body TEXT,
  -- What this row is for. A document explains a part of the project; an agent
  -- describes a role someone works in. They share every column, which is the
  -- reason they share a table: if telling them apart ever needs more than this,
  -- they were two things after all.
  kind TEXT NOT NULL DEFAULT 'doc' CHECK(kind IN ('doc','agent')),
  -- Same vocabulary as tasks, normalised through the same function.
  category TEXT,
  -- The task this was last known to be true as of, as a public id. A plain
  -- string and not a link: it is a marker on prose rather than a foreign key,
  -- and a document whose reference cannot be resolved should still be
  -- readable rather than fail to load.
  valid_as_of TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- The chat tab: someone talking to a model about this board. Local only, on
-- purpose. A conversation is one person exploring, not project state, and
-- nothing under lib/hartask/sync lists these tables — so they carry no uuid,
-- origin or lamport, and they never leave this machine. What the chat changed
-- on the board did: those writes went through the same tools as any agent's,
-- and their events are what syncs.
CREATE TABLE IF NOT EXISTS chat_conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- One row per message in the provider's own shape, so a conversation can be
-- sent back to the model exactly as it happened. A tool call waiting for the
-- user's approval is not a column: it is an assistant row whose calls have no
-- tool row answering them yet.
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('user','assistant','tool')),
  content TEXT,
  -- Assistant rows: what the model reasoned, kept for the record. It is never
  -- sent back: the presets that would need it have reasoning turned off.
  reasoning TEXT,
  -- Assistant rows: the calls as [{ id, name, arguments }].
  tool_calls_json TEXT,
  -- Tool rows: the call this answers, and how it ended.
  tool_call_id TEXT,
  tool_name TEXT,
  tool_status TEXT CHECK(tool_status IS NULL OR tool_status IN ('ok','error','declined')),
  -- Assistant rows: which model answered, since the setting can change mid-conversation.
  model TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation ON chat_messages(conversation_id, id);
