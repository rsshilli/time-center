import { realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

/** QbDCode's rules for a YOLO chat: everything runs except what its guard refuses and the files it won't read. */
export interface QbdcodeGuard {
  /**
   * @param command A shell command.
   * @param cwd The folder it runs in.
   * @returns Why QbDCode's guard would refuse it, or null when it runs.
   */
  commandProblem(command: string, cwd: string): string | null;
}

/** The functions QbDCode's guard.js exports that this uses. */
interface GuardModule {
  destructiveProblem(command: string): string | null;
  exfiltrationProblem(command: string): string | null;
  downloadExecProblem(command: string): boolean;
  policyProblem(command: string, cwd: string): string | null;
  scriptProblem(command: string, cwd: string): { file: string; line: number; text: string; why: string } | null;
}

/** Where QbDCode installs its guard hook. */
export const QBDCODE_GUARD_FILE = join(homedir(), ".claude", "hooks", "guard.js");

/**
 * Commands QbDCode's settings refuse outright (`Bash(rm -rf:*)`, `Bash(sudo rm:*)`, `Bash(sudo:*)`,
 * `Bash(git commit:*)`, `Bash(git push:*)`), matched at the start of each command in a line the way Claude Code matches
 * a rule.
 */
const DENIED_COMMANDS = /(?:^|[;&|(\n]\s*)(?:sudo\b|rm\s+-rf\b|git\s+(?:commit|push)\b)/;

/**
 * Files QbDCode's settings never let Claude read (`Read(**\/.env)`, keys, cloud and registry credentials…), as written
 * in its settings.json `permissions.deny`.
 */
const DENIED_READS: readonly RegExp[] = [
  /(?:^|\/)\.env(?:\.(?:local|development|production|staging|test|dev|prod|stage|qa|uat|ci|sandbox)|\.[^/]+\.local)?$/,
  /(?:^|\/)live\.env$/,
  /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/,
  /(?:^|\/)\.qbdcode\/(?:providers\.env|remote\.json)$/,
  /\.(?:pem|key|p12|pfx|jks|keystore)$/,
  /(?:^|\/)id_(?:rsa|ed25519|ecdsa)[^/]*$/,
  /(?:^|\/)\.ssh(?:\/|$)/,
  /(?:^|\/)\.aws\/credentials$/,
  /(?:^|\/)(?:\.npmrc|\.netrc|_netrc|\.pgpass|\.git-credentials)$/,
  /(?:^|\/)\.docker\/config\.json$/,
  /(?:^|\/)\.kube\/config$/,
  /(?:^|\/)gcloud(?:\/|$)/,
  /service-account[^/]*\.json$/,
  /accessKeys[^/]*\.csv$/,
];

/** The guard last loaded, and the file's change time then, so a QbDCode update is picked up without a restart. */
let loaded: { file: string; changed: number; guard: QbdcodeGuard } | null = null;

/**
 * QbDCode's guard as installed on this Mac, loaded fresh whenever QbDCode updates it.
 * @param file Where guard.js is (tests pass their own).
 * @returns The guard, or null when it isn't installed or won't load; then YOLO keeps its own stricter rules.
 */
export function qbdcodeGuard(file = QBDCODE_GUARD_FILE): QbdcodeGuard | null {
  let changed: number;
  try {
    changed = statSync(file).mtimeMs;
  } catch {
    return null;
  }
  if (loaded?.file === file && loaded.changed === changed) {
    return loaded.guard;
  }
  try {
    const load = createRequire(file);
    // Its own helper (shell-shape.js) is cached too; drop both so the new copy reads the new helper. The cache is keyed
    // by real path, and a folder can sit behind a symlink (/var is /private/var on a Mac).
    const folder = join(realpathSync(file), "..");
    for (const key of Object.keys(load.cache)) {
      if (key.startsWith(folder)) {
        delete load.cache[key];
      }
    }
    const module = load(file) as Partial<GuardModule>;
    const needed = ["destructiveProblem", "exfiltrationProblem", "downloadExecProblem", "policyProblem", "scriptProblem"] as const;
    if (needed.some((name) => typeof module[name] !== "function")) {
      return null;
    }
    const guard = wrap(module as GuardModule);
    loaded = { file, changed, guard };
    return guard;
  } catch {
    return null;
  }
}

/**
 * Whether QbDCode would refuse to read a file.
 * @param path The file's path.
 * @returns True for a .env, a key, or a credential file.
 */
export function qbdcodeDeniesRead(path: string): boolean {
  const trimmed = path.replace(/\/+$/, "");
  return DENIED_READS.some((pattern) => pattern.test(trimmed));
}

/**
 * Whether a search's glob could reach a file QbDCode won't read (`**\/.env`, `.env*`, `*.pem`, `~/.ssh/*`). Wildcards
 * are dropped before matching, so a pattern that names a denied file in any spelling counts.
 * @param glob The search's file pattern.
 * @returns True when it could match a denied file.
 */
export function qbdcodeDeniesGlob(glob: string): boolean {
  return glob.split(/[{},\s]+/).some((part) => qbdcodeDeniesRead(part) || qbdcodeDeniesRead(part.replace(/\*+|\?|\[[^\]]*\]/g, "")));
}

/**
 * Puts the guard's checks in the order its hook runs them, each giving the reason it shows.
 * @param module guard.js.
 * @returns The guard.
 */
function wrap(module: GuardModule): QbdcodeGuard {
  return {
    commandProblem(command: string, cwd: string): string | null {
      if (DENIED_COMMANDS.test(command)) {
        return "QbDCode never runs `sudo`, `rm -rf`, `git commit` or `git push` without you.";
      }
      const destructive = module.destructiveProblem(command);
      if (destructive) {
        return destructive;
      }
      const leak = module.exfiltrationProblem(command);
      if (leak) {
        return leak;
      }
      if (module.downloadExecProblem(command)) {
        return "This downloads something and runs it straight away.";
      }
      const policy = module.policyProblem(command, cwd);
      if (policy) {
        return policy;
      }
      const script = module.scriptProblem(command, cwd);
      return script ? `${script.file} line ${script.line}: ${script.why}` : null;
    },
  };
}
