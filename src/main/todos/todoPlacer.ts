import type { NewTodo, Todo } from "../../shared/ipc";
import { shownOpen } from "../../shared/todoTree";
import type { HaikuClient } from "../calendar/BedrockHaiku";

/** The tool the model answers through, so its reply is one number rather than prose. */
const ANSWER_TOOL = "place_todo";

/** The most open items offered as places; a longer list sends the first ones in your order. */
export const MAX_PLACES = 150;

/** The longest line kept for each place, in characters. */
const MAX_LINE_CHARS = 120;

/** What the model should do. */
const SYSTEM_PROMPT = [
  "You keep someone's TODO list tidy. Their list is a tree: an item can sit under another item, such as a " +
    "project, a document they're writing, or a person they owe things to.",
  "You're given a new item and the open items on the list, each with its number and the items it sits under. " +
    "Pick the open item the new one clearly belongs under: the same project, document, piece of work or " +
    "person. Prefer the most specific fitting item. When nothing clearly fits, answer 0, which keeps it at " +
    "the top of the list; a wrong place is worse than none.",
  `Answer only by calling the ${ANSWER_TOOL} tool, once.`,
].join("\n");

/** What placing an item needs, injected for tests. */
export interface PlaceDeps {
  /** Sonnet. */
  model: Pick<HaikuClient, "invoke">;
  /** The whole list now. */
  todos(): Todo[];
  now(): number;
  /** Where a failed look is noted; placing then falls back to the top. */
  log(message: string): void;
}

/**
 * Asks Sonnet which open TODO a new item (from a call) belongs under. Never blocks adding: when Claude can't be
 * reached or answers with something that isn't an open item, the item goes at the top level.
 * @param deps The model, the list and the clock.
 * @param todo The new item.
 * @returns The item to put it under, or null for the top level.
 */
export async function placeTodo(deps: PlaceDeps, todo: NewTodo): Promise<number | null> {
  const places = describePlaces(shownOpen(deps.todos(), deps.now()));
  if (places.length === 0) {
    return null;
  }
  try {
    return readPlace(await deps.model.invoke(buildPlaceRequest(todo, places)), places);
  } catch (error) {
    deps.log(`Couldn't place the new TODO: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** An open item offered as a place, with the items above it. */
export interface Place {
  id: number;
  /** "Work" or "Personal". */
  section: string;
  /** Its first line, then the first lines of the items it sits under, nearest last: ["Deck", "Slides"]. */
  path: string[];
}

/**
 * Describes the open items as places: each one's first line and the path of items above it.
 * @param open The open items shown on the list, in your order.
 * @returns At most MAX_PLACES of them.
 */
export function describePlaces(open: readonly Todo[]): Place[] {
  const byId = new Map(open.map((todo) => [todo.id, todo]));
  return open.slice(0, MAX_PLACES).map((todo) => {
    const path: string[] = [];
    const seen = new Set<number>();
    for (let at: Todo | undefined = todo; at && !seen.has(at.id); at = at.parentId === null ? undefined : byId.get(at.parentId)) {
      seen.add(at.id);
      path.unshift(firstLine(at.markdown));
    }
    return { id: todo.id, section: todo.section === "personal" ? "Personal" : "Work", path };
  });
}

/**
 * An item's first line as plain words: Markdown marks, links and list or checkbox starts removed.
 * @param markdown The item's text.
 * @returns At most MAX_LINE_CHARS characters.
 */
export function firstLine(markdown: string): string {
  const line = markdown.split("\n").find((each) => each.trim() !== "") ?? "";
  return line
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/[*_`~]/g, "")
    .replace(/\\(.)/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LINE_CHARS);
}

/**
 * Builds the request: the new item, where it came from, and the numbered places.
 * @param todo The new item.
 * @param places The open items.
 * @returns The Messages API body.
 */
export function buildPlaceRequest(todo: NewTodo, places: readonly Place[]): object {
  const list = places.map((place) => `${place.id}. [${place.section}] ${place.path.join(" › ")}`).join("\n");
  const from = todo.source ? `\nIt came from the call "${todo.source.title}".` : "";
  return {
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: 200,
    system: SYSTEM_PROMPT,
    tools: [
      {
        name: ANSWER_TOOL,
        description: "Records which open item the new one goes under.",
        input_schema: {
          type: "object",
          properties: {
            parent: { type: "integer", description: "The number of the open item it goes under, or 0 for none." },
          },
          required: ["parent"],
        },
      },
    ],
    // Forced: ClaudeCode turns a forced tool into the answer's schema, so the reply is always the number.
    tool_choice: { type: "tool", name: ANSWER_TOOL },
    messages: [
      {
        role: "user",
        content: `New item: ${firstLine(todo.markdown)}${from}\n\nOpen items (number. [section] items above › item):\n${list}`,
      },
    ],
  };
}

/**
 * Reads the model's answer, trusting nothing: only a number from the list counts.
 * @param reply The model's reply.
 * @param places The places it was offered.
 * @returns The item to put it under, or null for none.
 */
export function readPlace(reply: unknown, places: readonly Place[]): number | null {
  const content = (reply as { content?: { type?: unknown; name?: unknown; input?: unknown }[] } | null)?.content;
  const call = Array.isArray(content) ? content.find((block) => block.type === "tool_use" && block.name === ANSWER_TOOL) : undefined;
  const parent = (call?.input as { parent?: unknown } | undefined)?.parent;
  if (typeof parent !== "number") {
    throw new Error("Claude didn't say where the item goes.");
  }
  return places.some((place) => place.id === parent) ? parent : null;
}
