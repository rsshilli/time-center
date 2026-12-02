import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { DEFAULT_BOT_NAME } from "../shared/botName";

/** The assistant's name, for every screen under the provider. */
const BotNameContext = createContext(DEFAULT_BOT_NAME);

/**
 * Reads the assistant's name from Settings and keeps it current, so a rename shows on the tab, the chat and
 * the popups straight away.
 * @param props.children The app.
 */
export function BotNameProvider({ children }: { children: ReactNode }) {
  const [name, setName] = useState(DEFAULT_BOT_NAME);

  useEffect(() => {
    let live = true;
    void window.timeCenter.getBotName().then((saved) => {
      if (live) {
        setName(saved);
      }
    });
    const stop = window.timeCenter.onBotNameChanged(setName);
    return () => {
      live = false;
      stop();
    };
  }, []);

  return <BotNameContext.Provider value={name}>{children}</BotNameContext.Provider>;
}

/**
 * The assistant's name.
 * @returns The name chosen in Settings, or "RyanBot".
 */
export function useBotName(): string {
  return useContext(BotNameContext);
}
