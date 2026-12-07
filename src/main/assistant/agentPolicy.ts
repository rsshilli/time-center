import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { SERVER_NAME } from "./McpServer";

/**
 * Claude Code tools that run with no card and never reach the approve tool. They can't read files or reach the
 * network with your data, so nothing about them needs checking. Everything else goes through permissionNeed.
 */
export const READ_TOOLS = ["WebSearch", "TodoWrite", "ToolSearch", "BashOutput", "KillShell", "ListMcpResourcesTool", "ReadMcpResourceTool"];

/**
 * Claude Code tools RyanBot never gets: ones that only make sense inside its own terminal or another app, and Task,
 * because a helper agent's tool calls have not been shown to come back through the Allow card.
 */
export const BLOCKED_TOOLS = [
  "AskUserQuestion",
  "EnterPlanMode",
  "ExitPlanMode",
  "CronCreate",
  "CronDelete",
  "CronList",
  "DesignSync",
  "EnterWorktree",
  "ExitWorktree",
  "ListAgents",
  "PublishPlugin",
  "PushNotification",
  "RemoteTrigger",
  "ReportFindings",
  "ScheduleWakeup",
  "SendMessage",
  "ShareOnboardingGuide",
  "Workflow",
  "McpTaskCheck",
  "Task",
  `mcp__${SERVER_NAME}__approve`,
];

/** Claude Code tools that write a file named by file_path or notebook_path. */
const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Claude Code tools that read files, which run with no card unless they touch a secret or search the whole home folder. */
const FILE_READ_TOOLS = new Set(["Read", "Glob", "Grep", "LS", "NotebookRead"]);

/** Time Center tools that set up or cancel recurring runs, which a recurring run may not do to itself. */
const SCHEDULE_TOOLS = new Set([`mcp__${SERVER_NAME}__schedule_task`, `mcp__${SERVER_NAME}__cancel_task`]);

/** RyanBot's own files that change how it behaves in every chat, so editing them shows a card even in its folder. */
const STANDING_FILES = new Set(["SOUL.md", "AGENTS.md"]);

/**
 * A connector tool whose name starts with one of these words only reads. The word must end there (an underscore, a
 * capital letter or the end of the name), so "getaway_send" doesn't count as "get".
 */
const READ_VERB = /^(get|list|search|read|fetch|query|find|describe|download|view|lookup|whoami|retrieve|count|preview|executeRead)(?=_|[A-Z]|$)/;

/** Places that hold passwords, keys and logins. Reading them always shows a card. */
const SECRET_PATH =
  /(^|[\s/'"=:])(\.ssh|\.aws|\.gnupg|\.config\/gh|\.netrc|\.env[^\s/'"]*|\.envrc|\.docker\/config\.json|\.kube|\.npmrc|\.pypirc|\.git-credentials|\.password-store|\.credentials\.json|\.claude\.json|\.qbdcode\/claude-accounts|Library\/Keychains|Library\/Cookies|Library\/Safari|Library\/Application Support\/(Google\/Chrome|Microsoft Edge|BraveSoftware|Firefox|Arc))(?=$|[\s/'"])/i;

/** Browser tools that only look or move around, never type or click. */
const BROWSER_READS = new Set([
  "browser_navigate",
  "browser_navigate_back",
  "browser_snapshot",
  "browser_take_screenshot",
  "browser_console_messages",
  "browser_network_requests",
  "browser_network_request",
  "browser_wait_for",
  "browser_find",
  "browser_hover",
  "browser_resize",
  "browser_tabs",
]);

/** Shell commands that only look, which run without a card when nothing in the command writes. */
const READ_COMMANDS = new Set([
  "ls",
  "cat",
  "head",
  "tail",
  "wc",
  "file",
  "stat",
  "du",
  "df",
  "pwd",
  "echo",
  "which",
  "whoami",
  "date",
  "uname",
  "sw_vers",
  "ps",
  "mdfind",
  "mdls",
  "grep",
  "rg",
  "find",
  "sort",
  "cut",
  "tr",
  "jq",
  "system_profiler",
  "pmset",
  "lsof",
  "top",
  "uptime",
  "defaults",
]);

/**
 * Characters a command may use outside quotes. Everything the shell treats specially is missing: redirects, `$`,
 * backticks, `;`, `&`, globs, brackets, braces, parentheses, `!` and backslashes.
 */
const PLAIN_CHAR = /^[A-Za-z0-9_.\/,:@%+=~-]$/;

/** What happens to a tool call that asked for permission. */
export type PermissionNeed = { kind: "allow" } | { kind: "ask" } | { kind: "deny"; message: string };

/** What decides a tool call: where RyanBot's folder is, whether anyone's there, and what you allowed in this chat. */
export interface PermissionContext {
  workspaceDir: string;
  /** A recurring task started it, so nobody can press Allow. */
  scheduled: boolean;
  /** Tools you chose "Always allow in this chat" for. */
  allowedInChat: ReadonlySet<string>;
  /** Commands you chose "Always allow" for, kept across chats, e.g. "gh pr view". */
  alwaysCommands: readonly string[];
}

/** What a program's "Always allow" rules may cover. */
interface RuleProgram {
  /** How many subcommand words a rule has: 2 for gh ("pr view"), 1 for git ("log"). */
  depth: 1 | 2;
  /** The only subcommands that can get a rule, as words joined by a space. All of them only look. */
  only: readonly string[];
  /** Long options (without "--") that write files or run code; a command using one, or any prefix of one, still asks. */
  longFlags?: readonly string[];
  /** Short options or other arguments that do the same. */
  shortFlags?: RegExp;
}

/**
 * The only commands that can be always allowed: a fixed list of look-only subcommands of a few tools. Anything else
 * (a shell, an interpreter, curl, ssh, make, a subcommand that changes things or runs extensions and plugins) always
 * asks. A list of what's allowed, not of what isn't: two reviews broke the deny-list version
 * (see PROGRESS.md Dead ends, 2026-12-04).
 */
const RULE_PROGRAMS: Readonly<Record<string, RuleProgram>> = {
  gh: {
    depth: 2,
    only: [
      "pr view",
      "pr diff",
      "pr list",
      "pr checks",
      "pr status",
      "issue view",
      "issue list",
      "issue status",
      "run view",
      "run list",
      "repo view",
      "release view",
      "release list",
      "workflow view",
      "workflow list",
      "search prs",
      "search issues",
      "search code",
      "search repos",
      "search commits",
    ],
    // `--` hands the rest to git, which can plant config; `gh … --web` only opens a page, so it's fine.
    shortFlags: /^--$/,
  },
  git: {
    depth: 1,
    only: ["status", "log", "diff", "show", "blame", "shortlog", "describe", "rev-parse", "ls-files", "grep"],
    longFlags: ["output", "open-files-in-pager", "ext-diff", "textconv", "exec-path", "git-dir", "work-tree", "config-env", "upload-pack", "receive-pack", "exec", "paginate"],
    // -O runs a program (git grep), also inside a bundle like -iOcmd or -1Ocmd.
    shortFlags: /^-[^-]*O/,
  },
  // A user/tap/name formula makes brew add someone's tap and run its Ruby.
  brew: { depth: 1, only: ["info", "list", "search", "outdated", "deps", "uses", "desc", "config", "leaves"], shortFlags: /\/.*\// },
  // No options at all: some (--pnpmfile, --userconfig) load code or config from a file.
  npm: { depth: 1, only: ["view", "info", "ls", "list", "outdated", "why", "search", "whoami"], shortFlags: /^-/ },
  pnpm: { depth: 1, only: ["view", "info", "ls", "list", "outdated", "why", "search", "whoami"], shortFlags: /^-/ },
};

/** A word that can be part of a rule after the program: a subcommand like "pr" or "view", not an argument. */
const SUBCOMMAND = /^[a-z][a-z0-9-]*$/;

/** Throwing output away or joining it to the other stream, which writes no file: `2>&1`, `>/dev/null`, `&>/dev/null`. */
const HARMLESS_REDIRECT = /^(?:[12]?>>?|&>)(?:&[12]|\/dev\/null)(?=[\s;|&]|$)/;

/**
 * Decides a tool call Claude Code asked about: looking is allowed, writing notes in RyanBot's own folder is allowed,
 * and anything else that changes something needs a card. A scheduled run can't show one, so it's refused there, and
 * "Always allow in this chat" doesn't carry into it.
 * @param toolName The tool, as Claude Code names it.
 * @param input Its input.
 * @param context RyanBot's folder, whether it's a scheduled run, and what you allowed in this chat.
 * @returns Allow, ask, or deny with the reason RyanBot reads.
 */
export function permissionNeed(toolName: string, input: Record<string, unknown>, context: PermissionContext): PermissionNeed {
  if (context.scheduled && SCHEDULE_TOOLS.has(toolName)) {
    return { kind: "deny", message: "A scheduled run can't set up or cancel scheduled tasks. Say in your report what you would change, so Ryan can ask." };
  }
  if (looksOnly(toolName, input) || writesInside(toolName, input, context.workspaceDir)) {
    return { kind: "allow" };
  }
  // A command you said to always allow runs in a scheduled run too: that answer was given ahead of time.
  if (toolName === "Bash" && commandAllowed(String(input.command ?? ""), context.alwaysCommands)) {
    return { kind: "allow" };
  }
  if (context.scheduled) {
    return {
      kind: "deny",
      message: "This is a scheduled run, so nobody is here to approve changes. Don't do it; say in your report what you would do, so Ryan can ask.",
    };
  }
  if (canAlwaysAllow(toolName) && context.allowedInChat.has(toolName)) {
    return { kind: "allow" };
  }
  return { kind: "ask" };
}

/**
 * Whether a card for this tool may offer "Always allow in this chat". Only connector tools qualify: their name says
 * what they do (send this email, create that event). Commands, file writes and browser clicks each do something
 * different every time, so allowing the tool once would allow anything.
 * @param toolName The tool.
 * @returns Whether "always" can be offered.
 */
export function canAlwaysAllow(toolName: string): boolean {
  const parts = /^mcp__(.+?)__(.+)$/.exec(toolName);
  return parts !== null && parts[1] !== "playwright" && parts[1] !== SERVER_NAME;
}

/**
 * @param toolName The tool.
 * @param input Its input.
 * @returns Whether the call only reads: file reads away from secrets, web pages, a connector's get/list/search
 * tools, browsing without typing or clicking, Time Center's own tools, and shell commands built only of read commands.
 */
export function looksOnly(toolName: string, input: Record<string, unknown>): boolean {
  if (READ_TOOLS.includes(toolName) || toolName === "WebFetch" || toolName.startsWith(`mcp__${SERVER_NAME}__`)) {
    return true;
  }
  if (FILE_READ_TOOLS.has(toolName)) {
    return readsSafely(toolName, input);
  }
  if (toolName === "Bash") {
    return readOnlyCommand(String(input.command ?? ""));
  }
  const parts = /^mcp__(.+?)__(.+)$/.exec(toolName);
  if (!parts) {
    return false;
  }
  const [, server, tool] = parts;
  if (server === "playwright") {
    return BROWSER_READS.has(tool) && !(tool === "browser_tabs" && input.action !== undefined && input.action !== "list");
  }
  if (server === "fetch") {
    return true;
  }
  return READ_VERB.test(tool);
}

/**
 * A file read runs with no card unless it names a place that holds passwords or keys, or (for Grep, which returns
 * what's inside files) searches the whole home folder or above, where those places are.
 * @param toolName Read, Glob, Grep, LS or NotebookRead.
 * @param input Its input.
 * @returns Whether it can run without asking.
 */
function readsSafely(toolName: string, input: Record<string, unknown>): boolean {
  if (SECRET_PATH.test(JSON.stringify(input))) {
    return false;
  }
  return !(toolName === "Grep" && typeof input.path === "string" && coversHome(input.path));
}

/**
 * Whether a shell command only reads: each piece of a pipeline or && chain starts with a read command, used in a
 * read-only way, nothing writes to a file or runs a command inside the command, and no secret is named.
 * @param command The command.
 * @returns Whether it can run without asking.
 */
export function readOnlyCommand(command: string): boolean {
  const pieces = shellPieces(command.trim());
  if (pieces === null || SECRET_PATH.test(pieces.flat().join(" "))) {
    return false;
  }
  return pieces.every(readOnlyPiece);
}

/**
 * Whether a command runs without a card because of rules you gave: every piece either only reads or starts with the
 * words of one of the rules ("gh pr view 6500 -R x" for "gh pr view"). Secrets still always ask.
 * @param command The command.
 * @param rules Commands you chose "Always allow" for.
 * @returns Whether it can run without asking.
 */
export function commandAllowed(command: string, rules: readonly string[]): boolean {
  if (rules.length === 0) {
    return false;
  }
  const pieces = shellPieces(command.trim());
  if (pieces === null || SECRET_PATH.test(pieces.flat().join(" "))) {
    return false;
  }
  // Rules are checked again here, so a damaged or hand-edited setting can't allow more than a card could have offered.
  const ruleWords = rules.map((rule) => rule.split(" ")).filter(safeRule);
  return pieces.every(
    (words) => readOnlyPiece(words) || (!forbiddenFlag(words) && ruleWords.some((rule) => rule.every((word, index) => words[index] === word))),
  );
}

/**
 * The rules an Allow card for a command can offer to always allow: for each piece that doesn't only read, its program
 * and subcommand ("gh pr view" from `gh pr view 6500 -R x`). None unless every such piece is one of RULE_PROGRAMS'
 * look-only subcommands with no option that writes files or runs code, and the command is plain enough to read and
 * names no secret.
 * @param command The command.
 * @returns The rules, each once, or null when "Always" can't be offered.
 */
export function commandRulesFor(command: string): string[] | null {
  const pieces = shellPieces(command.trim());
  if (pieces === null || SECRET_PATH.test(pieces.flat().join(" "))) {
    return null;
  }
  const asking = pieces.filter((words) => !readOnlyPiece(words));
  const rules = asking.map(ruleFor);
  if (asking.length === 0 || asking.some(forbiddenFlag) || !rules.every((rule) => safeRule(rule.split(" ")))) {
    return null;
  }
  return [...new Set(rules)];
}

/**
 * Whether a rule may exist: exactly a program on RULE_PROGRAMS and one of its listed look-only subcommands
 * ("gh pr view", "git log"). Nothing shorter or longer counts.
 * @param words The rule's words, e.g. ["gh", "pr", "view"].
 * @returns Whether it's safe to keep and to match.
 */
export function safeRule(words: readonly string[]): boolean {
  const [program, ...subcommands] = words;
  const spec = ruleProgram(program);
  return spec !== undefined && subcommands.length === spec.depth && spec.only.includes(subcommands.join(" "));
}

/**
 * @param program A program name.
 * @returns What its rules may cover, or undefined when it can't have any.
 */
function ruleProgram(program: string | undefined): RuleProgram | undefined {
  return program !== undefined && Object.hasOwn(RULE_PROGRAMS, program) ? RULE_PROGRAMS[program] : undefined;
}

/**
 * @param words One piece's words.
 * @returns Whether it uses an option its program's rules never cover: git's `-O` or `--output`, or a shortened form of
 * one (`--outp`, `--upload-p`), which git accepts.
 */
function forbiddenFlag(words: readonly string[]): boolean {
  const [program, ...args] = words;
  const spec = ruleProgram(program);
  if (!spec) {
    return false;
  }
  return args.some((arg) => {
    if (spec.shortFlags?.test(arg)) {
      return true;
    }
    const name = arg.startsWith("--") ? arg.slice(2).split("=")[0] : "";
    return name !== "" && (spec.longFlags ?? []).some((flag) => flag.startsWith(name));
  });
}

/**
 * @param words One piece's words.
 * @returns Its program and as many subcommand words as its rules have (two for gh, one for git), or at most two for a
 * program that can't have rules.
 */
function ruleFor(words: string[]): string {
  const [program, ...rest] = words;
  const limit = ruleProgram(program)?.depth ?? 2;
  const subcommands: string[] = [];
  for (const word of rest) {
    if (subcommands.length === limit || !SUBCOMMAND.test(word)) {
      break;
    }
    subcommands.push(word);
  }
  return [program, ...subcommands].join(" ");
}

/**
 * Splits a command into the words of each piece, with quotes removed, the way the shell would. Pieces are separated
 * by `|`, `&&`, `||`, `;` or a new line; `2>&1` and sending output to /dev/null are dropped, since they write no file.
 * Anything else the shell could expand or run (a `$`, a backtick, a glob, another redirect, a lone `&`, a backslash, a
 * word starting with `=`) makes it give up.
 * @param command The command.
 * @returns Each piece's words, or null when the command is empty or uses anything special.
 */
function shellPieces(command: string): string[][] | null {
  const pieces: string[][] = [[]];
  let word: string | null = null;
  let index = 0;
  const endWord = (): void => {
    if (word !== null) {
      pieces[pieces.length - 1].push(word);
      word = null;
    }
  };
  while (index < command.length) {
    const char = command[index];
    const redirect = word === null ? HARMLESS_REDIRECT.exec(command.slice(index)) : null;
    const separator = /^(\|\||&&|\||;|\n)/.exec(command.slice(index));
    if (char === " " || char === "\t") {
      endWord();
      index += 1;
    } else if (redirect) {
      index += redirect[0].length;
    } else if (separator) {
      endWord();
      if (pieces[pieces.length - 1].length === 0) {
        return null;
      }
      pieces.push([]);
      index += separator[0].length;
    } else if (char === "'" || char === '"') {
      const end = command.indexOf(char, index + 1);
      const inner = end < 0 ? "" : command.slice(index + 1, end);
      if (end < 0 || /[\n\r]/.test(inner) || (char === '"' && /[$`\\!]/.test(inner))) {
        return null;
      }
      word = (word ?? "") + inner;
      index = end + 1;
    } else {
      if (!PLAIN_CHAR.test(char) || (char === "=" && word === null)) {
        return null;
      }
      word = (word ?? "") + char;
      index += 1;
    }
  }
  endWord();
  return pieces[pieces.length - 1].length === 0 ? null : pieces;
}

/**
 * @param words One command's words, quotes already removed.
 * @returns Whether it only reads.
 */
function readOnlyPiece(words: string[]): boolean {
  const [program, ...args] = words;
  if (!program || !READ_COMMANDS.has(program)) {
    return false;
  }
  if (program === "find") {
    return !args.some((arg) => /^-(delete|exec|execdir|ok|okdir|fprint|fprintf|fls)/.test(arg));
  }
  if (program === "defaults") {
    return args[0] === "read" || args[0] === "domains";
  }
  if (program === "sort") {
    return !args.some((arg) => /^-[^-]*o/.test(arg) || /^--(o|c)/.test(arg));
  }
  if (program === "rg") {
    return !args.some((arg) => arg.startsWith("--pre")) && !pathArgs(args).some(coversHome);
  }
  if (program === "grep") {
    const recursive = args.some((arg) => /^-[^-]*[rR]/.test(arg) || arg.startsWith("--recursive") || arg.startsWith("--dereference-recursive"));
    return !recursive || !pathArgs(args).some(coversHome);
  }
  if (program === "file") {
    return !args.some((arg) => /^-[^-]*C/.test(arg) || arg.startsWith("--compile"));
  }
  if (program === "pmset") {
    return args[0] === "-g";
  }
  if (program === "top") {
    return args.includes("-l");
  }
  return true;
}

/**
 * @param args A search command's arguments.
 * @returns The ones that aren't flags: the pattern and the places to search.
 */
function pathArgs(args: string[]): string[] {
  return args.filter((arg) => !arg.startsWith("-"));
}

/**
 * @param path A path, maybe starting with ~.
 * @returns Whether it is the home folder or a folder above it, so searching it would reach every secret in it.
 */
function coversHome(path: string): boolean {
  const home = homedir();
  const full = resolve(path === "~" || path.startsWith("~/") ? `${home}${path.slice(1)}` : path);
  const below = relative(full, home);
  return below === "" || (!below.startsWith("..") && !isAbsolute(below));
}

/**
 * @param toolName The tool.
 * @param input Its input.
 * @param workspaceDir RyanBot's folder.
 * @returns Whether it writes a note inside RyanBot's own folder (its memory), which needs no card: a visible .md file,
 * not SOUL.md or AGENTS.md, that stays inside the folder once links are followed.
 */
function writesInside(toolName: string, input: Record<string, unknown>, workspaceDir: string): boolean {
  if (!FILE_TOOLS.has(toolName)) {
    return false;
  }
  const path = String(input.file_path ?? input.notebook_path ?? "");
  if (path === "" || !isAbsolute(path) || !path.endsWith(".md")) {
    return false;
  }
  const inside = relative(resolve(workspaceDir), resolve(path));
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) {
    return false;
  }
  const segments = inside.split(sep);
  if (segments.some((segment) => segment === ".." || segment.startsWith(".")) || (segments.length === 1 && STANDING_FILES.has(segments[0]))) {
    return false;
  }
  return reallyInside(resolve(path), workspaceDir);
}

/**
 * Follows links: the file (or the nearest folder above it that exists) must really be inside RyanBot's folder, so a
 * link inside the folder can't point a write somewhere else.
 * @param path The file's full path.
 * @param workspaceDir RyanBot's folder.
 * @returns Whether it is.
 */
function reallyInside(path: string, workspaceDir: string): boolean {
  try {
    let probe = path;
    while (!exists(probe)) {
      probe = dirname(probe);
    }
    const inside = relative(realpathSync(workspaceDir), realpathSync(probe));
    return !inside.startsWith("..") && !isAbsolute(inside);
  } catch {
    return false;
  }
}

/**
 * @param path A path.
 * @returns Whether something is there, counting a link that points nowhere (which realpath then refuses).
 */
function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * What an Allow card says: a short title and the details to check.
 * @param toolName The tool.
 * @param input Its input.
 * @returns The title and text.
 */
export function describePermission(toolName: string, input: Record<string, unknown>): { title: string; text: string } {
  if (toolName === "Bash") {
    const why = typeof input.description === "string" && input.description.trim() !== "" ? `: ${input.description.trim()}` : "";
    return { title: `Run a command${why}`, text: String(input.command ?? "") };
  }
  if (toolName === "Write") {
    return { title: `Write ${shortPath(String(input.file_path ?? ""))}`, text: clip(String(input.content ?? ""), 3_000) };
  }
  if (toolName === "Edit" || toolName === "MultiEdit") {
    const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [input];
    const diff = edits.map((edit) => `- ${String(edit.old_string ?? "").split("\n").join("\n- ")}\n+ ${String(edit.new_string ?? "").split("\n").join("\n+ ")}`);
    return { title: `Edit ${shortPath(String(input.file_path ?? ""))}`, text: clip(diff.join("\n\n"), 3_000) };
  }
  if (toolName === "NotebookEdit") {
    return { title: `Edit ${shortPath(String(input.notebook_path ?? ""))}`, text: clip(String(input.new_source ?? ""), 3_000) };
  }
  if (FILE_READ_TOOLS.has(toolName)) {
    return { title: `Read ${shortPath(String(input.file_path ?? input.notebook_path ?? input.path ?? input.pattern ?? ""))}`, text: clip(JSON.stringify(input, null, 2), 3_000) };
  }
  return { title: `Use ${toolTitle(toolName)}`, text: clip(JSON.stringify(input, null, 2), 3_000) };
}

/**
 * The line shown under a reply for a tool it used, or null for housekeeping that isn't worth a line.
 * @param toolName The tool.
 * @param input Its input.
 * @param outcome How it ended: done, failed, or turned down by you.
 * @returns The label.
 */
export function stepLabel(toolName: string, input: Record<string, unknown>, outcome: "done" | "failed" | "denied"): string | null {
  if (["ToolSearch", "TodoWrite", "BashOutput", "KillShell"].includes(toolName) || toolName.startsWith(`mcp__${SERVER_NAME}__`)) {
    return null;
  }
  const label = describeStep(toolName, input);
  const suffix = outcome === "failed" ? " (failed)" : outcome === "denied" ? " (not allowed)" : "";
  return `${label}${suffix}`;
}

/**
 * @param toolName The tool.
 * @param input Its input.
 * @returns What the step did, in a few words.
 */
function describeStep(toolName: string, input: Record<string, unknown>): string {
  switch (toolName) {
    case "Bash":
      return `Ran ${clip(String(input.command ?? ""), 90)}`;
    case "Read":
      return `Read ${shortPath(String(input.file_path ?? ""))}`;
    case "Glob":
    case "Grep":
      return `Searched files for ${clip(String(input.pattern ?? ""), 60)}`;
    case "LS":
      return `Listed ${shortPath(String(input.path ?? ""))}`;
    case "WebSearch":
      return `Searched the web for ${clip(String(input.query ?? ""), 70)}`;
    case "WebFetch":
      return `Read ${clip(String(input.url ?? ""), 80)}`;
    case "Write":
      return `Wrote ${shortPath(String(input.file_path ?? ""))}`;
    case "Edit":
    case "MultiEdit":
      return `Edited ${shortPath(String(input.file_path ?? ""))}`;
    case "NotebookEdit":
      return `Edited ${shortPath(String(input.notebook_path ?? ""))}`;
    default:
      return toolTitle(toolName);
  }
}

/**
 * A tool's name in plain words: "Gmail: search threads", "Browser: click".
 * @param toolName The tool.
 * @returns The title.
 */
export function toolTitle(toolName: string): string {
  const parts = /^mcp__(.+?)__(.+)$/.exec(toolName);
  if (!parts) {
    return toolName;
  }
  const server = parts[1] === "playwright" ? "Browser" : parts[1].replace(/^claude_ai_/, "").replace(/_/g, " ");
  const tool = parts[2]
    .replace(/^browser_/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase();
  return `${server}: ${tool}`;
}

/**
 * @param path A path.
 * @returns It with the home folder written as ~.
 */
export function shortPath(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/**
 * @param text Some text.
 * @param limit The most characters kept.
 * @returns It, cut with "…" when longer.
 */
function clip(text: string, limit: number): string {
  const flat = limit < 200 ? text.replace(/\s+/g, " ").trim() : text;
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}
