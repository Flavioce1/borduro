import { t } from "../../shared/i18n";

/** Labels for the global shortcuts, per platform (Cmd on macOS, Ctrl on Windows). */
const mac = () => window.coach.platform === "darwin";

export const shortcutLabel = (letter: "A" | "E" | "V") => (mac() ? `⌘ ⇧ ${letter}` : t("Ctrl Shift {letter}", { letter }));
