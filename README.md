# Time Center

A Mac menu-bar app that shows where your day went. It joins your meetings on time, then records and
transcribes your calls.

Everything stays on your Mac: the activity log, screenshots, recordings and transcripts. Nothing leaves
it except five things, and only when you set them up or use them: a weekly backup of the database to
your own S3 bucket, meeting titles sent to Claude to sort them into types, the transcripts of the calls
you ask Claude a question about, the transcript of a call you're watching live on the Recordings tab,
which Claude reads for action items. A TODO you hand to Claude (a Cowork task or a QbDCode chat) goes with what was said around it in its call.

![The My time tab: a timeline of the day by app, and time per category, app, project, website and meeting](docs/screenshots/today.png)

![The Recordings tab: questions about calls answered by Claude, and a call's transcript](docs/screenshots/recordings.png)

<sub>Screenshots use a made-up day.</sub>

## What it does

- **RyanBot tab.** The first tab (rename the assistant under Settings → Assistant; the tab, menu bar item,
  notifications and its Google Chat introduction all follow): an assistant that does things on your Mac, like
  Claude Desktop. Each reply is a Claude Code agent (Claude Opus) running with your permissions: it can run
  commands, read and edit files anywhere in your home folder, search and read the web, drive a browser, and use
  the accounts connected to your Claude login (Gmail, Google Calendar and Drive, Jira, Zoom and more), as well as
  Time Center's own data. Ask it how you spent your time ("how much time did I spend in meetings this week?"),
  what was said on your calls, what's on your calendar or your sprint, what someone said in Google Chat ("see my
  convo with Nathaniel, did he reply?" — it reads your direct messages, group chats and rooms with the Google
  sign-in QbDCode already has, without a card), to add, change, tick off or snooze TODOs,
  or to do a job on the Mac ("uninstall JetBrains Toolbox"). Looking things up just happens, except reading
  places that hold passwords and keys (`~/.ssh`, `~/.aws`, `.env` files, the Keychain, browser profiles), which
  asks first. Anything that changes something (a command that writes or deletes, editing a file, sending an
  email, clicking in the browser) shows an **Allow** card with the exact command or change: **Allow** or
  **Don't allow**, and for an account action such as sending an email also **Always allow in this chat** (that
  one action, until Time Center quits). A command card offers **Always allow gh pr view** (the program and its
  subcommands, any arguments): from then on that command runs without asking, in every chat and in scheduled
  tasks, until you remove it under Settings → "Commands RyanBot may always run". Only a fixed list of look-only
  commands can get a rule: `gh pr view`/`diff`/`list`/`checks`, `gh issue view`/`list`, `gh run view`, `gh search …`
  and the like, `git status`/`log`/`diff`/`show`/`blame`/`grep`, and `brew`/`npm` lookups. Options that run code or
  write files (`git log --output`, `git grep -O`) still ask, and everything else always asks. **YOLO**, a switch
  above the message box in each chat (⚡ in the chat list), stops the cards for that chat: commands, file edits and
  browsing just run. It still asks before anything other people would see (pushing, posting, sending, publishing,
  changing cloud resources, an account tool that sends or creates), before touching passwords and keys, and before
  writing files that run by themselves later or steer RyanBot (`~/.zshrc`, git hooks, LaunchAgents, `AGENTS.md`).
  Commands are checked against a list of programs known to stay on this Mac (builds, tests, git, file tools and the
  like), so anything unusual asks: an unknown program, `sudo`, a program or key word only known when it runs (a
  variable, `python -c` code). A script file RyanBot runs (`node x.js`, `./run.sh`) isn't looked inside, so YOLO
  trusts it. A scheduled task follows the chat that set it up: if that chat is in YOLO, its runs are too, and what YOLO
  would still ask about is refused. When there's an obvious next step, a reply ends with buttons such as **Send Truman a
  note** or **I'll handle it**; pressing one sends it as your next message. A scheduled run can't press Allow,
  so it never changes anything. Each step it took shows as a line under the reply.
  Changes to your own TODOs happen straight away and each shows with **Undo**. A Google Chat message, moving a
  Jira ticket or drafting one in Claude Desktop waits on a card until you press **Approve**; a Chat message can
  be edited on the card first. **Its personality and memory** are Markdown files in `~/RyanBot`, in the style of
  OpenClaw: `SOUL.md` (who it is), `IDENTITY.md`, `USER.md` (what it knows about you), `AGENTS.md` (how it works),
  `TOOLS.md` (notes about this Mac), `MEMORY.md` (long-term memory) and `memory/YYYY-MM-DD.md` daily notes. They
  are written once with starting text and never overwritten; every chat starts by reading them, RyanBot keeps
  its notes up to date itself without asking (changing `SOUL.md` or `AGENTS.md` shows an Allow card), and you
  can edit them too. Ask it to do something on a schedule
  ("every weekday at 5 PM, sum up my day") and it lists the task under **Upcoming**, runs it on time in its own
  chat, and shows the answer as a Mac notification you can click. A run missed while the Mac was asleep or the
  app was closed happens once, as soon as it can. Past chats are listed down the side; the mic button types what
  you say. Paste a picture, drop files on the chat, or press 📎 to attach pictures (PNG, JPEG, GIF, WebP), PDFs,
  or text and code files, up to 10 a message; it reads them along with what you write. Attached files stay on
  this Mac (`~/Library/Application Support/Time Center/assistant-files`, not in the weekly backup) and are
  deleted with their chat. It runs on your Claude subscription, like the rest of the app (see below).
- **My time tab.** A timeline of the day, with each stretch of time labelled by app, website or window and
  sorted into categories such as "Code review" or "Email". Click any stretch to see the screenshot taken
  then. To add time the Mac couldn't see, such as a call on your phone or a drive, drag across the timeline.
  Switch from Day to This week so far, Last week or Last 4 weeks to see the totals added up, with a bar
  per day split by category; click a bar to open that day, or use ‹ › to step back and forth. Personal time
  never counts toward Working; tick **Ignore weekends and personal time** to leave it, and Saturdays and
  Sundays, out of everything.
- **Joins meetings.** It reads your Google Calendar and opens each meeting 30 seconds before it starts.
  Zoom meetings open in the Zoom app; Google Meet and Teams open in Chrome, where you click Join. If you'd
  rather not have meetings opened for you, set **Settings → Meetings → When a meeting starts** to "Just
  notify me" (a notice you click to join) or "Do nothing".
- **Records calls.** Whenever another app is using the microphone (Zoom, Meet, Teams, Slack…), the call is
  recorded, and a red dot shows
  on the menu-bar icon. Each call becomes one file, such as `2026-11-09 Weekly sync.m4a`.
- **Transcribes calls on your Mac.** Transcription uses [whisper.cpp](https://github.com/ggml-org/whisper.cpp)
  at low priority, and nothing is uploaded. Without headphones your microphone also hears the other people
  through the Mac's speakers, so before your side is transcribed, anything on it that is only the speakers'
  sound coming back is silenced. Your own voice, much louder at the microphone, is kept, even when you talk over
  someone. Your "You" voice is learned only from calls cleaned this way.
- **Recordings tab.** Your calls for the day, each with its transcript, a Copy button and a link to the
  audio file. Moving to a call in another app (Zoom, then Meet in Chrome, then Teams) starts a new recording
  once the new app has had the microphone for 20 seconds. One call that runs through several calendar meetings
  is named after each of them, with a heading in the transcript where each starts. Which meeting you were in
  comes from the calendar and the window in front: a Meet tab or Teams window that names the meeting wins. Zoom's
  windows don't name the meeting, so for Zoom the calendar decides, and an accepted meeting comes before a
  "maybe" that overlaps it. Pick a day in either the My time tab or the Recordings tab, and the other tab shows the same day.
- **Action items during a call.** While a call is going, the Recordings tab shows its transcript on the
  left as it's heard and, on the right, the five newest possible action items ("You: send Dana the test
  cards"). Nothing reads the call in the background: press **Scan for TODOs** (on the live call, or under any
  earlier call) and Claude Sonnet reads it then. A new scan adds to what earlier scans found and never takes
  any away. The items stay with the call, under it in the list of earlier calls. Click ✕ on any suggested
  TODO (here, under a call, or found by a question) to dismiss it, with Undo; a scan won't suggest it again
  for that call.
- **Catch me up.** Stopped listening? Above the live call, pick 2, 5 or 10 minutes and Claude Haiku sums up what
  was said in that time in a few bullets, starting with anything someone asked you.
- **Ask about your calls.** At the top of the Recordings tab, type a question, or click the mic to say
  it (whisper turns it into text on your Mac). Ask about one call (even one still going), the picked
  day's calls, or all your calls. For all calls, the app searches the transcripts for your question's
  words and sends only the calls that match. Claude Sonnet answers, and your questions and answers are
  kept below the box. "This day" and "Everything" also send your work log: your tracked time, the window
  titles you spent it in, the TODOs you added and ticked, and your Jira tickets whose status changed. For
  "Everything", Claude Haiku reads which days the question means ("last week", "yesterday"); with none
  named it covers the last 7 days, and with days named only those days' calls are sent.
- **TODOs tab.** Your TODO list, in a Work and a Personal section, each with its own Add box. Type an item
  and press Enter; it formats as you type (**bold**, _italics_, `code`, lists, "[ ] " sub-steps) and is saved
  as Markdown. Select words and press ⌘K to link them, or paste an address over them. Drag ⋮⋮ to reorder an
  item or move it to the other section. Tick items off (they fold into one Done section, tagged Work or
  Personal), and use an item's ⋯ menu to have Claude draft a Jira ticket from it. Between Work and Personal, a **Jira** list
  shows the tickets assigned to you in the sprints going now, each with a link to it; it's read from Jira when
  you open the tab and every five minutes (finished tickets sit dimmed at the bottom, and ones Merged to Master or
  Released to Standard or Validated aren't listed). Click a ticket's status to move it to any state Jira allows. Each action item from a call has an
  **Add to TODOs** button; it goes into Work, and the TODO links back to the call.
- **Settings.** Category rules (with a filter box to find one), apps to ignore, your calendar, meeting
  types, Jira and the weekly backup.

### Privacy defaults

- **Screenshots** are taken of every display once a minute, but only when the Mac isn't busy. They're
  deleted after 30 days and never backed up.
- **Recordings** have their audio deleted after 30 days. Transcripts are kept.
- **Microsoft Edge** is never tracked. While Edge is in front, time counts as "Untracked" and no title,
  web address or screenshot is kept. Use Edge for anything you don't want logged. You can add other apps
  under Settings → Ignored apps.

## Requirements

- An Apple Silicon Mac (M1 or later) running macOS 15 or newer.
- [Node.js](https://nodejs.org) 22 or newer.
- Xcode or the Command Line Tools (`xcode-select --install`), to build the two small Swift helpers.
- [Homebrew](https://brew.sh), for whisper.cpp: `brew install whisper-cpp`.
- Google Chrome, for Meet and Teams, and to read the address of the tab you're on.
- **Optional:** a Google Cloud OAuth client, for calendar joining (see below; QbDVision folks get one from AWS).
- **Optional:** AWS credentials, for backups to S3.
- **Optional:** [Claude Code](https://claude.com/claude-code), signed in to your Claude account, for every AI
  feature (RyanBot, sorting meetings into types, answering questions about your calls, finding action items).

## Install

```bash
git clone https://github.com/rsshilli/time-center.git
cd time-center
npm install
npm run signing:setup   # once: a local certificate so macOS remembers the app's permissions
npm run packageAndRun   # builds dist/mac-arm64/Time Center.app and opens it
```

The app sits in both the Dock and the menu bar; click either to open it. To keep it, drag `dist/mac-arm64/Time Center.app`
into `/Applications`. It starts at login on its own.

`npm run signing:setup` matters. macOS ties permissions to the app's signature. Without a fixed
certificate, every rebuild would be a "new" app, and you'd have to grant every permission again. The
certificate is self-signed, trusted only by your Mac, and kept in its own keychain. If you have an Apple
Development certificate, signing uses that instead.

### Permissions

On first launch the **Permissions** tab lists what the app needs, each with a button to the right page of
System Settings:

| Permission | Why |
|------------|-----|
| Accessibility | Reads the title of the window in front |
| Screen Recording | Takes the once-a-minute screenshots and records the other side of a call |
| Microphone | Records your side of a call, and hears questions you dictate |
| Control Google Chrome | Reads the address of the Chrome tab you're on |

macOS only applies Screen Recording after the app restarts; the Permissions tab says so when that's needed.

### Speech model

The first call you record downloads Whisper's `large-v3-turbo` model (about 1.6 GB) into
`~/Library/Application Support/Time Center/models/`. Until whisper.cpp is installed, calls are still
recorded but not transcribed. The Recordings tab tells you how to install it.

## Optional setup

### Google Calendar (joining meetings)

The app signs in to Google with its own OAuth client, which is built into the app from a gitignored `.env`.

**At QbDVision?** Skip Google Cloud. With your AWS credentials for the company account set up, run:

```bash
npm run google:client -- --qbdvision   # add AWS_PROFILE=… in front if it isn't your default profile
npm run packageAndRun
```

This copies the shared Time Center client from AWS Secrets Manager (`time-center/google-oauth-client`,
us-east-1) into `.env`. It works only for qbdvision.com Google accounts. Then go to **Settings → Meetings**
and sign in. (To replace the shared client, put the new one in your `.env` and run
`npm run google:client -- --publish`.)

**Everyone else:**

1. In [Google Cloud Console](https://console.cloud.google.com), create a project and enable the
   **Google Calendar API**.
2. Under **APIs & Services → Credentials**, create an **OAuth client ID** of type **Desktop app** and
   download its JSON file.
3. Run `npm run google:client -- ~/Downloads/client_secret_….json`. This writes the client's id and secret
   into `.env` and prints only the id.
4. Run `npm run packageAndRun` again, then go to **Settings → Meetings** and sign in.

The app asks only for read-only calendar access (`calendar.readonly`).

### Jira (your sprint's tickets, and drafting new ones)

Under **Settings → Jira**, enter your Jira site (QbDVision's is filled in), the email you sign in with, an
API token (id.atlassian.com → Security → API tokens), the project key and the types of ticket to choose
from (QI with Task, Story (FRS), Epic (URS) and Bug to start). **Check and save** tries them against Jira
before saving. The token is encrypted with a key in your Mac's Keychain and never shown again.

A TODO's ⋯ → **Draft a Jira ticket with Claude** opens a new Cowork task in Claude Desktop with the item and
what was said around it in its call. The task starts by telling Claude to draft the ticket only, not to solve,
investigate or plan the work, and to create nothing in Jira until you say so. It asks for a type from your list,
a one-line summary, a description under headings (a story's **Acceptance Criteria**, a bug's **Steps to
reproduce** and **Expected / Actual**), the Engineering Team (PØD or Platform unless the call says otherwise)
and the assignee if the call shows one, and names the project and site from these settings for when you tell it
to create the ticket. "Claude Cowork · Jira draft" then shows under the item.

### Handing a TODO to Claude

A TODO's ⋯ → **Send to RyanBot** (the name from Settings → Assistant) starts a new RyanBot chat at once with
"Help me get this done", the item and its number, and the call it came from, then opens that chat. The item
shows a **RyanBot chat →** link back to it.

A TODO's ⋯ → **Start a Claude Cowork task** opens a new Cowork task in Claude Desktop with the item filled in.
The item then shows a **Claude Cowork ↗** link back to Cowork, where the task is in the list down the side
(Claude Desktop doesn't say which task it became, so the link can't open that one task directly).
**Send to QbDCode…** opens a popup with the instructions (the item, its call, and what was said around then),
ready to edit, and a list of your qbdvision worktrees; **Send** starts a QbDCode chat in the one you pick.

**Send a Google Chat message…** first asks what the message is for: **Delegate this task to somebody**,
**Give an update on how it's going**, **Share the Jira ticket that has been created** (pick from the item's own
tickets, then ones you created in the last 14 days; the ticket's link is always in the message), or **Other**
(type what it should say). Then Opus picks who it's for and writes a short message for that purpose.
**← Change what it's for** goes back to change the choice.
The popup shows who it goes to at the top, with Opus's reason. You can pick another of your spaces, or type a
name or email under "Someone else". The message is editable, and **Will be posted as** shows exactly what goes
out. Nothing is sent until **Send**. Messages go from your own Google account and always start with 🤖. The
first time RyanBot posts in a space, the message also opens with "Hi, I'm RyanBot, an AI assistant posting
for Ryan." (with the name from Settings → Assistant). Someone you've never messaged gets a new direct message. The popup uses QbDCode's Google Chat
sign-in (`~/.qbdcode/google-chat-send.json`, made with `node scripts/google-chat-signin.js --send` in QbDCode).
People are found from the members of your 60 most recent spaces, because directory search is switched off in
that Google project.

A TODO's ⋯ → **Remind me later…** (also the last choice in the Chat popup, **Remind me later instead**) sends
nothing and needs no sign-in: pick **In a day**, **In a week**, **In a month** (each at the same time of day) or
**At a time I pick**, then **Remind me**. The item disappears from its section into a **Reminders** fold below the
list, with **Change…** and **Bring back now** on each. When the time comes, a Mac notification says so (click it
to open the TODO tab), and the item is back at the top of its section. A reminder that came due while the app was
closed shows when it next starts.

### Weekly backup to S3

Under **Settings → Weekly backup**, enter a bucket, its region and an AWS profile name from `~/.aws`. You
can also enter a KMS key. Once a week the app uploads a copy of the database, and it catches up after a
week the Mac was off. To move to a new Mac, use **Restore latest backup…** on the same page. Screenshots
and audio aren't included.

### Claude (RyanBot, meeting types, questions and action items)

Every AI feature runs on your Claude subscription (Pro, Max, Team or Enterprise), through
[Claude Code](https://claude.com/claude-code) on this Mac, so there's no API bill and no AWS keys:

- **RyanBot.** Claude Opus, on the RyanBot tab, as a full Claude Code agent: Claude Code's own tools, the
  connectors on your claude.ai account and a Playwright browser (started with `npx`, so Node must be installed),
  plus Time Center's tools through a small server inside the app on 127.0.0.1. Each chat carries on its own
  Claude Code session. A scheduled run can look things up but is refused any change, since nobody is there to
  press Allow.
- **Meeting types.** Under **Settings → Meeting types**, Claude Haiku labels each meeting as a one-on-one, a
  daily stand-up, management, an architecture or product review, a customer call, or other. It sends only the
  meeting's title and attendee list.
- **Questions about calls.** Claude Sonnet answers what you ask on the Recordings tab. It sends the
  transcripts of the calls your question covers, with their meeting titles and times.
- **Action items and Catch me up.** Claude reads the transcript of the call you're watching on the Recordings
  tab. Nothing is sent when the tab is closed or the window is hidden.
- **Chat messages.** Claude Opus picks who a TODO's Google Chat message goes to and writes it.

Install Claude Code and sign in once (run `claude` in Terminal). Time Center finds the signed-in login itself,
including QbDCode's per-account logins. For everything except RyanBot it runs Claude Code with its own tools,
plugins and settings switched off; RyanBot keeps the tools and connectors but still skips your settings files,
hooks, plugins and `CLAUDE.md`.
Each answer counts toward your plan's usage limits; when a limit is reached, answers fail until it resets.

## Where your data lives

All in `~/Library/Application Support/Time Center/`:

| Path | What |
|------|------|
| `time-center.db` | The SQLite database: activity, meetings, rules, transcripts, action items, TODOs, your questions and answers |
| `screenshots/YYYY-MM-DD/` | Once-a-minute screenshots, kept 30 days |
| `recordings/` | One `.m4a` per call, kept 30 days |
| `models/` | The Whisper speech model |

To start over, quit the app and delete that folder. RyanBot's personality and memory files are in `~/RyanBot`.

## Developing

| Command | What it does |
|---------|--------------|
| `npm run dev` | Runs the app with hot reload |
| `npm test` | Runs the unit tests (vitest) |
| `npm run typecheck` | Type-checks everything |
| `npm run packageAndRun` | Builds, signs, quits the running copy and opens the new one |
| `npm run dist` | Also builds a `.dmg` |

A dev run started from a terminal borrows that terminal's macOS permissions, so the Permissions tab may
say everything is allowed when it isn't. Test permissions with the packaged app, opened by `packageAndRun`
or from Finder.

The code:

- `src/main/` is the Electron main process: activity tracking, calendar, recording, backup and the tray.
- `src/renderer/` is the React window.
- `native/` holds the Swift helpers: one reads the front window and takes screenshots, the other records calls.

## License

MIT. See [LICENSE](LICENSE).
