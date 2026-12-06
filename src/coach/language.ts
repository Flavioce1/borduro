/**
 * Language of the coach's answers. The domain code holds its own text for each language,
 * so it stays independent of the app's translation layer (app/shared/i18n uses the same codes).
 */
export type Language = "en" | "fr";

export const isLanguage = (value: unknown): value is Language => value === "en" || value === "fr";
