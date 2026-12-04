import { MAX_ASSISTANT_MESSAGE_CHARS } from "../../shared/assistant";
import type { Todo } from "../../shared/ipc";
import { type HandoffDependencies, callContext, cutText } from "../todos/handoff";
import type { TodoAction } from "../todos/todoIpc";
import type { RyanBot } from "./RyanBot";

/** What the "Send to RyanBot" action uses. */
export interface RyanBotActionDependencies {
  bot: Pick<RyanBot, "send">;
  /** The assistant's name, from Settings. */
  name(): string;
  /** Where the call an item came from is read. */
  callTranscript: HandoffDependencies["callTranscript"];
  /** Opens the RyanBot tab on a conversation. */
  show(conversationId: number): void;
}

/**
 * The TODO menu action that hands an item to RyanBot: a new chat starts at once with the item, the call it came
 * from and "Help me get this done", and the window opens on it while RyanBot answers.
 * @param deps The assistant, its name, the call transcripts and the window.
 * @returns The action.
 */
export function ryanBotAction(deps: RyanBotActionDependencies): TodoAction {
  return {
    id: "ryanbot",
    label: `Send to ${deps.name()}`,
    unavailable: () => null,
    run: async (todo) => {
      const { conversationId } = deps.bot.send(null, ryanBotText(todo, deps));
      deps.show(conversationId);
      return { action: "ryanbot", label: `${deps.name()} chat`, url: `#/ryanbot/${conversationId}` };
    },
  };
}

/**
 * The first message of the chat: the ask, the item with its number (so RyanBot can update or tick it off), and
 * the call it came from, cut to what one message may hold.
 * @param todo The item.
 * @param deps Where the call's transcript is read.
 * @returns The message.
 */
export function ryanBotText(todo: Todo, deps: Pick<RyanBotActionDependencies, "callTranscript">): string {
  const text = [`Help me get this done. It's TODO #${todo.id} on my list:`, "", todo.markdown, ...callContext(todo, deps)].join("\n");
  return cutText(text, MAX_ASSISTANT_MESSAGE_CHARS);
}
