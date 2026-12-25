import { t } from "../shared/i18n";

/**
 * Why the system refused to read or write a file, for the rider and to put in a sentence: its own words ("ENOSPC: no
 * space left on device") are in English. Undefined for any other error.
 */
export function fileProblem(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | undefined)?.code;
  switch (code) {
    case "ENOSPC":
    case "EDQUOT":
      return t("the disk is full");
    case "EACCES":
    case "EPERM":
    case "EROFS":
      return t("the system refuses access to the file");
    case "EBUSY":
      return t("another program is using the file");
    default:
      return typeof code === "string" ? t("error {code}", { code }) : undefined;
  }
}

/** A reason such as "the disk is full", as a sentence of its own. */
export const asSentence = (reason: string): string => `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`;
