/** Libelles des raccourcis globaux, selon le systeme (Cmd sur Mac, Ctrl sur Windows). */
const mac = () => window.coach.platform === "darwin";

export const shortcutLabel = (letter: "A" | "E" | "V") => (mac() ? `⌘ ⇧ ${letter}` : `Ctrl Maj ${letter}`);
