import { useState } from "react";
import { getLanguage } from "../../../shared/i18n";

/** What an action answered, kept on the screen. It goes when the language changes: its words are in the former one. */
export function useMessage<T = string>(first?: T) {
  const [kept, keep] = useState({ message: first, language: getLanguage() });
  const say = (message?: T) => keep({ message, language: getLanguage() });
  return [kept.language === getLanguage() ? kept.message : undefined, say] as const;
}
