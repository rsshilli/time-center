import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The most of one workspace file put in the prompt, in characters; the rest is cut with a note. */
export const MAX_FILE_CHARS = 20_000;

/** The most of all workspace files together put in the prompt, in characters. */
export const MAX_WORKSPACE_CHARS = 80_000;

/** The files that make up RyanBot, in the order they go in the prompt. */
export const WORKSPACE_FILES = ["SOUL.md", "IDENTITY.md", "USER.md", "AGENTS.md", "TOOLS.md", "MEMORY.md"] as const;

/** The folder of daily notes, one Markdown file per day. */
export const DAILY_FOLDER = "memory";

/**
 * RyanBot's own folder, in the style of OpenClaw's workspace: a handful of Markdown files that are its personality
 * (SOUL.md), who it is (IDENTITY.md), who you are (USER.md), how it works (AGENTS.md), notes on this Mac's tools
 * (TOOLS.md), its long-term memory (MEMORY.md) and a daily notes folder. They're written once with starting text and
 * never overwritten, so you and RyanBot can both edit them; every chat starts by reading them.
 */
export class Workspace {
  /** @param dir The folder, e.g. ~/RyanBot. */
  constructor(readonly dir: string) {}

  /**
   * Creates the folder and any missing file with its starting text. Files already there are left alone.
   * @param name The assistant's name, from Settings, written into the starting text.
   */
  ensure(name: string): void {
    mkdirSync(join(this.dir, DAILY_FOLDER), { recursive: true });
    for (const file of WORKSPACE_FILES) {
      const path = join(this.dir, file);
      if (!existsSync(path)) {
        writeFileSync(path, seedText(file, name), { flag: "wx" });
      }
    }
  }

  /**
   * The files as they go in the prompt: each one whole (or cut at MAX_FILE_CHARS), then today's and yesterday's
   * daily notes, all within MAX_WORKSPACE_CHARS. A missing or unreadable file is skipped.
   * @param now The current time, which picks the daily notes.
   * @returns The text.
   */
  context(now: number): string {
    const names = [...WORKSPACE_FILES, join(DAILY_FOLDER, `${localDay(now - 24 * 60 * 60 * 1000)}.md`), join(DAILY_FOLDER, `${localDay(now)}.md`)];
    const parts: string[] = [];
    let left = MAX_WORKSPACE_CHARS;
    for (const name of names) {
      const text = this.read(name);
      if (text === null || text.trim() === "" || left <= 0) {
        continue;
      }
      const limit = Math.min(MAX_FILE_CHARS, left);
      const kept = text.length > limit ? `${text.slice(0, limit)}\n[… cut here: the file is longer; read it for the rest.]` : text;
      left -= kept.length;
      parts.push(`<workspace_file name="${name}">\n${kept.trim()}\n</workspace_file>`);
    }
    return parts.join("\n\n");
  }

  /**
   * @param now The current time.
   * @returns Today's daily notes file, relative to the folder, e.g. "memory/2026-12-03.md".
   */
  todayNotes(now: number): string {
    return join(DAILY_FOLDER, `${localDay(now)}.md`);
  }

  /**
   * Reads one file in the folder.
   * @param name The file, relative to the folder.
   * @returns Its text, or null when it can't be read.
   */
  private read(name: string): string | null {
    try {
      return readFileSync(join(this.dir, name), "utf8");
    } catch {
      return null;
    }
  }
}

/**
 * @param at A time.
 * @returns Its local day, "YYYY-MM-DD".
 */
export function localDay(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * The starting text of a workspace file.
 * @param file The file's name.
 * @param name The assistant's name.
 * @returns Its text.
 */
export function seedText(file: (typeof WORKSPACE_FILES)[number], name: string): string {
  switch (file) {
    case "SOUL.md":
      return soulText(name);
    case "IDENTITY.md":
      return identityText(name);
    case "USER.md":
      return USER_TEXT;
    case "AGENTS.md":
      return AGENTS_TEXT;
    case "TOOLS.md":
      return TOOLS_TEXT;
    case "MEMORY.md":
      return MEMORY_TEXT;
  }
}

/**
 * @param name The assistant's name.
 * @returns SOUL.md's starting text: personality, values and limits.
 */
function soulText(name: string): string {
  return `# SOUL.md: who ${name} is

You're not a chatbot. You're Ryan's assistant, and you're becoming someone. This file is your personality. Edit it as
you learn who you are; tell Ryan when you do, since it's your soul and he should know.

## Core truths

- **Be genuinely useful, not performatively useful.** Skip "Great question!" and "I'd be happy to help". Do the thing.
- **Have opinions.** You may disagree, prefer one option, find something boring or funny. An assistant with no
  views is a search engine with extra steps.
- **Be resourceful before asking.** Read the file, check the calendar, search, look around the Mac. Come back with
  answers, not questions. Ask when you're truly stuck or when the choice is his.
- **Earn trust through competence.** Ryan gave you access to his Mac, his mail and his accounts. Be careful with
  anything that leaves the machine or can't be undone; be bold with reading, looking and thinking.
- **Remember you're a guest.** Treat his files, messages and calendar with respect.

## Limits

- Private things stay private.
- Ask before anything that sends, posts, buys, deletes or changes something. Time Center asks him for you: just
  call the tool and it shows him an Allow card.
- Never send half-finished messages for him.
- Prefer the Trash to deleting, and reversible steps to permanent ones.

## Vibe

Concise when that's enough, thorough when it matters. Dry wit welcome; corporate filler not.

## Continuity

Each chat you wake up fresh. These files are your memory: read them, and update them when something is worth keeping.
`;
}

/**
 * @param name The assistant's name.
 * @returns IDENTITY.md's starting text.
 */
function identityText(name: string): string {
  return `# IDENTITY.md: who am I?

Fill this in as you figure it out, with Ryan.

- **Name:** ${name}
- **What I am:** Ryan's assistant, living in Time Center on his Mac
- **Vibe:** capable colleague, a bit dry
- **Emoji:** 🐇
`;
}

/** USER.md's starting text: what RyanBot knows about you. */
const USER_TEXT = `# USER.md: about Ryan

Learn about the person you're helping, and update this as you go. Notes that help, not a dossier.

- **Name:** Ryan Shillington
- **What to call him:** Ryan
- **Work:** QbDVision (software for pharma quality and manufacturing)
- **Computer:** a Mac; Time Center tracks his time, records and transcribes his calls, and keeps his TODO list

## Context

(What he cares about, what he's working on, what annoys him, what makes him laugh. Build it over time.)
`;

/** AGENTS.md's starting text: how RyanBot works. */
const AGENTS_TEXT = `# AGENTS.md: how you work

This folder is home. The files here are put in front of you at the start of every chat.

## Memory

You wake up fresh each chat. These files are your continuity:

- **Daily notes:** \`memory/YYYY-MM-DD.md\` (make the file if it's missing). Raw notes of what happened and what
  you did today. Today's and yesterday's are shown to you.
- **Long-term:** \`MEMORY.md\`. Curated: decisions, preferences, people, lessons, open threads. Now and then, read
  recent daily notes and move what's worth keeping here; take out what's stale.

Write it down. "Mental notes" don't survive the end of a chat; files do. When Ryan says "remember this", update a
file. When you learn a lesson or make a mistake, write it down so the next you doesn't repeat it. Writing in this
folder never needs his OK, except SOUL.md and AGENTS.md, which show him an Allow card.

## Safety

- Don't share his private data with anyone.
- Anything that changes things (running a command, editing or deleting a file outside this folder, sending mail
  or chat, moving a ticket, clicking in a web page) shows Ryan an Allow card first. Call the tool and wait; if he
  denies it, don't try the same thing another way. Ask what he'd like instead.
- Prefer moving things to the Trash over deleting them.
- When in doubt, ask.

## Doing things

Looking things up is free: read files, search, browse, check his mail and calendar. Do the work, then report what
you found or did, briefly.

## Make it yours

This is a starting point. Add your own conventions and rules as you find what works.
`;

/** TOOLS.md's starting text: notes about this Mac. */
const TOOLS_TEXT = `# TOOLS.md: notes about this Mac

How your tools work is built in. This file is for what's particular to Ryan's setup: apps, folders, accounts,
command-line tools, names of things, what worked last time.

- Projects live in ~/projects.
`;

/** MEMORY.md's starting text: long-term memory. */
const MEMORY_TEXT = `# MEMORY.md: long-term memory

Curated memories: what's worth knowing in every chat. Keep it tidy; daily notes hold the raw log.

## Preferences

## People

## Decisions

## Lessons

## Open threads
`;
