/**
 * Schema migrations, oldest first. The database's `PRAGMA user_version` records how many have run, so
 * only append to this list — never edit or reorder an entry that has shipped.
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE backup_runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at  TEXT NOT NULL,
    finished_at TEXT,
    status      TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
    object_key  TEXT,
    bytes       INTEGER,
    error       TEXT
  );
  `,
  `
  -- One stretch of time with the same front window. kind: active (working in an app), idle (away from
  -- the keyboard), untracked (an ignored app such as Edge was in front; nothing else is stored).
  CREATE TABLE activity_segments (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    ended_at   TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('active', 'idle', 'untracked')),
    app        TEXT,
    bundle_id  TEXT,
    title      TEXT,
    url        TEXT,
    domain     TEXT,
    project    TEXT
  );
  CREATE INDEX activity_segments_started_at ON activity_segments (started_at);
  CREATE INDEX activity_segments_ended_at ON activity_segments (ended_at);

  -- One row per display per minute screenshot, plus one row per minute skipped because the CPU was busy.
  CREATE TABLE screenshots (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    taken_at    TEXT NOT NULL,
    status      TEXT NOT NULL CHECK (status IN ('taken', 'skipped-busy')),
    display_id  TEXT,
    path        TEXT,
    thumb_path  TEXT,
    bytes       INTEGER,
    cpu_percent REAL,
    segment_id  INTEGER REFERENCES activity_segments (id) ON DELETE SET NULL
  );
  CREATE INDEX screenshots_taken_at ON screenshots (taken_at);
  `,
  `
  -- Meetings on the main Google calendar, refreshed every few minutes for the hours ahead. One row per
  -- occurrence: Google gives each occurrence of a repeating meeting its own id.
  CREATE TABLE calendar_events (
    event_id   TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    starts_at  TEXT NOT NULL,
    ends_at    TEXT NOT NULL,
    -- Your answer to the invitation: accepted, tentative, needsAction or declined.
    response   TEXT NOT NULL,
    -- meet, zoom or teams; null when the event has no meeting link.
    provider   TEXT,
    join_url   TEXT,
    synced_at  TEXT NOT NULL
  );
  CREATE INDEX calendar_events_starts_at ON calendar_events (starts_at);

  -- What happened at a meeting's join time. Keyed by the start too, so a moved meeting is decided afresh.
  CREATE TABLE meeting_joins (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id   TEXT NOT NULL,
    starts_at  TEXT NOT NULL,
    status     TEXT NOT NULL CHECK (status IN ('joined', 'skipped', 'failed')),
    decided_at TEXT NOT NULL,
    error      TEXT
  );
  CREATE UNIQUE INDEX meeting_joins_event ON meeting_joins (event_id, starts_at);
  `,
  `
  -- The link each decision was about, so a meeting that moves (or gets a new id) after you joined it
  -- isn't opened a second time.
  ALTER TABLE meeting_joins ADD COLUMN join_url TEXT;
  CREATE INDEX meeting_joins_url ON meeting_joins (join_url, decided_at);
  `,
  `
  -- Who else was invited (JSON list of {email, name}) and the repeating meeting each occurrence belongs to.
  ALTER TABLE calendar_events ADD COLUMN attendees TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE calendar_events ADD COLUMN series_id TEXT;
  UPDATE calendar_events SET series_id = event_id;

  -- Each meeting's type, kept per repeating series so every occurrence shares it. Kept apart from
  -- calendar_events, which each sync rewrites. source 'you' is a correction Haiku never overwrites.
  CREATE TABLE meeting_types (
    series_id  TEXT PRIMARY KEY,
    type       TEXT NOT NULL,
    source     TEXT NOT NULL CHECK (source IN ('haiku', 'you')),
    decided_at TEXT NOT NULL
  );
  `,
  `
  -- 1 when some app was using the microphone for the whole stretch (a call), so a meeting held in any app
  -- counts as attended. Stretches recorded before this read as 0.
  ALTER TABLE activity_segments ADD COLUMN on_call INTEGER NOT NULL DEFAULT 0;
  `,
  `
  -- Stretches you marked on the timeline yourself ("On the phone", "Driving"), for time spent away from the
  -- Mac. They fill only the Away parts of the stretch. event_id: the calendar meeting it was, if any.
  CREATE TABLE manual_entries (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    ended_at   TEXT NOT NULL,
    category   TEXT NOT NULL,
    event_id   TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX manual_entries_started_at ON manual_entries (started_at);
  `,
  `
  -- Calls recorded while some app used the microphone. folder holds me.m4a / them.m4a (kept 30 days, then
  -- deleted and audio_deleted_at set) and chunks/ waiting for whisper. ended_at is null while recording.
  CREATE TABLE recordings (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at       TEXT NOT NULL,
    ended_at         TEXT,
    folder           TEXT NOT NULL,
    mic              INTEGER NOT NULL DEFAULT 1,
    error            TEXT,
    audio_deleted_at TEXT
  );
  CREATE INDEX recordings_started_at ON recordings (started_at);

  -- What whisper heard, one line per spoken stretch. side: 'me' (your microphone) or 'them' (the Mac's sound).
  CREATE TABLE transcript_lines (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    recording_id INTEGER NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
    side         TEXT NOT NULL CHECK (side IN ('me', 'them')),
    started_at   TEXT NOT NULL,
    ended_at     TEXT NOT NULL,
    text         TEXT NOT NULL
  );
  CREATE INDEX transcript_lines_recording ON transcript_lines (recording_id, started_at);
  `,
  `
  -- The call's one audio file once both sides are mixed and it's named after the meeting
  -- ("2026-11-09 Yash & Ryan 1-1.m4a" in the recordings folder). Null until then; folder holds the working files.
  ALTER TABLE recordings ADD COLUMN audio_path TEXT;
  `,
  `
  -- Questions you asked Sonnet about your calls, and its answers. scope: 'call', 'day' or 'all'. sources is a
  -- JSON list of the calls sent ({recordingId, start, title}); note says how they were picked, when it matters.
  -- answer is null and error set when asking failed.
  CREATE TABLE recording_questions (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    asked_at  TEXT NOT NULL,
    question  TEXT NOT NULL,
    scope     TEXT NOT NULL CHECK (scope IN ('call', 'day', 'all')),
    sources   TEXT NOT NULL,
    note      TEXT,
    answer    TEXT,
    error     TEXT
  );
  CREATE INDEX recording_questions_asked_at ON recording_questions (asked_at);
  `,
  `
  -- The action items Haiku found in a call while you watched it on the Recordings tab. items is a JSON list
  -- of { text, saidAt }; covered_until is the end of the last transcript line it had read.
  CREATE TABLE recording_action_items (
    recording_id  INTEGER PRIMARY KEY REFERENCES recordings (id) ON DELETE CASCADE,
    items         TEXT NOT NULL,
    covered_until TEXT NOT NULL,
    checked_at    TEXT NOT NULL
  );
  `,
  `
  -- How many transcript lines Haiku had read. Your side and theirs are transcribed separately, so a line can
  -- arrive with an earlier time than covered_until; the count notices it.
  ALTER TABLE recording_action_items ADD COLUMN covered_lines INTEGER NOT NULL DEFAULT 0;
  `,
  `
  -- Your TODO list. markdown is the item as written; position orders the list (smallest first); done_at is set
  -- when it's ticked. An item added from a call's action items keeps the call (source_*) to link back to it.
  -- sent is a JSON list of where the item was sent ({ action, label, url, at }), e.g. a Jira ticket.
  CREATE TABLE todos (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    markdown            TEXT NOT NULL,
    position            REAL NOT NULL,
    created_at          TEXT NOT NULL,
    done_at             TEXT,
    source_recording_id INTEGER REFERENCES recordings (id) ON DELETE SET NULL,
    source_title        TEXT,
    source_said_at      TEXT,
    sent                TEXT NOT NULL DEFAULT '[]'
  );
  `,
  `
  -- People you've named, with what their voice sounds like: embedding is the sum of the unit-length float32
  -- voiceprints (TitaNet-small, 192 numbers) of every line you named them in; weight is how many lines that is.
  CREATE TABLE voices (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    embedding  BLOB NOT NULL,
    weight     REAL NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  -- The voices heard on the other side of one call, "Speaker 1", "Speaker 2"… in the order they first spoke.
  -- embedding sums the call's lines in that voice (weight = how many). voice_id is who it is: set by you
  -- (confirmed = 1) or matched to a named voice (voice_score = how close; shown as the name when sure, else
  -- as "Dana?").
  CREATE TABLE call_speakers (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    recording_id INTEGER NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
    number       INTEGER NOT NULL,
    embedding    BLOB NOT NULL,
    weight       REAL NOT NULL,
    voice_id     INTEGER REFERENCES voices (id) ON DELETE SET NULL,
    voice_score  REAL,
    confirmed    INTEGER NOT NULL DEFAULT 0,
    UNIQUE (recording_id, number)
  );

  ALTER TABLE transcript_lines ADD COLUMN speaker_id INTEGER REFERENCES call_speakers (id) ON DELETE SET NULL;

  -- Where splitting a call's voices stands: null = not yet, 'live' = as it's transcribed, 'done', 'redo' (split
  -- again from the audio file after a problem mid-call) or 'failed'.
  ALTER TABLE recordings ADD COLUMN speakers_state TEXT;
  `,
  `
  -- What a speaker added to a person's voice when you named them (the speaker keeps growing afterwards), so
  -- renaming them takes back exactly that. Null when nothing was added (named nobody, or a name restored after
  -- splitting a call again).
  ALTER TABLE call_speakers ADD COLUMN named_embedding BLOB;
  ALTER TABLE call_speakers ADD COLUMN named_weight REAL;
  `,
  `
  -- Which part of the TODO list an item sits in: 'work' or 'personal'. Items made before sections existed are work.
  ALTER TABLE todos ADD COLUMN section TEXT NOT NULL DEFAULT 'work';
  `,
  `
  -- When your own voice was learned from a call's microphone lines (added to the "You" voice), so a call is only
  -- counted once; null while it hasn't been.
  ALTER TABLE recordings ADD COLUMN your_voice_learned_at TEXT;
  `,
  `
  -- A microphone line you said wasn't you (someone else's voice out of the Mac's speakers): hidden, and never
  -- part of your voice.
  ALTER TABLE transcript_lines ADD COLUMN not_you INTEGER NOT NULL DEFAULT 0;

  -- What a call added to the "You" voice, so marking one of its lines takes exactly that back out.
  ALTER TABLE recordings ADD COLUMN your_voice_embedding BLOB;
  ALTER TABLE recordings ADD COLUMN your_voice_weight REAL;

  -- Calls learned before this kept no share, so learn every call again from a fresh "You" voice. One you named
  -- yourself ("That's me") keeps its name and speakers, but starts empty too: what it held can't be told apart
  -- by call, and your microphone teaches it far more. Those speakers' shares are dropped with it, so un-naming
  -- one later takes nothing out of a voice that no longer holds it.
  UPDATE call_speakers SET voice_id = NULL, voice_score = NULL
   WHERE confirmed = 0 AND voice_id IN (
     SELECT id FROM voices WHERE name = 'You'
        AND id NOT IN (SELECT voice_id FROM call_speakers WHERE confirmed = 1 AND voice_id IS NOT NULL));
  DELETE FROM voices WHERE name = 'You'
     AND id NOT IN (SELECT voice_id FROM call_speakers WHERE confirmed = 1 AND voice_id IS NOT NULL);
  UPDATE voices SET embedding = zeroblob(length(embedding)), weight = 0 WHERE name = 'You';
  UPDATE call_speakers SET named_embedding = NULL, named_weight = NULL
   WHERE voice_id IN (SELECT id FROM voices WHERE name = 'You');
  UPDATE recordings SET your_voice_learned_at = NULL;
  `,
  `
  -- The TODOs Sonnet found while answering a question, as JSON: [{text, recordingId, saidAt}].
  ALTER TABLE recording_questions ADD COLUMN todos TEXT NOT NULL DEFAULT '[]';
  `,
  `
  -- Suggested TODOs you dismissed on the Recordings tab (a call's action items, or ones found answering a
  -- question): hidden from then on. Known by call, the moment said (epoch ms) and the words.
  CREATE TABLE recording_dismissed_suggestions (
    recording_id INTEGER NOT NULL REFERENCES recordings (id) ON DELETE CASCADE,
    said_at      INTEGER NOT NULL,
    text         TEXT NOT NULL,
    dismissed_at TEXT NOT NULL,
    PRIMARY KEY (recording_id, said_at, text)
  );
  `,
  `
  -- A microphone line from a chunk whose echo was taken out (echoGate.ts: the other people's voices, heard through
  -- the Mac's speakers, silenced before it was read). Such a line is you, even when the same words come back on
  -- the other side (then that copy is your voice carried back, and is the one hidden).
  ALTER TABLE transcript_lines ADD COLUMN echo_free INTEGER NOT NULL DEFAULT 0;

  -- The "You" voice was learned from microphone lines that were often the other people coming out of the speakers
  -- (the 2026-11-17 Merck call), so it matched them as you. Start it again, empty, the same way as before; it is
  -- learned from now on only from calls with the echo taken out.
  UPDATE call_speakers SET voice_id = NULL, voice_score = NULL
   WHERE confirmed = 0 AND voice_id IN (
     SELECT id FROM voices WHERE name = 'You'
        AND id NOT IN (SELECT voice_id FROM call_speakers WHERE confirmed = 1 AND voice_id IS NOT NULL));
  DELETE FROM voices WHERE name = 'You'
     AND id NOT IN (SELECT voice_id FROM call_speakers WHERE confirmed = 1 AND voice_id IS NOT NULL);
  UPDATE voices SET embedding = zeroblob(length(embedding)), weight = 0 WHERE name = 'You';
  UPDATE call_speakers SET named_embedding = NULL, named_weight = NULL
   WHERE voice_id IN (SELECT id FROM voices WHERE name = 'You');
  UPDATE recordings SET your_voice_learned_at = NULL, your_voice_embedding = NULL, your_voice_weight = NULL;
  `,
  `
  -- "Remind me later" on a TODO: when (ISO time) it comes back. While set, the item is hidden from the list; when
  -- it's due, a Mac notification shows and the item returns to the top of its section with this cleared.
  ALTER TABLE todos ADD COLUMN remind_at TEXT;
  `,
  `
  -- RyanBot, the assistant tab. A conversation holds messages in the Messages API's own shape (content is its
  -- JSON blocks, tool calls and results included), so a conversation can carry on exactly where it left off.
  -- steps lists what a reply did (with how to undo a TODO change); an approval is something other people would
  -- see (a Chat message, a ticket move), done only when you press Approve.
  CREATE TABLE assistant_conversations (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    task_id INTEGER
  );
  CREATE TABLE assistant_messages (
    id INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    at TEXT NOT NULL,
    steps TEXT NOT NULL DEFAULT '[]',
    error TEXT,
    scheduled INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX assistant_messages_by_conversation ON assistant_messages (conversation_id, id);
  CREATE TABLE assistant_approvals (
    id INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
    message_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    text TEXT,
    payload TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'waiting',
    result TEXT,
    url TEXT,
    reported INTEGER NOT NULL DEFAULT 0
  );
  -- A recurring task (like Muse's Upcoming): schedule is JSON {kind, time, weekday, date}; its answers go into
  -- one conversation.
  CREATE TABLE assistant_tasks (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    schedule TEXT NOT NULL,
    next_run_at TEXT,
    last_run_at TEXT,
    conversation_id INTEGER,
    paused INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  `,
  `
  -- RyanBot runs as a Claude Code agent: each conversation carries on its Claude Code session, which holds the full
  -- history (tool calls included). NULL starts a new session, given a short transcript of the chat so far.
  ALTER TABLE assistant_conversations ADD COLUMN session_id TEXT;
  `,
  `
  -- YOLO: a chat that runs everything without Allow cards except what other people would see. A scheduled task
  -- remembers the chat that set it up (origin), and runs in YOLO while that chat is.
  ALTER TABLE assistant_conversations ADD COLUMN yolo INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE assistant_tasks ADD COLUMN origin_conversation_id INTEGER;
  `,
  `
  -- Pinned chats stay at the top of RyanBot's list, and are always shown however many other chats there are.
  ALTER TABLE assistant_conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
  `,
  `
  -- A message you sent while RyanBot was still answering (a nudge): 'waiting' until Claude reads it, then 'read'.
  -- NULL for every other message.
  ALTER TABLE assistant_messages ADD COLUMN nudge TEXT;
  `,
  `
  -- Emoji reactions: the one the other side left on a message (Ryan's on RyanBot's replies, RyanBot's on Ryan's
  -- messages), or NULL. hidden = 1 for rows the chat never shows: the note telling RyanBot about a reaction.
  ALTER TABLE assistant_messages ADD COLUMN reaction TEXT;
  ALTER TABLE assistant_messages ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
  `,
  `
  -- The Claude model a chat runs on (opus, fable, sonnet or haiku: claude --model's aliases for the latest of each).
  -- A scheduled task's chat follows the chat that set it up.
  ALTER TABLE assistant_conversations ADD COLUMN model TEXT NOT NULL DEFAULT 'opus';
  `,
  `
  -- Where a chat's name came from: 'first' (the first message, cut short; Haiku hasn't named it yet), 'haiku' (a
  -- few words from Haiku) or 'you' (renamed by hand, which nothing overwrites).
  ALTER TABLE assistant_conversations ADD COLUMN title_source TEXT NOT NULL DEFAULT 'first';
  `,
  `
  -- The TODO tree: the item a TODO sits under (a project, a doc), or NULL at the top level of its section. Items
  -- under the same parent keep their order by position. Deleting an item moves its sub-items up (done in code);
  -- SET NULL is only the backstop.
  ALTER TABLE todos ADD COLUMN parent_id INTEGER REFERENCES todos (id) ON DELETE SET NULL;
  `,
  `
  -- RyanBot's main chat: the one always at the top, where it posts check-ins, TODO reminders and scheduled-task
  -- answers. At most one (the index). seen_at is when Ryan last looked at a chat, for its unread dot and for telling
  -- RyanBot which side chats have replies he hasn't read; every chat counts as read up to now.
  ALTER TABLE assistant_conversations ADD COLUMN main INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE assistant_conversations ADD COLUMN seen_at TEXT;
  UPDATE assistant_conversations SET seen_at = updated_at;
  CREATE UNIQUE INDEX assistant_one_main ON assistant_conversations (main) WHERE main = 1;
  `,
];
